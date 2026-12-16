import { colAt, DLT, LT0, tm } from './blackbody';
import { hashString, mulberry32 } from './prng';
import { AU_KM, type RingSpec, type TrueScaleBody } from './trueScale';
import type { CelestialBody, StarNode } from '../types/game';

/**
 * Procedural 2D true-scale celestial body renderer (planets, moons, rings with shadows, stars).
 * - Caches equirectangular planetary albedo maps (256x128 RGBA Uint8ClampedArray) per body.id.
 * - Renders resolved discs (rPx >= 1.5) with exact 3D Lambertian phase lighting, twilight terminator,
 *   Fresnel atmospheric limb glow, and axial spin — including clipped curved horizons in Low Orbit.
 * - Renders planetary rings in exact 3-step depth order (back rings -> planet -> front rings)
 *   with exact 3D planet umbra shadow projected onto the rings.
 */

export type VisorRenderMode = 'OPTICAL' | 'IR_THERMAL';

/** Maps physical temperature (K) to false-color IR thermal heatmap RGB [0..255]. */
export function tempToThermalRgb(tempK: number): [number, number, number] {
  const t = Math.max(15, Math.min(2400, tempK));
  if (t < 65) {
    const k = (t - 15) / 50;
    return [Math.round(12 + k * 42), Math.round(14 + k * 14), Math.round(44 + k * 56)];
  }
  if (t < 150) {
    const k = (t - 65) / 85;
    return [Math.round(54 + k * 118), Math.round(28 + k * 14), Math.round(100 - k * 12)];
  }
  if (t < 300) {
    const k = (t - 150) / 150;
    return [Math.round(172 + k * 72), Math.round(42 + k * 74), Math.round(88 - k * 56)];
  }
  if (t < 620) {
    const k = (t - 300) / 320;
    return [Math.round(244 + k * 11), Math.round(116 + k * 102), Math.round(32 + k * 34)];
  }
  if (t < 1200) {
    const k = (t - 620) / 580;
    return [255, Math.round(218 + k * 32), Math.round(66 + k * 124)];
  }
  const k = Math.min(1, (t - 1200) / 1200);
  return [255, Math.round(250 + k * 5), Math.round(190 + k * 65)];
}

const TEX_W = 256;
const TEX_H = 128;

interface CachedPlanetMap {
  w: number;
  h: number;
  rgb: Uint8ClampedArray; // w * h * 3
}

const planetMapCache = new Map<string, CachedPlanetMap>();

// Reusable offscreen scratch canvas for shaded planet disc blitting (zero GC per frame)
let scratchCanvas: HTMLCanvasElement | null = null;
let scratchCtx: CanvasRenderingContext2D | null = null;
let scratchImg: ImageData | null = null;
const MAX_SCRATCH = 320;

function ensureScratch(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  img: ImageData;
} {
  if (!scratchCanvas) {
    scratchCanvas = document.createElement('canvas');
    scratchCanvas.width = MAX_SCRATCH;
    scratchCanvas.height = MAX_SCRATCH;
    scratchCtx = scratchCanvas.getContext('2d')!;
  }
  if (!scratchImg || scratchImg.width !== w || scratchImg.height !== h) {
    scratchImg = scratchCtx!.createImageData(w, h);
  }
  return { canvas: scratchCanvas, ctx: scratchCtx!, img: scratchImg };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [160, 175, 195];
}

/** Deterministic procedural 256x128 RGB equirectangular albedo map, cached once per body. */
function getPlanetMap(body: CelestialBody): CachedPlanetMap {
  const cached = planetMapCache.get(body.id);
  if (cached) return cached;

  const cv = document.createElement('canvas');
  cv.width = TEX_W;
  cv.height = TEX_H;
  const ctx = cv.getContext('2d')!;
  const rnd = mulberry32(hashString(body.id) ^ 0x5c2f9);
  const [br, bg, bb] = hexToRgb(body.color || '#94a3b8');

  if (body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT') {
    const isJup = body.id === 'sol-jupiter';
    const isSat = body.id === 'sol-saturn';
    const isNep = body.id === 'sol-neptune';
    const bandCount = body.kind === 'GAS_GIANT' ? 22 : 14;
    const grad = ctx.createLinearGradient(0, 0, 0, TEX_H);

    for (let i = 0; i <= bandCount; i++) {
      const t = i / bandCount;
      let r = br;
      let g = bg;
      let b = bb;
      if (isJup) {
        const stripe = Math.sin(t * Math.PI * 11) * 0.5 + 0.5;
        const zone = rnd() * 0.35 + stripe * 0.65;
        r = Math.round(165 + zone * 75);
        g = Math.round(112 + zone * 98);
        b = Math.round(82 + zone * 96);
      } else if (isSat) {
        const band = Math.sin(t * Math.PI * 8) * 0.5 + 0.5;
        r = Math.round(192 + band * 48);
        g = Math.round(172 + band * 46);
        b = Math.round(122 + band * 44);
      } else if (isNep) {
        const band = Math.sin(t * Math.PI * 6) * 0.5 + 0.5;
        r = Math.round(48 + band * 46);
        g = Math.round(92 + band * 68);
        b = Math.round(192 + band * 58);
      } else {
        const shift = (rnd() - 0.5) * 62;
        r = Math.max(20, Math.min(245, Math.round(br + shift)));
        g = Math.max(20, Math.min(245, Math.round(bg + shift * 0.85)));
        b = Math.max(20, Math.min(245, Math.round(bb + shift * 0.7)));
      }
      grad.addColorStop(t, `rgb(${r},${g},${b})`);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, TEX_W, TEX_H);

    // Zonal eddies & atmospheric bands
    for (let i = 0; i < 54; i++) {
      const x = rnd() * TEX_W;
      const y = TEX_H * (0.12 + rnd() * 0.76);
      const rx = 10 + rnd() * 34;
      const ry = 1.2 + rnd() * 3.8;
      ctx.fillStyle = rnd() > 0.45 ? 'rgba(255,248,235,0.16)' : 'rgba(24,18,14,0.14)';
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Great Red Spot / dark storm oval
    if (body.kind === 'GAS_GIANT' && !isSat) {
      const sx = isJup ? TEX_W * 0.36 : TEX_W * (0.25 + rnd() * 0.5);
      const sy = isJup ? TEX_H * 0.64 : TEX_H * (0.45 + rnd() * 0.22);
      const gSpot = ctx.createRadialGradient(sx, sy, 1, sx, sy, 15);
      gSpot.addColorStop(0, 'rgba(205, 86, 48, 0.92)');
      gSpot.addColorStop(0.55, 'rgba(228, 138, 86, 0.6)');
      gSpot.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gSpot;
      ctx.beginPath();
      ctx.ellipse(sx, sy, 16, 8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (body.kind === 'TERRESTRIAL') {
    const isEarth = body.id === 'sol-earth';
    // Deep realistic ocean
    ctx.fillStyle = isEarth ? '#0c3562' : '#0e4759';
    ctx.fillRect(0, 0, TEX_W, TEX_H);

    // Continents & mountain chains
    for (let i = 0; i < 30; i++) {
      const cx = rnd() * TEX_W;
      const cy = TEX_H * (0.14 + rnd() * 0.72);
      const rx = 10 + rnd() * 32;
      const ry = 6 + rnd() * 19;
      const biomeRoll = rnd();
      ctx.fillStyle =
        biomeRoll > 0.42
          ? isEarth
            ? '#2b6b47'
            : '#227c63'
          : biomeRoll > 0.16
            ? '#9a8458'
            : '#6c7a52';
      // Wrap around longitude seam cleanly
      for (const ox of [-TEX_W, 0, TEX_W]) {
        ctx.beginPath();
        ctx.ellipse(cx + ox, cy, rx, ry, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Polar ice caps
    ctx.fillStyle = 'rgba(235, 245, 255, 0.92)';
    ctx.fillRect(0, 0, TEX_W, 9);
    ctx.fillRect(0, TEX_H - 9, TEX_W, 9);

    // Cloud weather systems
    for (let i = 0; i < 48; i++) {
      const cx = rnd() * TEX_W;
      const cy = TEX_H * (0.08 + rnd() * 0.84);
      const rx = 10 + rnd() * 28;
      const ry = 2 + rnd() * 5.5;
      ctx.fillStyle = `rgba(244, 249, 255, ${(0.18 + rnd() * 0.32).toFixed(2)})`;
      for (const ox of [-TEX_W, 0, TEX_W]) {
        ctx.beginPath();
        ctx.ellipse(cx + ox, cy, rx, ry, (rnd() - 0.5) * 0.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (body.kind === 'ICE_MOON' || body.kind === 'ICE_BELT') {
    ctx.fillStyle = body.id === 'sol-enceladus' ? '#e4f3fc' : '#c6dfee';
    ctx.fillRect(0, 0, TEX_W, TEX_H);

    for (let i = 0; i < 42; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(130,165,190,0.2)';
      ctx.beginPath();
      ctx.arc(rnd() * TEX_W, rnd() * TEX_H, 4 + rnd() * 14, 0, Math.PI * 2);
      ctx.fill();
    }
    // Europa-style brownish tectonic ice lineae
    ctx.lineWidth = 1;
    for (let i = 0; i < 32; i++) {
      ctx.strokeStyle =
        body.id === 'sol-europa'
          ? 'rgba(148, 102, 74, 0.42)'
          : 'rgba(105, 165, 205, 0.35)';
      ctx.beginPath();
      const x0 = rnd() * TEX_W;
      const y0 = rnd() * TEX_H;
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + (rnd() - 0.5) * 90, y0 + (rnd() - 0.5) * 40);
      ctx.stroke();
    }
  } else {
    // Rocky planet, Venus clouds, Mars ochre, Mercury/Moon craters, asteroids
    const isVenus = body.id === 'sol-venus';
    const isMars = body.id === 'sol-mars';
    ctx.fillStyle = isVenus ? '#e4c27c' : isMars ? '#c4633f' : `rgb(${br},${bg},${bb})`;
    ctx.fillRect(0, 0, TEX_W, TEX_H);

    if (isVenus) {
      // Dense sulfuric V-shaped cloud chevrons
      for (let i = 0; i < 36; i++) {
        ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,244,210,0.2)' : 'rgba(175,132,68,0.22)';
        ctx.beginPath();
        ctx.ellipse(rnd() * TEX_W, rnd() * TEX_H, 16 + rnd() * 38, 3 + rnd() * 7, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Maria / dark basaltic basins
      for (let i = 0; i < 22; i++) {
        const cx = rnd() * TEX_W;
        const cy = rnd() * TEX_H;
        const rx = 8 + rnd() * 24;
        const ry = 6 + rnd() * 16;
        ctx.fillStyle = isMars ? 'rgba(92, 42, 26, 0.36)' : 'rgba(24, 28, 36, 0.32)';
        for (const ox of [-TEX_W, 0, TEX_W]) {
          ctx.beginPath();
          ctx.ellipse(cx + ox, cy, rx, ry, rnd() * Math.PI, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Impact craters
      for (let i = 0; i < 55; i++) {
        const cx = rnd() * TEX_W;
        const cy = rnd() * TEX_H;
        const cr = 1.5 + rnd() * 6.5;
        ctx.fillStyle = 'rgba(15, 18, 24, 0.28)';
        ctx.beginPath();
        ctx.arc(cx, cy, cr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 245, 230, 0.16)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      if (isMars) {
        // Martian polar CO2/water ice caps
        ctx.fillStyle = 'rgba(242, 238, 232, 0.86)';
        ctx.fillRect(0, 0, TEX_W, 5);
        ctx.fillRect(0, TEX_H - 5, TEX_W, 5);
      }
    }
  }

  const raw = ctx.getImageData(0, 0, TEX_W, TEX_H).data;
  const rgb = new Uint8ClampedArray(TEX_W * TEX_H * 3);
  for (let i = 0, j = 0; i < raw.length; i += 4, j += 3) {
    rgb[j] = raw[i];
    rgb[j + 1] = raw[i + 1];
    rgb[j + 2] = raw[i + 2];
  }

  const map: CachedPlanetMap = { w: TEX_W, h: TEX_H, rgb };
  planetMapCache.set(body.id, map);
  return map;
}

/**
 * Exact Lambertian sphere phase function Φ(φ) ∈ [0, 1] for unresolved point-source photometry.
 * cosPhase = L · V (where L points body->star, V points body->ship).
 * cosPhase = +1 (full phase) -> Φ = 1.0; cosPhase = 0 (quarter) -> Φ ≈ 0.318; cosPhase = -1 (new) -> 0.
 */
export function lambertPhaseFunction(cosPhase: number): number {
  const c = Math.max(-1, Math.min(1, cosPhase));
  const phi = Math.acos(c); // 0 = full, π = new
  return (Math.sin(phi) + (Math.PI - phi) * c) / Math.PI;
}

/**
 * Renders the host star at its exact angular size with blackbody color (Doppler-shifted),
 * soft photospheric limb darkening, optical corona, and crisp thin diffraction spikes.
 */
export function renderTrueScaleStar(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  rPx: number,
  star: StarNode,
  distKm: number,
  dopplerD: number,
  vw: number,
  vh: number,
  overrideTempK?: number,
  overrideLumSolar?: number,
  visorMode: VisorRenderMode = 'OPTICAL'
): void {
  const baseTemp = overrideTempK ?? star.tempK;
  const baseLum = overrideLumSolar ?? star.luminositySolar;
  const isBrownDwarf = baseTemp < 2350;
  const isPulsar = star.spectral === 'NS' || star.landmark?.kind === 'PULSAR';
  const effT = Math.max(260, baseTemp * dopplerD);

  let starCol: string;
  if (visorMode === 'IR_THERMAL') {
    const [tr, tg, tb] = tempToThermalRgb(Math.max(420, effT * 0.45));
    starCol = `rgb(${tr},${tg},${tb})`;
  } else if (isBrownDwarf) {
    // Realistic dim deep-crimson (L) -> faint burgundy (T) -> near-invisible dark plum (Y)
    if (baseTemp >= 1300) starCol = 'rgb(188,42,26)';
    else if (baseTemp >= 700) starCol = 'rgb(120,24,36)';
    else starCol = 'rgb(56,18,40)';
  } else {
    const u = (Math.log(Math.max(400, effT)) - LT0) / DLT;
    starCol = colAt(u);
  }

  const dAu = Math.max(0.002, distKm / AU_KM);
  const effLum =
    visorMode === 'IR_THERMAL' && isBrownDwarf
      ? Math.max(0.08, baseTemp / 900)
      : Math.max(1e-6, baseLum);
  const apparentFlux = effLum / (dAu * dAu);
  const fluxScale =
    isBrownDwarf && visorMode === 'OPTICAL'
      ? Math.max(0.22, Math.min(1.05, 0.3 + (baseTemp / 2400) * 0.55))
      : Math.max(0.35, Math.min(3.0, 0.72 + 0.36 * Math.log10(1 + apparentFlux * 22)));

  ctx.save();

  // Landmark astronomical ambiance (subtle nebula glow or pulsar polar jets)
  if (star.landmark?.kind === 'NEBULA') {
    const lm = star.landmark;
    const nebR = Math.max(rPx * 18, 95 * fluxScale);
    const ng = ctx.createRadialGradient(sx, sy, Math.max(2, rPx * 1.4), sx, sy, nebR);
    ng.addColorStop(0, 'rgba(255,255,255,0.22)');
    ng.addColorStop(0.32, `${lm.accentColor}44`);
    ng.addColorStop(0.68, `${lm.accentColor}16`);
    ng.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = ng;
    ctx.beginPath();
    ctx.arc(sx, sy, nebR, 0, Math.PI * 2);
    ctx.fill();
  }
  if (isPulsar) {
    const jetLen = Math.max(55, 115 * fluxScale);
    ctx.globalCompositeOperation = 'lighter';
    const jg = ctx.createLinearGradient(sx - jetLen * 0.4, sy - jetLen, sx + jetLen * 0.4, sy + jetLen);
    jg.addColorStop(0, 'rgba(167,139,250,0)');
    jg.addColorStop(0.42, 'rgba(196,181,253,0.48)');
    jg.addColorStop(0.5, 'rgba(255,255,255,0.85)');
    jg.addColorStop(0.58, 'rgba(196,181,253,0.48)');
    jg.addColorStop(1, 'rgba(167,139,250,0)');
    ctx.strokeStyle = jg;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(sx - jetLen * 0.4, sy - jetLen);
    ctx.lineTo(sx + jetLen * 0.4, sy + jetLen);
    ctx.stroke();
  }

  // Soft optical corona glow (scales gently with true disc radius + apparent flux)
  const coreR = Math.max(1.8, Math.min(Math.max(vw, vh) * 1.6, rPx));
  const coronaR = Math.max(coreR * (isBrownDwarf && visorMode === 'OPTICAL' ? 2.1 : 4.8), 22 * fluxScale);

  ctx.globalCompositeOperation = 'lighter';
  const gr = ctx.createRadialGradient(sx, sy, coreR * 0.55, sx, sy, coronaR);
  gr.addColorStop(0, isBrownDwarf && visorMode === 'OPTICAL' ? starCol : 'rgba(255,255,255,0.96)');
  gr.addColorStop(Math.min(0.32, (coreR * 1.15) / coronaR), starCol);
  gr.addColorStop(
    0.45,
    starCol.replace('rgb(', 'rgba(').replace(')', isBrownDwarf && visorMode === 'OPTICAL' ? ',0.16)' : ',0.28)')
  );
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gr;
  ctx.beginPath();
  ctx.arc(sx, sy, coronaR, 0, Math.PI * 2);
  ctx.fill();

  // Crisp thin optical diffraction spikes (suppressed on cold optical brown dwarfs)
  if (coreR < vw * 0.25 && (!isBrownDwarf || visorMode === 'IR_THERMAL')) {
    const spikeLen = Math.min(vw * 0.45, Math.max(coreR * 4.5, 42 * fluxScale));
    const spikeAlpha = Math.max(0.18, Math.min(0.62, 0.22 + 0.14 * Math.log10(1 + apparentFlux * 10)));
    ctx.lineWidth = 1;
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ]) {
      const sg = ctx.createLinearGradient(
        sx - dx * spikeLen,
        sy - dy * spikeLen,
        sx + dx * spikeLen,
        sy + dy * spikeLen
      );
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.42, starCol.replace('rgb(', 'rgba(').replace(')', `,${(spikeAlpha * 0.65).toFixed(2)})`));
      sg.addColorStop(0.5, `rgba(255,255,255,${spikeAlpha.toFixed(2)})`);
      sg.addColorStop(0.58, starCol.replace('rgb(', 'rgba(').replace(')', `,${(spikeAlpha * 0.65).toFixed(2)})`));
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = sg;
      ctx.beginPath();
      ctx.moveTo(sx - dx * spikeLen, sy - dy * spikeLen);
      ctx.lineTo(sx + dx * spikeLen, sy + dy * spikeLen);
      ctx.stroke();
    }
  }

  // True physical photosphere disc with subtle limb darkening
  ctx.globalCompositeOperation = 'source-over';
  const discGrad = ctx.createRadialGradient(sx, sy, 0, sx, sy, coreR);
  if (isBrownDwarf && visorMode === 'OPTICAL') {
    discGrad.addColorStop(0, baseTemp >= 1300 ? '#d95738' : baseTemp >= 700 ? '#7c1c28' : '#2e0f20');
    discGrad.addColorStop(0.78, starCol);
    discGrad.addColorStop(1, '#12060b');
  } else if (visorMode === 'IR_THERMAL') {
    discGrad.addColorStop(0, '#ffffff');
    discGrad.addColorStop(0.62, '#fef08a');
    discGrad.addColorStop(0.92, starCol);
    discGrad.addColorStop(1, starCol);
  } else {
    discGrad.addColorStop(0, '#ffffff');
    discGrad.addColorStop(0.76, '#fffdf7');
    discGrad.addColorStop(0.95, starCol);
    discGrad.addColorStop(1, starCol);
  }
  ctx.fillStyle = discGrad;
  ctx.beginPath();
  ctx.arc(sx, sy, coreR, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export interface CameraBasis {
  fx: number;
  fy: number;
  fz: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
}

export interface ScreenBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

/**
 * Exact analytic perspective screen-space bounding box of a 3D sphere centered along unit
 * direction (dirX, dirY, dirZ) with dimensionless radius rho = R_body / d < 1.
 * Handles wide FOV (110°) rectilinear perspective stretching and huge close-up horizons
 * even when the sphere center lies outside the viewport or behind the 90° camera plane.
 */
export function projectSphereBounds(
  dirX: number,
  dirY: number,
  dirZ: number,
  rho: number,
  cam: CameraBasis,
  F: number,
  mcx: number,
  mcy: number,
  vw: number,
  vh: number
): ScreenBounds | null {
  const cr = dirX * cam.rx + dirY * cam.ry + dirZ * cam.rz;
  const cu = dirX * cam.ux + dirY * cam.uy + dirZ * cam.uz;
  const cf = dirX * cam.fx + dirY * cam.fy + dirZ * cam.fz;

  const rClamped = Math.min(0.996, Math.max(1e-9, rho));
  // Entire sphere lies behind the camera plane
  if (cf + rClamped <= 1e-4) return null;

  // Horizontal tangent rays in (right, forward) plane
  let xMin = 0;
  let xMax = vw;
  const drf2 = cr * cr + cf * cf;
  if (drf2 > rClamped * rClamped + 1e-12) {
    const tx = Math.sqrt(drf2 - rClamped * rClamped);
    const rPlus = cr * tx + cf * rClamped;
    const fPlus = cf * tx - cr * rClamped;
    const rMinus = cr * tx - cf * rClamped;
    const fMinus = cf * tx + cr * rClamped;

    if (fPlus > 1e-5) {
      xMax = Math.min(vw, Math.ceil(mcx + (F * rPlus) / fPlus + 2));
    }
    if (fMinus > 1e-5) {
      xMin = Math.max(0, Math.floor(mcx + (F * rMinus) / fMinus - 2));
    }
  }
  if (xMax <= xMin) return null;

  // Vertical tangent rays in (up, forward) plane
  let yMin = 0;
  let yMax = vh;
  const duf2 = cu * cu + cf * cf;
  if (duf2 > rClamped * rClamped + 1e-12) {
    const ty = Math.sqrt(duf2 - rClamped * rClamped);
    const uPlus = cu * ty + cf * rClamped;
    const fPlus = cf * ty - cu * rClamped;
    const uMinus = cu * ty - cf * rClamped;
    const fMinus = cf * ty + cu * rClamped;

    // Higher u maps to smaller screen Y (top of screen)
    if (fPlus > 1e-5) {
      yMin = Math.max(0, Math.floor(mcy - (F * uPlus) / fPlus - 2));
    }
    if (fMinus > 1e-5) {
      yMax = Math.min(vh, Math.ceil(mcy - (F * uMinus) / fMinus + 2));
    }
  }
  if (yMax <= yMin) return null;

  return { xMin, xMax, yMin, yMax };
}

/**
 * Draws either the back half or front half of planetary rings using true 3D perspective
 * projection anchored to the line-of-sight vector (100% invariant to camera yaw/pitch/FOV),
 * with Cassini division and exact 3D planet umbra shadow projected onto the rings.
 */
function renderPlanetaryRingHalf(
  ctx: CanvasRenderingContext2D,
  dirX: number,
  dirY: number,
  dirZ: number,
  rho: number,
  rPxApprox: number,
  rings: RingSpec,
  cam: CameraBasis,
  F: number,
  mcx: number,
  mcy: number,
  lightWorld: [number, number, number],
  toCamWorld: [number, number, number],
  half: 'BACK' | 'FRONT',
  visorMode: VisorRenderMode = 'OPTICAL',
  starLightIntensity = 1.0,
  ringTempK = 95
): void {
  // Ring plane normal N
  const nx = rings.tiltX;
  const ny = rings.tiltY;
  const nz = rings.tiltZ;

  // Build camera-rotation-invariant tangent basis (e1, e2) in the ring plane:
  let e1x = toCamWorld[1] * nz - toCamWorld[2] * ny;
  let e1y = toCamWorld[2] * nx - toCamWorld[0] * nz;
  let e1z = toCamWorld[0] * ny - toCamWorld[1] * nx;
  const e1Len = Math.hypot(e1x, e1y, e1z);
  if (e1Len < 1e-5) {
    const refX = Math.abs(nx) < 0.8 ? 1 : 0;
    const refY = Math.abs(nx) < 0.8 ? 0 : 1;
    e1x = refY * nz;
    e1y = -refX * nz;
    e1z = refX * ny - refY * nx;
    const l2 = Math.hypot(e1x, e1y, e1z) || 1;
    e1x /= l2;
    e1y /= l2;
    e1z /= l2;
  } else {
    e1x /= e1Len;
    e1y /= e1Len;
    e1z /= e1Len;
  }

  const e2x = ny * e1z - nz * e1y;
  const e2y = nz * e1x - nx * e1z;
  const e2z = nx * e1y - ny * e1x;

  const sunElev = Math.abs(lightWorld[0] * nx + lightWorld[1] * ny + lightWorld[2] * nz);
  const ringLit =
    visorMode === 'IR_THERMAL'
      ? 0.82
      : Math.max(0.06, (0.52 + 0.48 * Math.min(1, sunElev * 2.2 + 0.18)) * starLightIntensity);

  const [irR, irG, irB] = tempToThermalRgb(ringTempK);
  const irTint = `rgb(${irR},${irG},${irB})`;

  const bands = [
    { rIn: rings.innerR, rOut: rings.innerR + (rings.outerR - rings.innerR) * 0.24, alpha: 0.45, tint: visorMode === 'IR_THERMAL' ? irTint : rings.colorOuter },
    { rIn: rings.innerR + (rings.outerR - rings.innerR) * 0.26, rOut: rings.innerR + (rings.outerR - rings.innerR) * 0.66, alpha: 0.92, tint: visorMode === 'IR_THERMAL' ? irTint : rings.colorInner },
    { rIn: rings.innerR + (rings.outerR - rings.innerR) * 0.72, rOut: rings.outerR, alpha: 0.68, tint: visorMode === 'IR_THERMAL' ? irTint : rings.colorOuter },
  ];

  const segs = Math.max(28, Math.min(84, Math.round(rPxApprox * 0.9)));
  const startTheta = half === 'FRONT' ? 0 : Math.PI;
  const dTheta = Math.PI / segs;

  const projectRingPt = (rPlanetUnits: number, cosT: number, sinT: number): [number, number] | null => {
    const s = rPlanetUnits * rho;
    const qx = dirX + s * (cosT * e1x + sinT * e2x);
    const qy = dirY + s * (cosT * e1y + sinT * e2y);
    const qz = dirZ + s * (cosT * e1z + sinT * e2z);
    const qf = qx * cam.fx + qy * cam.fy + qz * cam.fz;
    if (qf <= 0.015) return null;
    const qr = qx * cam.rx + qy * cam.ry + qz * cam.rz;
    const qu = qx * cam.ux + qy * cam.uy + qz * cam.uz;
    return [mcx + (F * qr) / qf, mcy - (F * qu) / qf];
  };

  ctx.save();
  for (const band of bands) {
    const rMid = (band.rIn + band.rOut) * 0.5;
    for (let i = 0; i < segs; i++) {
      const t0 = startTheta + i * dTheta;
      const t1 = t0 + dTheta + 0.008;
      const tmMid = (t0 + t1) * 0.5;
      const c0 = Math.cos(t0);
      const s0 = Math.sin(t0);
      const c1 = Math.cos(t1);
      const s1 = Math.sin(t1);
      const cm = Math.cos(tmMid);
      const sm = Math.sin(tmMid);

      const p0In = projectRingPt(band.rIn, c0, s0);
      const p1In = projectRingPt(band.rIn, c1, s1);
      const p1Out = projectRingPt(band.rOut, c1, s1);
      const p0Out = projectRingPt(band.rOut, c0, s0);
      if (!p0In || !p1In || !p1Out || !p0Out) continue;

      const rx3 = rMid * (cm * e1x + sm * e2x);
      const ry3 = rMid * (cm * e1y + sm * e2y);
      const rz3 = rMid * (cm * e1z + sm * e2z);
      const projL = rx3 * lightWorld[0] + ry3 * lightWorld[1] + rz3 * lightWorld[2];
      let inShadow = false;
      if (visorMode === 'OPTICAL' && starLightIntensity > 0.05 && projL < 0) {
        const perpX = rx3 - projL * lightWorld[0];
        const perpY = ry3 - projL * lightWorld[1];
        const perpZ = rz3 - projL * lightWorld[2];
        const perpDist2 = perpX * perpX + perpY * perpY + perpZ * perpZ;
        if (perpDist2 < 1.02) inShadow = true;
      }

      ctx.beginPath();
      ctx.moveTo(p0In[0], p0In[1]);
      ctx.lineTo(p1In[0], p1In[1]);
      ctx.lineTo(p1Out[0], p1Out[1]);
      ctx.lineTo(p0Out[0], p0Out[1]);
      ctx.closePath();

      if (inShadow || (visorMode === 'OPTICAL' && starLightIntensity < 0.05)) {
        ctx.fillStyle = `rgba(6, 9, 16, ${(rings.opacity * band.alpha * 0.88).toFixed(2)})`;
      } else {
        ctx.globalAlpha = Math.min(1, rings.opacity * band.alpha * ringLit);
        ctx.fillStyle = band.tint;
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}

/**
 * Renders a resolved celestial body (rPx >= 1.5) via exact 3D world-space pinhole ray-sphere
 * intersection from the ship's position. Because every pixel ray is traced in world space
 * against the true 3D sphere, rotating the camera in place (even at 110° FOV) NEVER rotates
 * the planet's surface, terminator, rings, or atmospheric limb.
 */
export function renderResolvedPlanet(
  ctx: CanvasRenderingContext2D,
  entry: TrueScaleBody,
  dirX: number,
  dirY: number,
  dirZ: number,
  rho: number,
  rPxApprox: number,
  cam: CameraBasis,
  F: number,
  mcx: number,
  mcy: number,
  lightWorld: [number, number, number],
  toCamWorld: [number, number, number],
  vw: number,
  vh: number,
  visorMode: VisorRenderMode = 'OPTICAL',
  starLightIntensity = 1.0
): void {
  const { body, rings, atmoColor, atmoStrength, spinRad } = entry;
  const hasAtmo = atmoColor !== null;
  const showOuterAtmo = hasAtmo && atmoStrength > 0.22 && rPxApprox >= 3.5 && (visorMode === 'IR_THERMAL' || starLightIntensity > 0.05);
  const effTempK = Math.max(body.tempK, body.internalHeatK ?? body.tempK);

  const rSafe = Math.min(0.992, Math.max(1e-9, rho));
  const atmoRho = showOuterAtmo ? Math.min(0.996, rSafe * 1.11) : rSafe;

  // 1. Back half of planetary rings (behind planet)
  if (rings && rPxApprox >= 2.2) {
    renderPlanetaryRingHalf(
      ctx,
      dirX,
      dirY,
      dirZ,
      rSafe,
      rPxApprox,
      rings,
      cam,
      F,
      mcx,
      mcy,
      lightWorld,
      toCamWorld,
      'BACK',
      visorMode,
      starLightIntensity,
      Math.max(40, effTempK * 0.48)
    );
  }

  // 2. Exact perspective screen bounding box for the 3D sphere (+ atmospheric shell)
  const bounds = projectSphereBounds(dirX, dirY, dirZ, atmoRho, cam, F, mcx, mcy, vw, vh);
  if (bounds) {
    const { xMin, xMax, yMin, yMax } = bounds;
    const boxW = xMax - xMin;
    const boxH = yMax - yMin;

    if (boxW > 0 && boxH > 0) {
      const map = getPlanetMap(body);
      const mapRgb = map.rgb;

      // Bounded scratch buffer (max 240px on longest side -> crisp & < 0.8 ms/frame)
      const maxDim = Math.max(boxW, boxH);
      const scale = maxDim > 240 ? 240 / maxDim : 1;
      const sw = Math.max(4, Math.min(MAX_SCRATCH, Math.ceil(boxW * scale)));
      const sh = Math.max(4, Math.min(MAX_SCRATCH, Math.ceil(boxH * scale)));
      const invScaleX = boxW / sw;
      const invScaleY = boxH / sh;

      const { canvas: sc, ctx: sctx, img } = ensureScratch(sw, sh);
      const data = img.data;

      const rho2 = rSafe * rSafe;
      const invRho = 1 / rSafe;
      const atmoSpan = Math.max(1e-9, atmoRho - rSafe);
      const aaPix = Math.max(0.75, Math.max(invScaleX, invScaleY) * 1.1);
      const invF = 1 / F;

      const [irLimbR, irLimbG, irLimbB] = tempToThermalRgb(Math.max(85, effTempK * 0.72));
      const ar = visorMode === 'IR_THERMAL' ? irLimbR : atmoColor ? atmoColor[0] : 0;
      const ag = visorMode === 'IR_THERMAL' ? irLimbG : atmoColor ? atmoColor[1] : 0;
      const ab = visorMode === 'IR_THERMAL' ? irLimbB : atmoColor ? atmoColor[2] : 0;
      const lightX = lightWorld[0];
      const lightY = lightWorld[1];
      const lightZ = lightWorld[2];

      const { fx, fy, fz, rx, ry, rz, ux, uy, uz } = cam;
      const invTwoPi = 1 / (Math.PI * 2);
      const invPi = 1 / Math.PI;
      const isIr = visorMode === 'IR_THERMAL';
      const isVolcanic = body.id === 'sol-io' || body.hazards.some((f) => f.toLowerCase().includes('вулкан'));
      const isGiant = body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT';

      for (let py = 0; py < sh; py++) {
        const worldScreenY = yMin + (py + 0.5) * invScaleY;
        const vs = (mcy - worldScreenY) * invF;
        const baseX = fx + vs * ux;
        const baseY = fy + vs * uy;
        const baseZ = fz + vs * uz;
        const baseLen2 = 1 + vs * vs;

        let idx = py * sw * 4;

        for (let px = 0; px < sw; px++, idx += 4) {
          const worldScreenX = xMin + (px + 0.5) * invScaleX;
          const us = (worldScreenX - mcx) * invF;

          const invL = 1 / Math.sqrt(baseLen2 + us * us);
          const Dx = (baseX + us * rx) * invL;
          const Dy = (baseY + us * ry) * invL;
          const Dz = (baseZ + us * rz) * invL;

          const b = Dx * dirX + Dy * dirY + Dz * dirZ;
          if (b <= 0) {
            data[idx + 3] = 0;
            continue;
          }

          const ex = Dy * dirZ - Dz * dirY;
          const ey = Dz * dirX - Dx * dirZ;
          const ez = Dx * dirY - Dy * dirX;
          const s2 = ex * ex + ey * ey + ez * ez;
          const s = Math.sqrt(s2);

          const aaAngle = aaPix * invL * invF;

          // Outside solid planet disc -> check sunlit outer Rayleigh / thermal shell
          if (s >= rSafe + aaAngle) {
            if (showOuterAtmo && s < atmoRho) {
              const h = (s - rSafe) / atmoSpan;
              const lxN = b * Dx - dirX;
              const lyN = b * Dy - dirY;
              const lzN = b * Dz - dirZ;
              const lInv = 1 / (Math.hypot(lxN, lyN, lzN) || 1);
              const ndotlLimb = (lxN * lightX + lyN * lightY + lzN * lightZ) * lInv;
              const sunMask = isIr
                ? 0.65
                : Math.max(0, Math.min(1, (ndotlLimb + 0.24) * 1.45)) * starLightIntensity;
              const glow = Math.exp(-3.4 * h) * (1 - h) * atmoStrength * sunMask * (isIr ? 0.42 : 0.62);
              if (glow > 0.004) {
                data[idx] = ar;
                data[idx + 1] = ag;
                data[idx + 2] = ab;
                data[idx + 3] = Math.min(255, (glow * 255) | 0);
                continue;
              }
            }
            data[idx + 3] = 0;
            continue;
          }

          const edgeAlpha =
            s <= rSafe - aaAngle
              ? 1
              : Math.max(0, Math.min(1, (rSafe + aaAngle - s) / (2 * aaAngle)));
          if (edgeAlpha <= 0.002) {
            data[idx + 3] = 0;
            continue;
          }

          const disc = rho2 - s2;
          const sqrtDisc = disc > 0 ? Math.sqrt(disc) : 0;
          const tHit = b - sqrtDisc;
          const invN = disc > 0 ? invRho : 1 / Math.max(rSafe, s);

          const nx = (tHit * Dx - dirX) * invN;
          const ny = (tHit * Dy - dirY) * invN;
          const nz = (tHit * Dz - dirZ) * invN;
          const ndotl = nx * lightX + ny * lightY + nz * lightZ;

          const lon = Math.atan2(nx, nz) + spinRad;
          let uCoord = (lon * invTwoPi) % 1;
          if (uCoord < 0) uCoord += 1;
          const vCoord = 0.5 - Math.asin(Math.max(-1, Math.min(1, ny))) * invPi;

          const tx = Math.min(TEX_W - 1, (uCoord * TEX_W) | 0);
          const ty = Math.min(TEX_H - 1, Math.max(0, (vCoord * TEX_H) | 0));
          const ti = (ty * TEX_W + tx) * 3;

          let rr: number;
          let gg: number;
          let bb: number;

          if (isIr) {
            // False-color IR thermal emission driven by internal heat, bands, volcanic spots & insolation
            const luma = (mapRgb[ti] * 0.3 + mapRgb[ti + 1] * 0.59 + mapRgb[ti + 2] * 0.11) / 255;
            const lat = Math.abs(ny);
            const bandMod = isGiant
              ? (0.72 + 0.52 * Math.sin(ny * 26 + luma * 3.1)) * (1.16 - 0.35 * lat)
              : isVolcanic
                ? luma < 0.42
                  ? 2.4
                  : 0.85 + luma * 0.45
                : body.isChemosyntheticOcean
                  ? 0.82 + (luma < 0.52 ? 0.72 : 0.12)
                  : 0.76 + luma * 0.48;
            const dayBoost = starLightIntensity > 0.05 && ndotl > 0 ? ndotl * 0.34 * starLightIntensity : 0;
            const localTemp = Math.max(22, effTempK * (bandMod + dayBoost));
            const [tr, tg, tb] = tempToThermalRgb(localTemp);
            // Limb darkening in thermal IR (cooler upper atmosphere at glancing angles)
            const cosView = Math.max(0.15, sqrtDisc * invRho);
            const limbDark = 0.62 + 0.38 * Math.pow(cosView, 0.55);
            rr = tr * limbDark;
            gg = tg * limbDark;
            bb = tb * limbDark;
          } else {
            let diff: number;
            if (ndotl > 0) {
              diff = Math.pow(ndotl, 0.84) * 1.06 * starLightIntensity + 0.008;
            } else {
              const twilight = hasAtmo
                ? Math.max(0, 1 + ndotl * 6.5) * 0.09 * atmoStrength * starLightIntensity
                : 0;
              diff = (starLightIntensity > 0.05 ? 0.014 : 0.006) + twilight;
            }

            rr = mapRgb[ti] * diff;
            gg = mapRgb[ti + 1] * diff;
            bb = mapRgb[ti + 2] * diff;

            // Subtle self-luminous red-amber glow on very hot worlds (>520K) in dark space
            if (effTempK > 520) {
              const glowK = Math.min(0.85, (effTempK - 520) / 900);
              const bandGlow = 0.65 + 0.35 * Math.sin(ny * 24 + (mapRgb[ti] / 255) * 2.5);
              rr += 175 * glowK * bandGlow;
              gg += 38 * glowK * bandGlow;
              bb += 12 * glowK * bandGlow;
            }

            if (hasAtmo && starLightIntensity > 0.04) {
              const cosView = sqrtDisc * invRho;
              const fresnel = Math.pow(1 - cosView, 2.7) * atmoStrength;
              const sunMask = Math.max(0, Math.min(1, (ndotl + 0.18) * 1.45)) * starLightIntensity;
              const limbGlow = fresnel * sunMask * 0.92;
              rr += ar * limbGlow;
              gg += ag * limbGlow;
              bb += ab * limbGlow;

              if (ndotl > -0.14 && ndotl < 0.14) {
                const tw = (1 - Math.abs(ndotl) / 0.14) * 0.14 * atmoStrength * starLightIntensity;
                rr += 245 * tw;
                gg += 125 * tw;
                bb += 68 * tw;
              }
            }
          }

          // Seamless limb transition into outer atmospheric halo on AA fringe pixels
          if (showOuterAtmo && edgeAlpha < 1) {
            const sunMask = isIr
              ? 0.65
              : Math.max(0, Math.min(1, (ndotl + 0.24) * 1.45)) * starLightIntensity;
            const haloA = atmoStrength * sunMask * (isIr ? 0.42 : 0.62) * (1 - edgeAlpha);
            const outA = edgeAlpha + haloA;
            if (outA > 0.002) {
              const invOut = 1 / outA;
              rr = (rr * edgeAlpha + ar * haloA) * invOut;
              gg = (gg * edgeAlpha + ag * haloA) * invOut;
              bb = (bb * edgeAlpha + ab * haloA) * invOut;
              data[idx] = rr > 255 ? 255 : rr < 0 ? 0 : rr;
              data[idx + 1] = gg > 255 ? 255 : gg < 0 ? 0 : gg;
              data[idx + 2] = bb > 255 ? 255 : bb < 0 ? 0 : bb;
              data[idx + 3] = Math.min(255, (outA * 255) | 0);
              continue;
            }
          }

          data[idx] = rr > 255 ? 255 : rr < 0 ? 0 : rr;
          data[idx + 1] = gg > 255 ? 255 : gg < 0 ? 0 : gg;
          data[idx + 2] = bb > 255 ? 255 : bb < 0 ? 0 : bb;
          data[idx + 3] = (edgeAlpha * 255) | 0;
        }
      }

      sctx.clearRect(0, 0, sw, sh);
      sctx.putImageData(img, 0, 0);
      ctx.drawImage(sc, 0, 0, sw, sh, xMin, yMin, boxW, boxH);
    }
  }

  // 3. Front half of planetary rings (in front of planet)
  if (rings && rPxApprox >= 2.2) {
    renderPlanetaryRingHalf(
      ctx,
      dirX,
      dirY,
      dirZ,
      rSafe,
      rPxApprox,
      rings,
      cam,
      F,
      mcx,
      mcy,
      lightWorld,
      toCamWorld,
      'FRONT',
      visorMode,
      starLightIntensity,
      Math.max(40, effTempK * 0.48)
    );
  }
}

/**
 * Renders procedural ion (cyan-blue, strictly anti-solar) and dust (pale-gold, slightly swept)
 * tails for a COMET body when close enough to a luminous star (distStarAu < 4.8 AU).
 */
export function renderCometTail(
  ctx: CanvasRenderingContext2D,
  entry: TrueScaleBody,
  starXKm: number,
  starYKm: number,
  starZKm: number,
  shipXKm: number,
  shipYKm: number,
  shipZKm: number,
  cam: CameraBasis,
  F: number,
  mcx: number,
  mcy: number,
  vw: number,
  vh: number,
  visorMode: VisorRenderMode = 'OPTICAL'
): void {
  const sx = entry.xKm - starXKm;
  const sy = entry.yKm - starYKm;
  const sz = entry.zKm - starZKm;
  const rStarKm = Math.hypot(sx, sy, sz);
  const rStarAu = rStarKm / AU_KM;
  if (rStarAu > 4.8 || rStarKm < 1e3) return;

  // Anti-solar unit vector (ion tail points straight away from star)
  const ax = sx / rStarKm;
  const ay = sy / rStarKm;
  const az = sz / rStarKm;

  // Dust tail slightly lags in orbital plane (tangential cross with Y-up)
  let tx = -az;
  let ty = 0;
  let tz = ax;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  tx /= tLen;
  tz /= tLen;

  const activity = Math.max(0.08, Math.min(1, Math.pow((4.8 - rStarAu) / 4.2, 1.35)));
  const ionLenKm = (1_800_000 + activity * 9_500_000) * Math.min(1.6, 1 / Math.max(0.35, rStarAu));
  const dustLenKm = ionLenKm * 0.68;

  const projectWorld = (wx: number, wy: number, wz: number): [number, number] | null => {
    const dx = wx - shipXKm;
    const dy = wy - shipYKm;
    const dz = wz - shipZKm;
    const f = dx * cam.fx + dy * cam.fy + dz * cam.fz;
    if (f <= 10) return null;
    const r = dx * cam.rx + dy * cam.ry + dz * cam.rz;
    const u = dx * cam.ux + dy * cam.uy + dz * cam.uz;
    return [mcx + (F * r) / f, mcy - (F * u) / f];
  };

  const pHead = projectWorld(entry.xKm, entry.yKm, entry.zKm);
  const pIonEnd = projectWorld(
    entry.xKm + ax * ionLenKm,
    entry.yKm + ay * ionLenKm,
    entry.zKm + az * ionLenKm
  );
  const pDustEnd = projectWorld(
    entry.xKm + (ax * 0.92 + tx * 0.34) * dustLenKm,
    entry.yKm + ay * dustLenKm,
    entry.zKm + (az * 0.92 + tz * 0.34) * dustLenKm
  );
  if (!pHead) return;

  // Skip if head is wildly off-screen and ends are also off-screen
  const inBounds = (p: [number, number] | null) =>
    p !== null && p[0] >= -vw * 0.5 && p[0] <= vw * 1.5 && p[1] >= -vh * 0.5 && p[1] <= vh * 1.5;
  if (!inBounds(pHead) && !inBounds(pIonEnd) && !inBounds(pDustEnd)) return;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // Soft coma halo around nucleus
  const comaR = Math.max(4, Math.min(34, (140000 / Math.max(25000, entry.distShipKm)) * F * 0.08 + 5 * activity));
  const comaGrad = ctx.createRadialGradient(pHead[0], pHead[1], 0.5, pHead[0], pHead[1], comaR);
  if (visorMode === 'IR_THERMAL') {
    comaGrad.addColorStop(0, `rgba(255, 224, 130, ${(0.72 * activity).toFixed(2)})`);
    comaGrad.addColorStop(0.45, `rgba(249, 115, 22, ${(0.34 * activity).toFixed(2)})`);
    comaGrad.addColorStop(1, 'rgba(0,0,0,0)');
  } else {
    comaGrad.addColorStop(0, `rgba(224, 248, 255, ${(0.78 * activity).toFixed(2)})`);
    comaGrad.addColorStop(0.45, `rgba(125, 211, 252, ${(0.32 * activity).toFixed(2)})`);
    comaGrad.addColorStop(1, 'rgba(0,0,0,0)');
  }
  ctx.fillStyle = comaGrad;
  ctx.beginPath();
  ctx.arc(pHead[0], pHead[1], comaR, 0, Math.PI * 2);
  ctx.fill();

  // Dust tail (broader pale-gold / amber fan)
  if (pDustEnd) {
    const dx = pDustEnd[0] - pHead[0];
    const dy = pDustEnd[1] - pHead[1];
    const len = Math.hypot(dx, dy);
    if (len > 4) {
      const perpX = -dy / len;
      const perpY = dx / len;
      const wEnd = Math.max(5, Math.min(48, len * 0.14));
      const dg = ctx.createLinearGradient(pHead[0], pHead[1], pDustEnd[0], pDustEnd[1]);
      if (visorMode === 'IR_THERMAL') {
        dg.addColorStop(0, `rgba(251, 146, 60, ${(0.42 * activity).toFixed(2)})`);
        dg.addColorStop(0.55, `rgba(234, 88, 12, ${(0.18 * activity).toFixed(2)})`);
        dg.addColorStop(1, 'rgba(234, 88, 12, 0)');
      } else {
        dg.addColorStop(0, `rgba(253, 230, 168, ${(0.34 * activity).toFixed(2)})`);
        dg.addColorStop(0.55, `rgba(238, 206, 148, ${(0.14 * activity).toFixed(2)})`);
        dg.addColorStop(1, 'rgba(238, 206, 148, 0)');
      }
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.moveTo(pHead[0], pHead[1]);
      ctx.lineTo(pDustEnd[0] + perpX * wEnd, pDustEnd[1] + perpY * wEnd);
      ctx.lineTo(pDustEnd[0] - perpX * wEnd, pDustEnd[1] - perpY * wEnd);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Ion tail (crisp straight cyan-blue beam strictly away from star)
  if (pIonEnd) {
    const dx = pIonEnd[0] - pHead[0];
    const dy = pIonEnd[1] - pHead[1];
    const len = Math.hypot(dx, dy);
    if (len > 5) {
      const perpX = -dy / len;
      const perpY = dx / len;
      const wEnd = Math.max(2.5, Math.min(18, len * 0.045));
      const ig = ctx.createLinearGradient(pHead[0], pHead[1], pIonEnd[0], pIonEnd[1]);
      if (visorMode === 'IR_THERMAL') {
        ig.addColorStop(0, `rgba(253, 224, 71, ${(0.45 * activity).toFixed(2)})`);
        ig.addColorStop(0.5, `rgba(249, 115, 22, ${(0.18 * activity).toFixed(2)})`);
        ig.addColorStop(1, 'rgba(249, 115, 22, 0)');
      } else {
        ig.addColorStop(0, `rgba(125, 211, 252, ${(0.55 * activity).toFixed(2)})`);
        ig.addColorStop(0.5, `rgba(56, 189, 248, ${(0.22 * activity).toFixed(2)})`);
        ig.addColorStop(1, 'rgba(56, 189, 248, 0)');
      }
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.moveTo(pHead[0], pHead[1]);
      ctx.lineTo(pIonEnd[0] + perpX * wEnd, pIonEnd[1] + perpY * wEnd);
      ctx.lineTo(pIonEnd[0] - perpX * wEnd, pIonEnd[1] - perpY * wEnd);
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.restore();
}

/**
 * Computes photometric RGB + radius for an unresolved planet/moon (rPx < 1.5)
 * to be injected directly into the ImageData buffer via splat().
 */
export function computePointPlanetSplat(
  entry: TrueScaleBody,
  starLumSolar: number,
  cosPhase: number,
  visorMode: VisorRenderMode = 'OPTICAL',
  starLightIntensity = 1.0
): { r: number; g: number; b: number; rc: number; rh: number; ah: number } {
  const effTemp = Math.max(entry.body.tempK, entry.body.internalHeatK ?? entry.body.tempK);

  if (visorMode === 'IR_THERMAL') {
    const [tr, tg, tb] = tempToThermalRgb(effTemp);
    const heatScore = Math.max(0.18, Math.min(1, (effTemp - 25) / 420));
    const alpha = Math.min(1, 0.45 + heatScore * 0.55);
    const rc = Math.min(2.6, 0.9 + heatScore * 1.35);
    const rh = heatScore > 0.45 ? rc * 2.5 : 0;
    const ah = heatScore > 0.45 ? (heatScore - 0.45) * 0.48 : 0;
    return {
      r: tr * alpha,
      g: tg * alpha,
      b: tb * alpha,
      rc,
      rh,
      ah,
    };
  }

  if (starLightIntensity < 0.04) {
    // Virtually invisible in starless dark space unless very hot internally
    if (effTemp < 500) {
      return { r: 10, g: 12, b: 18, rc: 0.7, rh: 0, ah: 0 };
    }
    const glow = Math.min(1, (effTemp - 500) / 700);
    return { r: 170 * glow, g: 45 * glow, b: 22 * glow, rc: 1.0, rh: 0, ah: 0 };
  }

  const phase = Math.max(0.02, lambertPhaseFunction(cosPhase));
  const rStarAu = Math.max(0.05, entry.distStarKm / AU_KM);
  const dShipAu = Math.max(1e-5, entry.distShipKm / AU_KM);
  const rEarthRatio = entry.radiusKm / 6371;

  const flux =
    (entry.albedo * rEarthRatio * rEarthRatio * phase * Math.max(0.02, starLumSolar) * starLightIntensity) /
    (rStarAu * rStarAu * dShipAu * dShipAu);

  const raw = flux * 1.45;
  const tone = Math.max(0.22, tm(raw));
  const [br, bg, bb] = hexToRgb(entry.body.color || '#cbd5e1');

  const whiteMix = Math.max(0, Math.min(0.65, (tone - 0.55) * 1.4));
  const cr = br + (255 - br) * whiteMix;
  const cg = bg + (255 - bg) * whiteMix;
  const cb = bb + (255 - bb) * whiteMix;

  const alpha = Math.min(1, 0.42 + tone * 0.95);
  const rc = Math.min(2.4, 0.85 + tone * 1.15);
  const rh = tone > 0.62 ? rc * 2.4 : 0;
  const ah = tone > 0.62 ? (tone - 0.62) * 0.42 : 0;

  return {
    r: cr * alpha,
    g: cg * alpha,
    b: cb * alpha,
    rc,
    rh,
    ah,
  };
}
