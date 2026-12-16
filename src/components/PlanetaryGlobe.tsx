import React, { useEffect, useMemo, useRef } from 'react';
import { mulberry32, hashString, clamp } from '../engine/prng';
import {
  getGiantJetStreams,
  getProvinceEstimates,
  latLonToUnit,
  sampleGlobeResourceField,
  type OrbitalDssProfile,
} from '../engine/surfaceGen';
import type {
  BodyDssState,
  CelestialBody,
  OrbitRegime,
  ResourceFilterKey,
  SiteRuntimeState,
  SurfaceSite,
} from '../types/game';

export interface ProbeFlightAnim {
  id: number;
  startLat: number;
  startLon: number;
  targetLat: number;
  targetLon: number;
  gravBend: boolean;
  radiusDeg: number;
  startedAt: number;
}

interface PlanetaryGlobeProps {
  body: CelestialBody;
  sites: SurfaceSite[];
  siteStates: Record<string, SiteRuntimeState>;
  dssState: BodyDssState | undefined;
  orbitalProfile: OrbitalDssProfile;
  systemDay: number;
  selectedSiteId: string | null;
  orbitRegime: OrbitRegime;
  landedSiteId: string | null;
  activeFilter: ResourceFilterKey;
  aimMode: 'DSS' | 'INSPECT';
  canFireDss: boolean;
  probeFlights: ProbeFlightAnim[];
  radarAnimAt: number;
  onSelectSite: (siteId: string) => void;
  onFireProbeAt: (latDeg: number, lonDeg: number, gravBend: boolean) => void;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const HM_RES = 148;

function withAlpha(color: string, alpha: number): string {
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgba(${r},${g},${b},${alpha})`;
    }
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      return `rgba(${r},${g},${b},${alpha})`;
    }
  }
  const rgbMatch = trimmed.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]},${rgbMatch[2]},${rgbMatch[3]},${alpha})`;
  }
  return `rgba(148,163,184,${alpha})`;
}

const FOCUS_COLORS: Record<SurfaceSite['focus'], string> = {
  ICE: '#38bdf8',
  ORE: '#f59e0b',
  RARE: '#fb923c',
  ISO: '#c084fc',
  ION: '#60a5fa',
};

function getHeatmapRgb(filter: ResourceFilterKey, val: number): [number, number, number, number] {
  const v = clamp(val, 0, 1);
  if (filter === 'ICE' || filter === 'ION') {
    // Deep teal -> bright cyan -> white-ice
    const r = Math.round(12 + v * v * 170);
    const g = Math.round(90 + v * 150);
    const b = Math.round(165 + v * 90);
    const a = Math.round(48 + v * 142);
    return [r, g, b, a];
  }
  if (filter === 'ORE') {
    // Slate brown -> amber -> bright gold
    const r = Math.round(135 + v * 120);
    const g = Math.round(70 + v * 145);
    const b = Math.round(20 + v * 45);
    const a = Math.round(44 + v * 144);
    return [r, g, b, a];
  }
  if (filter === 'RARE') {
    // Plum -> violet -> bright magenta-amber
    const r = Math.round(115 + v * 135);
    const g = Math.round(35 + v * 110);
    const b = Math.round(160 + v * 92);
    const a = Math.round(46 + v * 148);
    return [r, g, b, a];
  }
  if (filter === 'ISO') {
    // Deep emerald -> neon green -> lime-white
    const r = Math.round(18 + v * 120);
    const g = Math.round(115 + v * 138);
    const b = Math.round(75 + v * 85);
    const a = Math.round(46 + v * 148);
    return [r, g, b, a];
  }
  // TURB: amber -> crimson
  const r = Math.round(170 + v * 85);
  const g = Math.round(150 - v * 105);
  const b = Math.round(28);
  const a = Math.round(52 + v * 148);
  return [r, g, b, a];
}

interface TerrainPatch {
  lat: number;
  lon: number;
  rad: number;
  shade: string;
}

interface HoverTarget {
  sx: number;
  sy: number;
  latDeg: number;
  lonDeg: number;
  gravBend: boolean;
  nearestSite: SurfaceSite | null;
  inAimZone: boolean;
}

export const PlanetaryGlobe: React.FC<PlanetaryGlobeProps> = ({
  body,
  sites,
  siteStates,
  dssState,
  orbitalProfile,
  systemDay,
  selectedSiteId,
  orbitRegime,
  landedSiteId,
  activeFilter,
  aimMode,
  canFireDss,
  probeFlights,
  radarAnimAt,
  onSelectSite,
  onFireProbeAt,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const heatmapMetaRef = useRef<{
    bodyId: string;
    lon: number;
    lat: number;
    filter: ResourceFilterKey;
    impactCount: number;
    passivePct: number;
    dayBucket: number;
  }>({
    bodyId: '',
    lon: -999,
    lat: -999,
    filter: 'COVERAGE',
    impactCount: -1,
    passivePct: -1,
    dayBucket: -1,
  });

  const rotRef = useRef<{ lon: number; lat: number; targetLon: number | null; autoSpin: boolean }>({
    lon: 0.4,
    lat: 0.18,
    targetLon: null,
    autoSpin: true,
  });
  const dragRef = useRef<{ x: number; y: number; lon: number; lat: number; moved: boolean } | null>(null);
  const pointerRef = useRef<{ x: number; y: number; inside: boolean }>({ x: 0, y: 0, inside: false });
  const geomRef = useRef<{ cx: number; cy: number; R: number; cw: number; ch: number }>({
    cx: 200,
    cy: 200,
    R: 120,
    cw: 400,
    ch: 400,
  });
  const projectedRef = useRef<{ id: string; sx: number; sy: number; front: boolean }[]>([]);

  const isBelt = body.kind === 'ASTEROID_BELT' || body.kind === 'ICE_BELT' || body.kind === 'RING';
  const isGiant = body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT';
  const isStar = body.kind === 'STAR';

  // Pause auto-spin while actively aiming DSS reticle so cursor holds steady
  useEffect(() => {
    if (aimMode === 'DSS') {
      rotRef.current.autoSpin = false;
    }
  }, [aimMode]);

  // Deterministic terrain patches
  const patches = useMemo<TerrainPatch[]>(() => {
    const rnd = mulberry32(hashString(body.id) ^ 0x19a4f);
    const list: TerrainPatch[] = [];
    const count = isBelt ? 56 : isGiant ? 18 : 34;
    for (let i = 0; i < count; i++) {
      const lat = (rnd() * 140 - 70) * DEG2RAD;
      const lon = (rnd() * 360 - 180) * DEG2RAD;
      const rad = isBelt ? 0.03 + rnd() * 0.08 : 0.08 + rnd() * 0.22;
      let shade = 'rgba(255,255,255,0.08)';
      if (body.kind === 'TERRESTRIAL') {
        shade = rnd() < 0.55 ? 'rgba(52,211,153,0.22)' : 'rgba(180,210,255,0.14)';
      } else if (body.kind === 'ICE_MOON' || body.kind === 'ICE_BELT') {
        shade = rnd() < 0.5 ? 'rgba(186,230,253,0.18)' : 'rgba(14,116,144,0.24)';
      } else if (isGiant) {
        shade = rnd() < 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.2)';
      } else {
        shade = rnd() < 0.5 ? 'rgba(15,23,42,0.28)' : 'rgba(255,255,255,0.09)';
      }
      list.push({ lat, lon, rad, shade });
    }
    return list;
  }, [body.id, body.kind, isBelt, isGiant]);

  // Smoothly rotate globe to face newly selected site if on far side
  useEffect(() => {
    if (!selectedSiteId || isBelt) return;
    const site = sites.find((s) => s.id === selectedSiteId);
    if (!site) return;
    const siteLonRad = site.lonDeg * DEG2RAD;
    const diff = Math.atan2(
      Math.sin(siteLonRad - rotRef.current.lon),
      Math.cos(siteLonRad - rotRef.current.lon)
    );
    if (Math.abs(diff) > 1.05) {
      rotRef.current.targetLon = siteLonRad;
      rotRef.current.autoSpin = false;
    }
  }, [selectedSiteId, sites, isBelt]);

  const propsRef = useRef({
    body,
    sites,
    siteStates,
    dssState,
    orbitalProfile,
    systemDay,
    selectedSiteId,
    orbitRegime,
    landedSiteId,
    activeFilter,
    aimMode,
    canFireDss,
    probeFlights,
    radarAnimAt,
    patches,
    isBelt,
    isGiant,
    isStar,
  });
  propsRef.current = {
    body,
    sites,
    siteStates,
    dssState,
    orbitalProfile,
    systemDay,
    selectedSiteId,
    orbitRegime,
    landedSiteId,
    activeFilter,
    aimMode,
    canFireDss,
    probeFlights,
    radarAnimAt,
    patches,
    isBelt,
    isGiant,
    isStar,
  };

  function resolveScreenToSphere(
    sx: number,
    sy: number,
    cx: number,
    cy: number,
    R: number,
    camLon: number,
    camLat: number,
    beltMode: boolean,
    siteList: SurfaceSite[]
  ): HoverTarget | null {
    const dx = sx - cx;
    const dy = sy - cy;
    const dist = Math.hypot(dx, dy);

    if (beltMode) {
      if (dist > R * 1.38) return null;
      const lonDeg = ((Math.atan2(dy / 0.74, dx) * RAD2DEG) % 360 + 540) % 360 - 180;
      const latDeg = clamp((0.5 - dist / (R * 1.2)) * 45, -45, 45);
      const u = latLonToUnit(latDeg, lonDeg);
      let nearest = siteList[0] ?? null;
      let bestDot = -2;
      for (const s of siteList) {
        const su = latLonToUnit(s.latDeg, s.lonDeg);
        const dot = u.ux * su.ux + u.uy * su.uy + u.uz * su.uz;
        if (dot > bestDot) {
          bestDot = dot;
          nearest = s;
        }
      }
      return {
        sx,
        sy,
        latDeg,
        lonDeg,
        gravBend: false,
        nearestSite: nearest,
        inAimZone: true,
      };
    }

    const outerLimbR = R * 1.38;
    if (dist > outerLimbR) return null;

    let xc: number;
    let yc: number;
    let zc: number;
    let gravBend = false;

    if (dist <= R * 0.985) {
      xc = dx / R;
      yc = -dy / R;
      zc = Math.sqrt(Math.max(0, 1 - xc * xc - yc * yc));
    } else {
      // Gravity-assist bending around the planet's limb onto the far hemisphere!
      gravBend = true;
      const t = clamp((dist - R * 0.985) / (outerLimbR - R * 0.985), 0, 1);
      const phi = Math.atan2(-dy, dx);
      const alpha = Math.PI * 0.5 + t * (Math.PI * 0.45);
      const sinA = Math.sin(alpha);
      xc = Math.cos(phi) * sinA;
      yc = Math.sin(phi) * sinA;
      zc = Math.cos(alpha); // negative (far hemisphere)
    }

    const cosCamLat = Math.cos(camLat);
    const sinCamLat = Math.sin(camLat);
    const yWorld = yc * cosCamLat + zc * sinCamLat;
    const zRot = -yc * sinCamLat + zc * cosCamLat;
    const xRot = xc;

    const latDeg = Math.asin(clamp(yWorld, -1, 1)) * RAD2DEG;
    const lonRad = camLon + Math.atan2(xRot, zRot);
    const lonDeg = (((lonRad * RAD2DEG) % 360) + 540) % 360 - 180;

    const u = latLonToUnit(latDeg, lonDeg);
    let nearest: SurfaceSite | null = siteList[0] ?? null;
    let bestDot = -2;
    for (const s of siteList) {
      const su = latLonToUnit(s.latDeg, s.lonDeg);
      const dot = u.ux * su.ux + u.uy * su.uy + u.uz * su.uz;
      if (dot > bestDot) {
        bestDot = dot;
        nearest = s;
      }
    }

    return {
      sx,
      sy,
      latDeg,
      lonDeg,
      gravBend,
      nearestSite: nearest,
      inAimZone: true,
    };
  }

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    if (!heatmapCanvasRef.current) {
      const hm = document.createElement('canvas');
      hm.width = HM_RES;
      hm.height = HM_RES;
      heatmapCanvasRef.current = hm;
    }

    let rafId = 0;
    let lastTs = 0;

    function projectSphere(
      latRad: number,
      lonRad: number,
      camLon: number,
      camLat: number,
      cx: number,
      cy: number,
      R: number
    ) {
      const dLon = lonRad - camLon;
      const cosLat = Math.cos(latRad);
      const sinLat = Math.sin(latRad);
      const cosCamLat = Math.cos(camLat);
      const sinCamLat = Math.sin(camLat);

      const x = cosLat * Math.sin(dLon);
      const y = sinLat * cosCamLat - cosLat * Math.cos(dLon) * sinCamLat;
      const z = sinLat * sinCamLat + cosLat * Math.cos(dLon) * cosCamLat;
      return {
        sx: cx + x * R,
        sy: cy - y * R,
        z,
      };
    }

    function rebuildHeatmapBuffer(
      camLon: number,
      camLat: number,
      p: typeof propsRef.current
    ) {
      const hmCv = heatmapCanvasRef.current;
      if (!hmCv || p.isBelt || p.isStar) return;
      const hctx = hmCv.getContext('2d');
      if (!hctx) return;

      const impacts = p.dssState?.impacts ?? [];
      const passivePct = clamp(p.dssState?.passiveRadarPct ?? 0, 0, 100);
      const dayBucket = Math.floor(p.systemDay * 2);
      const meta = heatmapMetaRef.current;

      const rotChanged =
        Math.abs(camLon - meta.lon) > 0.012 || Math.abs(camLat - meta.lat) > 0.012;
      const stateChanged =
        meta.bodyId !== p.body.id ||
        meta.filter !== p.activeFilter ||
        meta.impactCount !== impacts.length ||
        meta.passivePct !== passivePct ||
        (p.isGiant && meta.dayBucket !== dayBucket);

      if (!rotChanged && !stateChanged) return;

      meta.bodyId = p.body.id;
      meta.lon = camLon;
      meta.lat = camLat;
      meta.filter = p.activeFilter;
      meta.impactCount = impacts.length;
      meta.passivePct = passivePct;
      meta.dayBucket = dayBucket;

      const img = hctx.createImageData(HM_RES, HM_RES);
      const data = img.data;

      if (impacts.length === 0 && passivePct <= 0) {
        hctx.putImageData(img, 0, 0);
        return;
      }

      const cosCamLat = Math.cos(camLat);
      const sinCamLat = Math.sin(camLat);
      const cosCamLon = Math.cos(camLon);
      const sinCamLon = Math.sin(camLon);

      const siteUnits = p.sites.map((s) => ({
        site: s,
        ...latLonToUnit(s.latDeg, s.lonDeg),
      }));
      const impactCaps = impacts.map((imp) => ({
        ...latLonToUnit(imp.latDeg, imp.lonDeg),
        cosR: Math.cos(clamp(imp.radiusDeg, 8, 85) * DEG2RAD),
      }));
      const jetStreams = p.isGiant ? getGiantJetStreams(p.body, p.systemDay) : [];

      const half = HM_RES / 2;
      const provIdxArr = new Int16Array(HM_RES * HM_RES);
      const fieldArr = new Float32Array(HM_RES * HM_RES);
      const covArr = new Uint8Array(HM_RES * HM_RES);
      provIdxArr.fill(-1);

      for (let py = 0; py < HM_RES; py++) {
        const yc = (half - py - 0.5) / half;
        for (let px = 0; px < HM_RES; px++) {
          const xc = (px + 0.5 - half) / half;
          const r2 = xc * xc + yc * yc;
          if (r2 > 0.996) continue;
          const zc = Math.sqrt(Math.max(0, 1 - r2));

          // Inverse pitch then yaw to world unit vector (ux, uy, uz)
          const uy = yc * cosCamLat + zc * sinCamLat;
          const zRot = -yc * sinCamLat + zc * cosCamLat;
          const xRot = xc;
          const ux = xRot * cosCamLon + zRot * sinCamLon;
          const uz = -xRot * sinCamLon + zRot * cosCamLon;

          let covered = false;
          for (let j = 0; j < impactCaps.length; j++) {
            const ic = impactCaps[j];
            if (ux * ic.ux + uy * ic.uy + uz * ic.uz >= ic.cosR) {
              covered = true;
              break;
            }
          }
          if (!covered && passivePct > 0) {
            const lonDeg = Math.atan2(ux, uz) * RAD2DEG;
            if (((lonDeg + 180) / 360) * 100 <= passivePct) {
              covered = true;
            }
          }
          if (!covered) continue;

          const idx = py * HM_RES + px;
          covArr[idx] = 1;

          let bestIdx = 0;
          let bestDot = -2;
          for (let k = 0; k < siteUnits.length; k++) {
            const su = siteUnits[k];
            const d = ux * su.ux + uy * su.uy + uz * su.uz;
            if (d > bestDot) {
              bestDot = d;
              bestIdx = k;
            }
          }
          provIdxArr[idx] = bestIdx;

          if (p.activeFilter === 'COVERAGE') {
            // Cyan-blue DSS tactical hex/lat-lon overlay
            const latDeg = Math.asin(clamp(uy, -1, 1)) * RAD2DEG;
            const lonDeg = Math.atan2(ux, uz) * RAD2DEG;
            const gridLine =
              Math.abs(((latDeg + 90) % 15) - 7.5) > 6.5 ||
              Math.abs(((lonDeg + 180) % 15) - 7.5) > 6.5;
            const o = idx * 4;
            data[o] = gridLine ? 125 : 22;
            data[o + 1] = gridLine ? 226 : 168;
            data[o + 2] = 252;
            data[o + 3] = gridLine ? 138 : 66;
          } else {
            const val = sampleGlobeResourceField(
              ux,
              uy,
              uz,
              siteUnits[bestIdx].site,
              p.body,
              p.activeFilter,
              jetStreams
            );
            fieldArr[idx] = val;
            const [r, g, b, a] = getHeatmapRgb(p.activeFilter, val);
            const o = idx * 4;
            data[o] = r;
            data[o + 1] = g;
            data[o + 2] = b;
            data[o + 3] = a;
          }
        }
      }

      // Second pass: Voronoi province boundary lines & probability contour isolines
      for (let py = 1; py < HM_RES - 1; py++) {
        for (let px = 1; px < HM_RES - 1; px++) {
          const idx = py * HM_RES + px;
          if (!covArr[idx]) continue;

          const curProv = provIdxArr[idx];
          const isVoronoiEdge =
            (covArr[idx + 1] && provIdxArr[idx + 1] !== curProv) ||
            (covArr[idx + HM_RES] && provIdxArr[idx + HM_RES] !== curProv);

          if (isVoronoiEdge) {
            const o = idx * 4;
            data[o] = 186;
            data[o + 1] = 230;
            data[o + 2] = 253;
            data[o + 3] = 195;
            continue;
          }

          if (p.activeFilter !== 'COVERAGE') {
            const v0 = fieldArr[idx];
            const vx = covArr[idx + 1] ? fieldArr[idx + 1] : v0;
            const vy = covArr[idx + HM_RES] ? fieldArr[idx + HM_RES] : v0;
            const b0 = Math.floor(v0 * 5);
            const bx = Math.floor(vx * 5);
            const by = Math.floor(vy * 5);
            if (b0 !== bx || b0 !== by) {
              const o = idx * 4;
              data[o] = 248;
              data[o + 1] = 250;
              data[o + 2] = 252;
              data[o + 3] = 180;
            }
          }
        }
      }

      hctx.putImageData(img, 0, 0);
    }

    function draw(ts: number) {
      if (!lastTs) lastTs = ts;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;

      const p = propsRef.current;
      if (!cv || !ctx) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = cv.getBoundingClientRect();
      const cw = Math.max(280, Math.floor(rect.width));
      const ch = Math.max(280, Math.floor(rect.height));
      if (cv.width !== cw * dpr || cv.height !== ch * dpr) {
        cv.width = cw * dpr;
        cv.height = ch * dpr;
      }

      // Smooth globe rotation
      if (!dragRef.current && !p.isBelt) {
        if (rotRef.current.targetLon !== null) {
          const diff = Math.atan2(
            Math.sin(rotRef.current.targetLon - rotRef.current.lon),
            Math.cos(rotRef.current.targetLon - rotRef.current.lon)
          );
          if (Math.abs(diff) < 0.02) {
            rotRef.current.lon = rotRef.current.targetLon;
            rotRef.current.targetLon = null;
          } else {
            rotRef.current.lon += diff * Math.min(1, dt * 6);
          }
        } else if (rotRef.current.autoSpin && p.aimMode !== 'DSS') {
          rotRef.current.lon += dt * 0.065;
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      ctx.fillStyle = '#04060a';
      ctx.fillRect(0, 0, cw, ch);

      const cx = cw / 2;
      const cy = ch / 2;
      const R = Math.min(cw, ch) * 0.34;
      geomRef.current = { cx, cy, R, cw, ch };
      const nowSec = ts / 1000;

      // Calibration crosshair
      ctx.strokeStyle = 'rgba(28,39,58,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(16, cy);
      ctx.lineTo(cw - 16, cy);
      ctx.moveTo(cx, 16);
      ctx.lineTo(cx, ch - 16);
      ctx.stroke();

      const projectedSites: { id: string; sx: number; sy: number; front: boolean }[] = [];
      const impacts = p.dssState?.impacts ?? [];
      const passivePct = p.dssState?.passiveRadarPct ?? 0;

      if (p.isBelt) {
        const fieldR = Math.min(cw, ch) * 0.41;
        geomRef.current = { cx, cy, R: fieldR * 0.85, cw, ch };

        // Belt sector wedges (heatmap & coverage)
        for (let i = 0; i < p.sites.length; i++) {
          const site = p.sites[i];
          const st = p.siteStates[site.id];
          const probed = Boolean(st?.probed);
          const a0 = ((i / p.sites.length) * Math.PI * 2) - Math.PI;
          const a1 = (((i + 1) / p.sites.length) * Math.PI * 2) - Math.PI;

          if (probed || st?.radarRevealed) {
            ctx.save();
            ctx.beginPath();
            ctx.ellipse(cx, cy, fieldR, fieldR * 0.74, 0, a0, a1);
            ctx.ellipse(cx, cy, fieldR * 0.34, fieldR * 0.25, 0, a1, a0, true);
            ctx.closePath();

            if (p.activeFilter === 'COVERAGE') {
              ctx.fillStyle = probed ? 'rgba(34,211,238,0.16)' : 'rgba(56,189,248,0.07)';
            } else {
              const val =
                p.activeFilter === 'ICE'
                  ? site.iceWeight
                  : p.activeFilter === 'ORE'
                    ? site.oreWeight
                    : p.activeFilter === 'RARE'
                      ? site.rareWeight
                      : site.isoWeight;
              const [r, g, b, a] = getHeatmapRgb(p.activeFilter, val);
              ctx.fillStyle = `rgba(${r},${g},${b},${(a / 255) * 0.55})`;
            }
            ctx.fill();
            ctx.strokeStyle = 'rgba(125,211,252,0.28)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.restore();
          }
        }

        ctx.strokeStyle = p.body.kind === 'ICE_BELT' ? 'rgba(56,189,248,0.22)' : 'rgba(148,163,184,0.22)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.ellipse(cx, cy, fieldR, fieldR * 0.74, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(cx, cy, fieldR * 0.56, fieldR * 0.42, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        for (const patch of p.patches) {
          const ang = patch.lon + nowSec * 0.02;
          const rr = fieldR * (0.3 + 0.65 * Math.abs(Math.sin(patch.lat * 2)));
          const rx = cx + Math.cos(ang) * rr;
          const ry = cy + Math.sin(ang) * rr * 0.74;
          ctx.fillStyle = p.body.kind === 'ICE_BELT' ? 'rgba(125,211,252,0.28)' : 'rgba(148,163,184,0.28)';
          ctx.beginPath();
          ctx.arc(rx, ry, 2 + patch.rad * 18, 0, Math.PI * 2);
          ctx.fill();
        }

        for (let i = 0; i < p.sites.length; i++) {
          const site = p.sites[i];
          const ang = site.lonDeg * DEG2RAD;
          const rr = fieldR * (0.48 + (i % 3) * 0.19);
          const sx = cx + Math.cos(ang) * rr;
          const sy = cy + Math.sin(ang) * rr * 0.74;
          projectedSites.push({ id: site.id, sx, sy, front: true });
        }
      } else {
        // Gravity-assist outer slingshot halo when in DSS aiming mode
        if (p.aimMode === 'DSS' && !p.isStar) {
          ctx.save();
          ctx.strokeStyle = 'rgba(56,189,248,0.26)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 5]);
          ctx.beginPath();
          ctx.arc(cx, cy, R * 1.38, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        // Atmospheric rim glow
        if (p.body.kind === 'TERRESTRIAL' || p.isGiant || p.isStar) {
          const glow = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.24);
          glow.addColorStop(0, withAlpha(p.body.color, 0.28));
          glow.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(cx, cy, R * 1.24, 0, Math.PI * 2);
          ctx.fill();
        }

        // Clip to planet sphere
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        ctx.clip();

        // Base shaded sphere gradient
        const baseGrad = ctx.createRadialGradient(cx - R * 0.36, cy - R * 0.32, R * 0.08, cx, cy, R * 1.15);
        baseGrad.addColorStop(0, p.body.color);
        baseGrad.addColorStop(0.68, withAlpha(p.body.color, 0.68));
        baseGrad.addColorStop(1, '#05080f');
        ctx.fillStyle = baseGrad;
        ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

        if (p.isGiant) {
          for (let b = -5; b <= 5; b++) {
            const by = cy + (b / 6) * R;
            const bh = R * 0.12;
            ctx.fillStyle = b % 2 === 0 ? 'rgba(255,255,255,0.09)' : 'rgba(6,10,18,0.16)';
            ctx.fillRect(cx - R, by - bh / 2, R * 2, bh);
          }
        }

        for (const patch of p.patches) {
          const pt = projectSphere(
            patch.lat,
            patch.lon,
            rotRef.current.lon,
            rotRef.current.lat,
            cx,
            cy,
            R
          );
          if (pt.z <= 0) continue;
          const rPx = patch.rad * R * (0.45 + 0.55 * pt.z);
          ctx.fillStyle = patch.shade;
          ctx.beginPath();
          ctx.ellipse(pt.sx, pt.sy, rPx * Math.max(0.35, pt.z), rPx * 0.85, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        if (p.body.kind === 'ICE_MOON') {
          ctx.strokeStyle = 'rgba(56,189,248,0.22)';
          ctx.lineWidth = 1;
          for (let k = 0; k < 6; k++) {
            const a = projectSphere((-40 + k * 14) * DEG2RAD, (-90 + k * 55) * DEG2RAD, rotRef.current.lon, rotRef.current.lat, cx, cy, R);
            const b = projectSphere((35 - k * 11) * DEG2RAD, (20 + k * 50) * DEG2RAD, rotRef.current.lon, rotRef.current.lat, cx, cy, R);
            if (a.z > 0 && b.z > 0) {
              ctx.beginPath();
              ctx.moveTo(a.sx, a.sy);
              ctx.lineTo(b.sx, b.sy);
              ctx.stroke();
            }
          }
        }

        // Day/night terminator shadow
        if (!p.isStar) {
          const term = ctx.createLinearGradient(cx - R * 0.25, cy, cx + R * 1.02, cy + R * 0.25);
          term.addColorStop(0, 'rgba(0,0,0,0)');
          term.addColorStop(0.55, 'rgba(4,6,10,0.22)');
          term.addColorStop(1, 'rgba(4,6,10,0.72)');
          ctx.fillStyle = term;
          ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
        }

        // DSS Heatmap / Coverage Pixel Overlay (with Voronoi borders & contour isolines)
        if (!p.isStar && (impacts.length > 0 || passivePct > 0)) {
          rebuildHeatmapBuffer(rotRef.current.lon, rotRef.current.lat, p);
          if (heatmapCanvasRef.current) {
            ctx.drawImage(heatmapCanvasRef.current, cx - R, cy - R, R * 2, R * 2);
          }
        }

        // Migrating Giant Jet Streams indicators (when scanned)
        if (p.isGiant && (impacts.length > 0 || passivePct > 0)) {
          const streams = getGiantJetStreams(p.body, p.systemDay);
          for (const js of streams) {
            const pt = projectSphere(
              js.latDeg * DEG2RAD,
              js.lonDeg * DEG2RAD,
              rotRef.current.lon,
              rotRef.current.lat,
              cx,
              cy,
              R
            );
            if (pt.z <= 0.1) continue;
            const jr = Math.sin(js.radiusDeg * DEG2RAD) * R * 0.72;
            ctx.save();
            ctx.strokeStyle = 'rgba(56,189,248,0.65)';
            ctx.lineWidth = 1.1;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.ellipse(pt.sx, pt.sy, jr, jr * 0.48, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }

        // Graticule lines
        ctx.strokeStyle = 'rgba(148,163,184,0.14)';
        ctx.lineWidth = 0.75;
        for (const latDeg of [-60, -30, 0, 30, 60]) {
          ctx.beginPath();
          let started = false;
          for (let lonDeg = -180; lonDeg <= 180; lonDeg += 10) {
            const pt = projectSphere(latDeg * DEG2RAD, lonDeg * DEG2RAD, rotRef.current.lon, rotRef.current.lat, cx, cy, R);
            if (pt.z > 0) {
              if (!started) {
                ctx.moveTo(pt.sx, pt.sy);
                started = true;
              } else {
                ctx.lineTo(pt.sx, pt.sy);
              }
            } else {
              started = false;
            }
          }
          ctx.stroke();
        }
        for (let lonDeg = -180; lonDeg < 180; lonDeg += 30) {
          ctx.beginPath();
          let started = false;
          for (let latDeg = -85; latDeg <= 85; latDeg += 8) {
            const pt = projectSphere(latDeg * DEG2RAD, lonDeg * DEG2RAD, rotRef.current.lon, rotRef.current.lat, cx, cy, R);
            if (pt.z > 0) {
              if (!started) {
                ctx.moveTo(pt.sx, pt.sy);
                started = true;
              } else {
                ctx.lineTo(pt.sx, pt.sy);
              }
            } else {
              started = false;
            }
          }
          ctx.stroke();
        }

        // Passive radar sweep wave
        const radarAge = (Date.now() - p.radarAnimAt) / 1000;
        if (radarAge >= 0 && radarAge < 1.4) {
          const sweepX = cx - R + (radarAge / 1.4) * (R * 2);
          const sweepGrad = ctx.createLinearGradient(sweepX - 28, cy, sweepX + 4, cy);
          sweepGrad.addColorStop(0, 'rgba(56,189,248,0)');
          sweepGrad.addColorStop(0.85, 'rgba(56,189,248,0.45)');
          sweepGrad.addColorStop(1, 'rgba(186,230,253,0.9)');
          ctx.fillStyle = sweepGrad;
          ctx.fillRect(sweepX - 28, cy - R, 32, R * 2);
        }

        ctx.restore();

        // Crisp limb outline
        ctx.strokeStyle = 'rgba(148,163,184,0.38)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        ctx.stroke();

        // Project all geological province centers
        for (const site of p.sites) {
          const pt = projectSphere(
            site.latDeg * DEG2RAD,
            site.lonDeg * DEG2RAD,
            rotRef.current.lon,
            rotRef.current.lat,
            cx,
            cy,
            R
          );
          projectedSites.push({ id: site.id, sx: pt.sx, sy: pt.sy, front: pt.z > 0.04 });
        }
      }

      projectedRef.current = projectedSites;

      // Orbit rings & ship position marker
      const highOrbitR = p.isBelt ? Math.min(cw, ch) * 0.45 : R * 1.33;
      const lowOrbitR = p.isBelt ? Math.min(cw, ch) * 0.34 : R * 1.13;

      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = p.orbitRegime === 'HIGH_ORBIT' ? 'rgba(56,189,248,0.55)' : 'rgba(43,59,86,0.45)';
      ctx.lineWidth = p.orbitRegime === 'HIGH_ORBIT' ? 1.3 : 0.8;
      ctx.beginPath();
      ctx.ellipse(cx, cy, highOrbitR, highOrbitR * 0.92, -0.15, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = p.orbitRegime === 'LOW_ORBIT' ? 'rgba(52,211,153,0.7)' : 'rgba(43,59,86,0.35)';
      ctx.lineWidth = p.orbitRegime === 'LOW_ORBIT' ? 1.4 : 0.8;
      ctx.beginPath();
      ctx.ellipse(cx, cy, lowOrbitR, lowOrbitR * 0.92, -0.15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const orbSpeed = p.orbitRegime === 'LOW_ORBIT' ? 0.55 : 0.28;
      const orbAng = nowSec * orbSpeed;
      const activeR = p.orbitRegime === 'LOW_ORBIT' ? lowOrbitR : highOrbitR;
      let shipX = cx + Math.cos(orbAng) * activeR;
      let shipY = cy + Math.sin(orbAng) * activeR * 0.92;

      if (p.orbitRegime === 'SURFACE' && p.landedSiteId) {
        const landedProj = projectedSites.find((ps) => ps.id === p.landedSiteId);
        if (landedProj && landedProj.front) {
          shipX = landedProj.sx;
          shipY = landedProj.sy - 13;
        }
      }

      // Active drone shuttle beams to deployed pads
      for (const proj of projectedSites) {
        if (!proj.front) continue;
        const st = p.siteStates[proj.id];
        const totalDrones = (st?.deployedDrills ?? 0) + (st?.deployedSkimmers ?? 0);
        if (totalDrones > 0) {
          ctx.save();
          ctx.strokeStyle = 'rgba(56,189,248,0.45)';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(shipX, shipY);
          ctx.lineTo(proj.sx, proj.sy);
          ctx.stroke();
          ctx.setLineDash([]);

          const tPing = (nowSec * 0.9 + proj.sx * 0.01) % 1;
          const pingPos = tPing < 0.5 ? tPing * 2 : (1 - tPing) * 2;
          const bx = shipX + (proj.sx - shipX) * pingPos;
          const by = shipY + (proj.sy - shipY) * pingPos;
          ctx.fillStyle = '#7dd3fc';
          ctx.beginPath();
          ctx.arc(bx, by, 2.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Active DSS Probe Flights & Expanding Scan Grid Waves
      const nowMs = Date.now();
      for (const fl of p.probeFlights) {
        const age = (nowMs - fl.startedAt) / 1000;
        if (age < 0 || age > 1.75) continue;

        const targetPt = p.isBelt
          ? {
              sx: cx + Math.cos(fl.targetLon * DEG2RAD) * (R * 0.8),
              sy: cy + Math.sin(fl.targetLon * DEG2RAD) * (R * 0.58),
              z: 1,
            }
          : projectSphere(
              fl.targetLat * DEG2RAD,
              fl.targetLon * DEG2RAD,
              rotRef.current.lon,
              rotRef.current.lat,
              cx,
              cy,
              R
            );

        const flightDur = 0.65;
        const frac = Math.min(1, age / flightDur);

        // Curved ballistic / gravity-assist arc
        const midX = (shipX + targetPt.sx) / 2 + (fl.gravBend ? (targetPt.sx - cx) * 0.55 : (cx - shipX) * 0.25);
        const midY = (shipY + targetPt.sy) / 2 + (fl.gravBend ? (targetPt.sy - cy) * 0.55 : (cy - shipY) * 0.25);

        const qx = (1 - frac) * (1 - frac) * shipX + 2 * (1 - frac) * frac * midX + frac * frac * targetPt.sx;
        const qy = (1 - frac) * (1 - frac) * shipY + 2 * (1 - frac) * frac * midY + frac * frac * targetPt.sy;

        ctx.save();
        ctx.strokeStyle = fl.gravBend ? 'rgba(56,189,248,0.85)' : 'rgba(245,158,11,0.85)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(shipX, shipY);
        ctx.quadraticCurveTo(midX, midY, qx, qy);
        ctx.stroke();

        if (frac < 1) {
          ctx.fillStyle = '#e0f2fe';
          ctx.beginPath();
          ctx.arc(qx, qy, 3.2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Expanding cyan DSS scan wave on impact
          const waveProg = clamp((age - flightDur) / 0.95, 0, 1);
          const maxRingR = Math.max(24, Math.sin(fl.radiusDeg * DEG2RAD) * R);
          const ringR = 6 + waveProg * maxRingR;
          const alpha = Math.max(0, 1 - waveProg);
          ctx.strokeStyle = `rgba(34,211,238,${alpha})`;
          ctx.lineWidth = 2;
          if (!targetPt.z || targetPt.z <= 0) ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(targetPt.sx, targetPt.sy, ringR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = `rgba(186,230,253,${alpha * 0.65})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(targetPt.sx, targetPt.sy, ringR * 0.6, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Draw all province markers & active landing pads
      for (const proj of projectedSites) {
        const site = p.sites.find((s) => s.id === proj.id);
        if (!site) continue;
        const st = p.siteStates[site.id];
        const probed = Boolean(st?.probed);
        const isSel = site.id === p.selectedSiteId;
        const isLanded = p.orbitRegime === 'SURFACE' && p.landedSiteId === site.id;
        const drones = (st?.deployedDrills ?? 0) + (st?.deployedSkimmers ?? 0);

        if (!proj.front) {
          ctx.fillStyle = st?.activePad ? 'rgba(52,211,153,0.4)' : 'rgba(100,116,139,0.22)';
          ctx.beginPath();
          ctx.arc(proj.sx, proj.sy, 2.5, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }

        const pinCol = probed ? FOCUS_COLORS[site.focus] : '#94a3b8';

        ctx.strokeStyle = isLanded ? '#34d399' : isSel ? '#ffffff' : pinCol;
        ctx.lineWidth = isSel || isLanded ? 1.8 : 1.1;
        ctx.beginPath();
        ctx.arc(proj.sx, proj.sy, isSel ? 9 : 6.2, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = probed ? pinCol : '#0b1018';
        ctx.beginPath();
        ctx.arc(proj.sx, proj.sy, 3, 0, Math.PI * 2);
        ctx.fill();

        // Active landing pad badge if scouted
        if (st?.activePad) {
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 1;
          ctx.strokeRect(proj.sx - 11, proj.sy - 11, 22, 22);
        }

        ctx.font = isSel ? '11px "JetBrains Mono", monospace' : '10px "JetBrains Mono", monospace';
        const tag = probed
          ? `${site.focus}${drones > 0 ? ` [${drones}]` : ''}`
          : st?.radarRevealed
            ? `? ${site.focus}`
            : '?';
        ctx.fillStyle = 'rgba(4,6,10,0.78)';
        ctx.fillRect(proj.sx + 9, proj.sy - 8, ctx.measureText(tag).width + 6, 14);
        ctx.fillStyle = isSel ? '#ffffff' : probed ? pinCol : '#94a3b8';
        ctx.fillText(tag, proj.sx + 12, proj.sy + 2.5);
      }

      // Draw Ship Marker (EXODUS-1)
      if (!(p.orbitRegime === 'SURFACE' && p.landedSiteId && !projectedSites.find((s) => s.id === p.landedSiteId)?.front)) {
        ctx.save();
        ctx.translate(shipX, shipY);
        ctx.fillStyle = p.orbitRegime === 'SURFACE' ? '#34d399' : '#38bdf8';
        ctx.strokeStyle = '#04060a';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(5.5, 5);
        ctx.lineTo(-5.5, 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // DSS Aiming Reticle & Hover Province Coarse Probability HUD
      let hoverInfo: HoverTarget | null = null;
      if (pointerRef.current.inside && !p.isStar) {
        hoverInfo = resolveScreenToSphere(
          pointerRef.current.x,
          pointerRef.current.y,
          cx,
          cy,
          R,
          rotRef.current.lon,
          rotRef.current.lat,
          p.isBelt,
          p.sites
        );
      }

      if (hoverInfo && p.aimMode === 'DSS' && !p.isStar) {
        const footprintR = p.isBelt
          ? 28
          : Math.max(18, Math.sin(p.orbitalProfile.probeRadiusDeg * DEG2RAD) * R);

        const targetScreen = p.isBelt
          ? { sx: hoverInfo.sx, sy: hoverInfo.sy, z: 1 }
          : projectSphere(
              hoverInfo.latDeg * DEG2RAD,
              hoverInfo.lonDeg * DEG2RAD,
              rotRef.current.lon,
              rotRef.current.lat,
              cx,
              cy,
              R
            );

        ctx.save();
        // Aiming ballistic preview arc
        const midX = (shipX + targetScreen.sx) / 2 + (hoverInfo.gravBend ? (targetScreen.sx - cx) * 0.55 : (cx - shipX) * 0.25);
        const midY = (shipY + targetScreen.sy) / 2 + (hoverInfo.gravBend ? (targetScreen.sy - cy) * 0.55 : (cy - shipY) * 0.25);
        ctx.strokeStyle = p.canFireDss
          ? hoverInfo.gravBend
            ? 'rgba(56,189,248,0.55)'
            : 'rgba(245,158,11,0.55)'
          : 'rgba(248,113,113,0.45)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(shipX, shipY);
        ctx.quadraticCurveTo(midX, midY, targetScreen.sx, targetScreen.sy);
        ctx.stroke();

        // Footprint preview circle
        const retColor = !p.canFireDss ? '#f87171' : hoverInfo.gravBend ? '#38bdf8' : '#34d399';
        ctx.strokeStyle = retColor;
        ctx.lineWidth = 1.4;
        if (!hoverInfo.gravBend) ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(targetScreen.sx, targetScreen.sy, footprintR * (hoverInfo.gravBend ? 0.72 : 1), 0, Math.PI * 2);
        ctx.stroke();

        // Crosshair ticks at cursor
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(hoverInfo.sx - 8, hoverInfo.sy);
        ctx.lineTo(hoverInfo.sx + 8, hoverInfo.sy);
        ctx.moveTo(hoverInfo.sx, hoverInfo.sy - 8);
        ctx.lineTo(hoverInfo.sx, hoverInfo.sy + 8);
        ctx.stroke();
        ctx.restore();
      }

      // Top-left compact HUD
      ctx.fillStyle = 'rgba(148,163,184,0.85)';
      ctx.font = '10.5px "JetBrains Mono", monospace';
      const altLabel =
        p.orbitRegime === 'SURFACE'
          ? 'РЕЖИМ: ПОСАДКА НА ПОВЕРХНОСТИ'
          : p.orbitalProfile.isLowOrbit
            ? `РЕЖИМ: НИЗКАЯ ОРБИТА · РАДИУС ЗОНДА ${p.orbitalProfile.probeRadiusDeg}°`
            : `РЕЖИМ: ВЫСОКАЯ ОРБИТА · РАДИУС ЗОНДА ${p.orbitalProfile.probeRadiusDeg}°`;
      ctx.fillText(altLabel, 12, 19);

      if (p.orbitalProfile.isPolarOrbit) {
        ctx.fillStyle = '#34d399';
        ctx.fillText(`ПОЛЯРНАЯ ОРБИТА (${p.orbitalProfile.incDeg.toFixed(0)}°): БОНУС ОХВАТА И ТОЧНОСТИ`, 12, 34);
      }

      // Hover readout box (bottom-right)
      if (hoverInfo && !p.isStar) {
        const ns = hoverInfo.nearestSite;
        const nsState = ns ? p.siteStates[ns.id] : undefined;
        const latStr = `${Math.abs(hoverInfo.latDeg).toFixed(0)}°${hoverInfo.latDeg >= 0 ? 'N' : 'S'}`;
        const lonStr = `${Math.abs(hoverInfo.lonDeg).toFixed(0)}°${hoverInfo.lonDeg >= 0 ? 'E' : 'W'}`;
        const line1 = `${latStr} ${lonStr} · ${hoverInfo.gravBend ? 'ГРАВИ-ИЗГИБ (обр. полушарие)' : 'ПРЯМАЯ НАВОДКА'}`;
        let line2 = ns ? `Провинция: ${ns.name}` : '';
        let line3 = 'Не просканировано DSS';
        if (ns && nsState?.probed) {
          const est = getProvinceEstimates(ns, p.orbitalProfile, nsState.scanProgressPct);
          if (p.isGiant) {
            line3 = `ION: ${est.ion.label} (${est.ion.minPct}–${est.ion.maxPct}%) · Турб: ${est.turbulence.minPct}–${est.turbulence.maxPct}%`;
          } else {
            line3 = `Лёд ${est.ice.minPct}–${est.ice.maxPct}% · Руда ${est.ore.minPct}–${est.ore.maxPct}% · Редк ${est.rare.minPct}–${est.rare.maxPct}%`;
          }
        }
        ctx.font = '10px "JetBrains Mono", monospace';
        const boxW = Math.max(
          ctx.measureText(line1).width,
          ctx.measureText(line2).width,
          ctx.measureText(line3).width
        ) + 16;
        const bx = cw - boxW - 10;
        const by = ch - 56;
        ctx.fillStyle = 'rgba(4,6,10,0.86)';
        ctx.strokeStyle = hoverInfo.gravBend ? 'rgba(56,189,248,0.6)' : 'rgba(28,39,58,0.9)';
        ctx.lineWidth = 1;
        ctx.fillRect(bx, by, boxW, 46);
        ctx.strokeRect(bx, by, boxW, 46);
        ctx.fillStyle = hoverInfo.gravBend ? '#7dd3fc' : '#cbd5e1';
        ctx.fillText(line1, bx + 8, by + 13);
        ctx.fillStyle = '#f1f5f9';
        ctx.fillText(line2, bx + 8, by + 26);
        ctx.fillStyle = nsState?.probed ? '#34d399' : '#64748b';
        ctx.fillText(line3, bx + 8, by + 39);
      }

      // Bottom-left interaction hint
      ctx.fillStyle = 'rgba(100,116,139,0.9)';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillText(
        p.aimMode === 'DSS'
          ? 'Перетаск. — вращать · Клик по шару/лимбу — залп DSS'
          : 'Перетаскивание — вращать · Клик — выбрать провинцию',
        12,
        ch - 10
      );

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    }

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      lon: rotRef.current.lon,
      lat: rotRef.current.lat,
      moved: false,
    };
    rotRef.current.targetLon = null;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (cv) {
      const rect = cv.getBoundingClientRect();
      pointerRef.current = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        inside: true,
      };
    }

    if (!dragRef.current || isBelt) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    if (Math.hypot(dx, dy) > 5) {
      dragRef.current.moved = true;
      rotRef.current.autoSpin = false;
    }
    rotRef.current.lon = dragRef.current.lon - dx * 0.008;
    rotRef.current.lat = Math.max(-1.1, Math.min(1.1, dragRef.current.lat + dy * 0.006));
  };

  const handlePointerLeave = () => {
    pointerRef.current.inside = false;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved) return;

    const cv = canvasRef.current;
    if (!cv) return;
    const rect = cv.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    // Check if user clicked near a visible province pin
    let bestPinId: string | null = null;
    let bestPinD = 22;
    for (const proj of projectedRef.current) {
      if (!proj.front) continue;
      const d = Math.hypot(clickX - proj.sx, clickY - proj.sy);
      if (d < bestPinD) {
        bestPinD = d;
        bestPinId = proj.id;
      }
    }

    if (aimMode === 'INSPECT' || isStar) {
      if (bestPinId) {
        onSelectSite(bestPinId);
        return;
      }
      const { cx, cy, R } = geomRef.current;
      const hit = resolveScreenToSphere(
        clickX,
        clickY,
        cx,
        cy,
        R,
        rotRef.current.lon,
        rotRef.current.lat,
        isBelt,
        sites
      );
      if (hit?.nearestSite) onSelectSite(hit.nearestSite.id);
      return;
    }

    // DSS Aiming mode: fire probe at exact sphere/limb coordinates!
    const { cx, cy, R } = geomRef.current;
    const hit = resolveScreenToSphere(
      clickX,
      clickY,
      cx,
      cy,
      R,
      rotRef.current.lon,
      rotRef.current.lat,
      isBelt,
      sites
    );
    if (hit) {
      if (hit.nearestSite) onSelectSite(hit.nearestSite.id);
      if (canFireDss) {
        onFireProbeAt(hit.latDeg, hit.lonDeg, hit.gravBend);
      }
    } else if (bestPinId) {
      onSelectSite(bestPinId);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      className={`w-full h-[380px] lg:h-[430px] block touch-none ${
        aimMode === 'DSS' && !isStar
          ? 'cursor-crosshair'
          : 'cursor-grab active:cursor-grabbing'
      }`}
    />
  );
};
