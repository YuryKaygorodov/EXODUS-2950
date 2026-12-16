import { bodyPositionAu, bodyPositionAuElliptic, orbitalAngularVelocity } from './orbits';
import { hashString, mulberry32 } from './prng';
import type {
  ActiveIntraTransfer,
  CelestialBody,
  OrbitRegime,
  OrbitalShipState,
  StarNode,
  StarSystemData,
} from '../types/game';

/**
 * True-scale 1:1 astrophysical coordinate & kinematics engine (Float64 kilometers & km/s).
 * World frame:
 *   X, Z = ecliptic plane (right-handed, matching RelativisticViewport camera basis where +Z is forward, +Y is North)
 *   Y    = ecliptic north (subtle realistic orbital inclination)
 */

export const AU_KM = 149_597_870.7;
export const R_EARTH_KM = 6_371.0;
export const R_SUN_KM = 695_700.0;
export const C_KMS = 299_792.458;
export const LY_KM = 9_460_730_472_580.8;
export const GM_EARTH_KM3_S2 = 398_600.4418;
export const GM_SUN_KM3_S2 = 1.3271244e11;

export interface RingSpec {
  innerR: number; // In multiples of body radius
  outerR: number;
  tiltX: number; // Ring plane normal (unit vector in world coords)
  tiltY: number;
  tiltZ: number;
  colorInner: string;
  colorOuter: string;
  opacity: number;
}

export interface TrueScaleBody {
  body: CelestialBody;
  /** Physical radius in km (Float64) */
  radiusKm: number;
  /** Heliocentric 3D position in km (Float64) */
  xKm: number;
  yKm: number;
  zKm: number;
  /** Heliocentric 3D velocity in km/s */
  vxKms: number;
  vyKms: number;
  vzKms: number;
  /** Distance from host star in km */
  distStarKm: number;
  /** Distance from ship in km */
  distShipKm: number;
  /** Geometric bond/visual albedo (0.04..0.85) */
  albedo: number;
  /** Axial rotation angle (rad) */
  spinRad: number;
  /** Optional planetary ring geometry */
  rings: RingSpec | null;
  /** Atmospheric scattering tint (null if airless) */
  atmoColor: [number, number, number] | null;
  atmoStrength: number;
}

export interface TrueScaleSnapshot {
  /** Ship heliocentric 3D position in km (Float64) */
  shipXKm: number;
  shipYKm: number;
  shipZKm: number;
  /** Ship heliocentric 3D velocity in km/s */
  shipVxKms: number;
  shipVyKms: number;
  shipVzKms: number;
  /** Instantaneous scalar speed in km/s */
  speedKms: number;
  /** Instantaneous beta = v / c */
  beta: number;
  /** All system bodies with Float64 positions & distances, sorted FAR -> NEAR */
  bodiesFarToNear: TrueScaleBody[];
  /** Lookup map by body id */
  byId: Map<string, TrueScaleBody>;
}

/** Returns physical radius of a CelestialBody in kilometers. */
export function getBodyRadiusKm(body: CelestialBody, star: StarNode): number {
  if (body.kind === 'STAR') {
    const rSolar = body.starRadiusSolar ?? star.radiusSolar;
    return Math.max(12, rSolar * R_SUN_KM);
  }
  if (body.kind === 'ASTEROID_BELT' || body.kind === 'ICE_BELT') {
    return 360;
  }
  if (body.kind === 'RING') {
    return 420;
  }
  if (body.kind === 'COMET') {
    return Math.max(12, Math.min(45, body.radiusEarth * R_EARTH_KM));
  }
  return Math.max(11, body.radiusEarth * R_EARTH_KM);
}

/** Returns realistic geometric albedo for photometric brightness calculation. */
export function getBodyAlbedo(body: CelestialBody): number {
  if (body.id === 'sol-venus') return 0.76;
  if (body.id === 'sol-earth') return 0.37;
  if (body.id === 'sol-moon') return 0.12;
  if (body.id === 'sol-mars') return 0.17;
  if (body.id === 'sol-mercury') return 0.14;
  if (body.id === 'sol-jupiter') return 0.54;
  if (body.id === 'sol-saturn') return 0.5;
  if (body.id === 'sol-uranus') return 0.51;
  if (body.id === 'sol-neptune') return 0.44;
  if (body.id === 'sol-io') return 0.63;
  if (body.id === 'sol-europa') return 0.67;
  if (body.id === 'sol-ganymede') return 0.43;
  if (body.id === 'sol-callisto') return 0.22;
  if (body.id === 'sol-enceladus') return 0.85;
  if (body.id === 'sol-titan') return 0.22;
  if (body.id === 'sol-triton') return 0.76;
  if (body.id === 'sol-pluto') return 0.52;
  if (body.id === 'sol-eris') return 0.86;
  if (body.id === 'sol-ceres') return 0.09;
  if (body.id === 'sol-vesta') return 0.42;
  if (body.id === 'sol-psyche') return 0.19;

  switch (body.kind) {
    case 'GAS_GIANT':
      return 0.52;
    case 'ICE_GIANT':
      return 0.45;
    case 'ICE_MOON':
      return 0.68;
    case 'DWARF_PLANET':
      return 0.34;
    case 'TERRESTRIAL':
      return 0.36;
    case 'ROCKY':
    case 'ROCKY_MOON':
      return 0.16;
    case 'RING':
      return body.ringComposition === 'ICE' ? 0.74 : 0.24;
    case 'COMET':
      return 0.06;
    case 'ICE_BELT':
      return 0.32;
    case 'ASTEROID_BELT':
      return 0.12;
    default:
      return 0.3;
  }
}

/** Atmospheric limb scattering color & optical thickness. */
export function getBodyAtmosphereVisual(
  body: CelestialBody
): { color: [number, number, number] | null; strength: number } {
  if (body.id === 'sol-earth') return { color: [96, 178, 255], strength: 0.92 };
  if (body.id === 'sol-venus') return { color: [248, 212, 134], strength: 0.95 };
  if (body.id === 'sol-mars') return { color: [232, 146, 102], strength: 0.35 };
  if (body.id === 'sol-jupiter') return { color: [230, 198, 152], strength: 0.48 };
  if (body.id === 'sol-saturn') return { color: [242, 224, 174], strength: 0.46 };
  if (body.id === 'sol-uranus') return { color: [130, 222, 238], strength: 0.68 };
  if (body.id === 'sol-neptune') return { color: [90, 165, 255], strength: 0.72 };
  if (body.id === 'sol-titan') return { color: [236, 178, 88], strength: 0.88 };

  if (body.kind === 'TERRESTRIAL') {
    return { color: [95, 195, 255], strength: 0.85 };
  }
  if (body.kind === 'GAS_GIANT') {
    return { color: [228, 192, 148], strength: 0.45 };
  }
  if (body.kind === 'ICE_GIANT') {
    return { color: [105, 185, 255], strength: 0.68 };
  }
  if (
    (body.kind === 'ROCKY' || body.kind === 'ICE_MOON' || body.kind === 'DWARF_PLANET') &&
    body.atmosphere.includes('бар') &&
    !body.atmosphere.includes('0.00')
  ) {
    return {
      color: body.tempK > 450 ? [240, 175, 105] : body.tempK < 130 ? [225, 172, 92] : [185, 160, 140],
      strength: body.tempK > 450 ? 0.75 : 0.42,
    };
  }
  return { color: null, strength: 0 };
}

/** Deterministic ring specification (Saturn A/B/C, Jupiter faint, Uranus/Neptune thin, procedural & debris rings). */
export function getBodyRings(body: CelestialBody): RingSpec | null {
  if (body.id === 'sol-saturn') {
    const obl = (26.7 * Math.PI) / 180;
    const az = 0.65;
    return {
      innerR: 1.24,
      outerR: 2.34,
      tiltX: Math.sin(obl) * Math.cos(az),
      tiltY: Math.cos(obl),
      tiltZ: Math.sin(obl) * Math.sin(az),
      colorInner: '#e0cfa8',
      colorOuter: '#a89674',
      opacity: 0.9,
    };
  }
  if (body.id === 'sol-uranus') {
    // Uranus extreme ~97.8° axial tilt!
    const obl = (78 * Math.PI) / 180;
    const az = 1.1;
    return {
      innerR: 1.56,
      outerR: 2.02,
      tiltX: Math.sin(obl) * Math.cos(az),
      tiltY: Math.cos(obl),
      tiltZ: Math.sin(obl) * Math.sin(az),
      colorInner: '#8ab8cf',
      colorOuter: '#4c6d82',
      opacity: 0.42,
    };
  }
  if (body.id === 'sol-neptune') {
    const obl = (28.3 * Math.PI) / 180;
    const az = 2.1;
    return {
      innerR: 1.65,
      outerR: 2.18,
      tiltX: Math.sin(obl) * Math.cos(az),
      tiltY: Math.cos(obl),
      tiltZ: Math.sin(obl) * Math.sin(az),
      colorInner: '#6b8eb8',
      colorOuter: '#3c5578',
      opacity: 0.3,
    };
  }
  if (body.id === 'sol-jupiter') {
    const obl = (3.1 * Math.PI) / 180;
    const az = 0.4;
    return {
      innerR: 1.4,
      outerR: 1.82,
      tiltX: Math.sin(obl) * Math.cos(az),
      tiltY: Math.cos(obl),
      tiltZ: Math.sin(obl) * Math.sin(az),
      colorInner: '#b59d7e',
      colorOuter: '#705d47',
      opacity: 0.18,
    };
  }
  if (body.ringInnerR && body.ringOuterR) {
    const h = hashString(body.id);
    const rnd = mulberry32(h ^ 0x91f3);
    const obl = ((14 + rnd() * 24) * Math.PI) / 180;
    const az = rnd() * Math.PI * 2;
    const isIce = body.ringComposition !== 'SILICATE' && body.ringComposition !== 'METALLIC';
    return {
      innerR: body.ringInnerR,
      outerR: body.ringOuterR,
      tiltX: Math.sin(obl) * Math.cos(az),
      tiltY: Math.cos(obl),
      tiltZ: Math.sin(obl) * Math.sin(az),
      colorInner: isIce ? '#b8dcf2' : body.ringComposition === 'METALLIC' ? '#d4b483' : '#b89a78',
      colorOuter: isIce ? '#6694b8' : '#735a42',
      opacity: isIce ? 0.78 : 0.68,
    };
  }
  if (body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT') {
    const h = hashString(body.id);
    if (h % 3 === 0) {
      const rnd = mulberry32(h ^ 0x91f3);
      const obl = ((14 + rnd() * 24) * Math.PI) / 180;
      const az = rnd() * Math.PI * 2;
      const isIce = body.kind === 'ICE_GIANT';
      return {
        innerR: 1.32 + rnd() * 0.14,
        outerR: 2.05 + rnd() * 0.42,
        tiltX: Math.sin(obl) * Math.cos(az),
        tiltY: Math.cos(obl),
        tiltZ: Math.sin(obl) * Math.sin(az),
        colorInner: isIce ? '#9cc8e8' : '#cfb893',
        colorOuter: isIce ? '#5d84a6' : '#8c7758',
        opacity: isIce ? 0.62 : 0.78,
      };
    }
  }
  return null;
}

/** Parking orbit radius around a body in km for the ship. */
export function getParkingOrbitKm(
  body: CelestialBody,
  radiusKm: number,
  regime: OrbitRegime
): number {
  if (body.kind === 'STAR') {
    const mult = regime === 'LOW_ORBIT' ? 2.4 : 4.2;
    const minAuKm = regime === 'LOW_ORBIT' ? 0.04 * AU_KM : 0.09 * AU_KM;
    return Math.max(radiusKm * mult, Math.min(minAuKm, radiusKm * 22));
  }
  if (body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT') {
    if (regime === 'LOW_ORBIT') return radiusKm * 2.75;
    return radiusKm * 4.9;
  }
  if (body.kind === 'RING') {
    if (regime === 'LOW_ORBIT') return radiusKm * 1.8;
    return radiusKm * 3.8;
  }
  if (body.kind === 'COMET') {
    if (regime === 'SURFACE') return radiusKm * 1.15;
    if (regime === 'LOW_ORBIT') return Math.max(45, radiusKm * 2.8);
    return Math.max(120, radiusKm * 6.5);
  }
  if (body.kind === 'ASTEROID_BELT' || body.kind === 'ICE_BELT') {
    if (regime === 'SURFACE') return radiusKm * 1.18;
    if (regime === 'LOW_ORBIT') return radiusKm * 2.6;
    return radiusKm * 5.8;
  }
  if (regime === 'SURFACE') return radiusKm * 1.05;
  if (regime === 'LOW_ORBIT') return Math.max(radiusKm + 40, radiusKm * 1.42);
  return Math.max(radiusKm + 120, radiusKm * 3.35);
}

/** Computes realistic 3D heliocentric position & velocity (km, km/s) of a body around a star of mass `centralMassSolar`. */
function computePrimaryHelioKinematics(
  body: CelestialBody,
  centralMassSolar: number,
  systemDay: number
): { xKm: number; yKm: number; zKm: number; vxKms: number; vyKms: number; vzKms: number } {
  if (body.orbitAu <= 0.0005) {
    return { xKm: 0, yKm: 0, zKm: 0, vxKms: 0, vyKms: 0, vzKms: 0 };
  }

  // Subtle deterministic orbital inclination (Earth = 0° reference ecliptic)
  let incRad = 0;
  let ascNode = 0;
  if (body.id !== 'sol-earth') {
    const h = hashString(body.id);
    const rnd = mulberry32(h ^ 0x3b71);
    const maxDeg =
      body.kind === 'COMET'
        ? 18.0
        : body.kind === 'DWARF_PLANET'
          ? 12.0
          : body.kind === 'ASTEROID_BELT' || body.kind === 'ICE_BELT'
            ? 4.5
            : 2.8;
    incRad = ((0.35 + rnd() * maxDeg) * Math.PI) / 180;
    ascNode = rnd() * Math.PI * 2;
  }

  // Use full Keplerian ellipse for comets & noticeably eccentric bodies
  if (body.eccentricity >= 0.08) {
    const el = bodyPositionAuElliptic(
      body.orbitAu,
      body.eccentricity,
      body.initialAngleRad,
      body.argPeriRad ?? 0,
      centralMassSolar,
      systemDay
    );
    const rKm = el.rAu * AU_KM;
    const xKm = el.x * AU_KM;
    const zKm = el.y * AU_KM;
    const yKm = rKm * Math.sin(incRad) * Math.sin(el.angle - ascNode);
    const vxKms = (el.vxAuDay * AU_KM) / 86400;
    const vzKms = (el.vyAuDay * AU_KM) / 86400;
    const vPlanar = Math.hypot(vxKms, vzKms);
    const vyKms = vPlanar * Math.sin(incRad) * Math.cos(el.angle - ascNode);
    return { xKm, yKm, zKm, vxKms, vyKms, vzKms };
  }

  const pos = bodyPositionAu(body.orbitAu, body.initialAngleRad, centralMassSolar, systemDay);
  const omegaRadPerDay = orbitalAngularVelocity(body.orbitAu, centralMassSolar);
  const omegaRadPerSec = omegaRadPerDay / 86400;

  const rKm = body.orbitAu * AU_KM;
  const xKm = pos.x * AU_KM;
  const zKm = pos.y * AU_KM;
  const yKm = rKm * Math.sin(incRad) * Math.sin(pos.angle - ascNode);

  const vMag = rKm * omegaRadPerSec;
  const vxKms = -vMag * Math.sin(pos.angle);
  const vzKms = vMag * Math.cos(pos.angle);
  const vyKms = vMag * Math.sin(incRad) * Math.cos(pos.angle - ascNode);

  return { xKm, yKm, zKm, vxKms, vyKms, vzKms };
}

/** Computes true-scale 1:1 3D snapshot of all bodies and the ship in Float64 km. */
export function computeTrueScaleSnapshot(
  star: StarNode,
  system: StarSystemData,
  systemDay: number,
  currentBodyId: string,
  orbitRegime: OrbitRegime,
  intraTransfer: ActiveIntraTransfer | null,
  orbital?: OrbitalShipState | null
): TrueScaleSnapshot {
  const rawMap = new Map<
    string,
    {
      body: CelestialBody;
      radiusKm: number;
      xKm: number;
      yKm: number;
      zKm: number;
      vxKms: number;
      vyKms: number;
      vzKms: number;
    }
  >();

  // Combined central mass for close P-type binaries or primary star mass
  const centralMassSolar =
    star.binaryType === 'CLOSE_P' && star.companionMassSolar
      ? star.massSolar + star.companionMassSolar
      : Math.max(0.005, star.massSolar);

  // Pass 1: Root bodies (no parentBodyId) — primary star, close binary pair, planets around A/barycenter, wide companion star B
  for (const b of system.bodies) {
    if (b.parentBodyId) continue;
    const radiusKm = getBodyRadiusKm(b, star);
    const massRef =
      b.kind === 'STAR' && b.starComponent === 'B' && star.binaryType === 'WIDE_S'
        ? star.massSolar + (b.starMassSolar ?? 0.5)
        : centralMassSolar;
    const kin = computePrimaryHelioKinematics(b, massRef, systemDay);
    rawMap.set(b.id, { body: b, radiusKm, ...kin });
  }

  // Multi-pass resolution for nested children (up to depth 4: Star B -> Planet of B -> Moon of Planet; Pluto -> Charon; Saturn -> Rings)
  const pending = system.bodies.filter((b) => Boolean(b.parentBodyId));
  for (let pass = 0; pass < 4 && pending.length > 0; pass++) {
    for (let i = pending.length - 1; i >= 0; i--) {
      const b = pending[i];
      const parent = rawMap.get(b.parentBodyId!);
      if (!parent && pass < 3) continue;
      pending.splice(i, 1);

      const radiusKm = getBodyRadiusKm(b, star);
      if (!parent) {
        const kin = computePrimaryHelioKinematics(b, centralMassSolar, systemDay);
        rawMap.set(b.id, { body: b, radiusKm, ...kin });
        continue;
      }

      // If parent is a secondary STAR (Wide S-type binary), child orbits parent in AU!
      if (parent.body.kind === 'STAR') {
        const compMass = Math.max(0.05, parent.body.starMassSolar ?? star.companionMassSolar ?? 0.5);
        const local = computePrimaryHelioKinematics(b, compMass, systemDay);
        rawMap.set(b.id, {
          body: b,
          radiusKm,
          xKm: parent.xKm + local.xKm,
          yKm: parent.yKm + local.yKm,
          zKm: parent.zKm + local.zKm,
          vxKms: parent.vxKms + local.vxKms,
          vyKms: parent.vyKms + local.vyKms,
          vzKms: parent.vzKms + local.vzKms,
        });
        continue;
      }

      // Otherwise child is a moon or planetary ring orbiting parent in km
      let moonOrbitKm: number;
      let periodDays: number;
      if (b.moonOrbitKm && b.moonOrbitKm > 0) {
        moonOrbitKm = b.moonOrbitKm;
      } else if (b.kind === 'RING') {
        const avgR = ((b.ringInnerR ?? 1.35) + (b.ringOuterR ?? 2.2)) * 0.5;
        moonOrbitKm = parent.radiusKm * avgR;
      } else if (b.id === 'sol-europa') {
        moonOrbitKm = 670_900;
      } else if (b.id === 'sol-enceladus') {
        moonOrbitKm = 238_040;
      } else {
        const h = hashString(b.id);
        const rnd = mulberry32(h ^ 0x771a);
        moonOrbitKm = parent.radiusKm * (7.2 + rnd() * 8.5);
      }

      if (b.moonPeriodDays && b.moonPeriodDays > 0) {
        periodDays = b.moonPeriodDays;
      } else {
        const gmParent = Math.max(0.002, parent.body.massEarth) * GM_EARTH_KM3_S2;
        periodDays = Math.max(
          0.25,
          (2 * Math.PI * Math.sqrt(Math.pow(moonOrbitKm, 3) / gmParent)) / 86400
        );
      }

      const dirSign = b.retrograde ? -1 : 1;
      const omegaDay = dirSign * ((Math.PI * 2) / periodDays);
      const omegaSec = omegaDay / 86400;
      const angle = b.initialAngleRad + omegaDay * systemDay;
      const inc = b.kind === 'RING' ? 0.01 : b.retrograde ? 0.24 : 0.04;

      const mx = moonOrbitKm * Math.cos(angle);
      const mz = moonOrbitKm * Math.sin(angle);
      const my = moonOrbitKm * Math.sin(inc) * Math.sin(angle);

      const vMoon = moonOrbitKm * Math.abs(omegaSec);
      rawMap.set(b.id, {
        body: b,
        radiusKm,
        xKm: parent.xKm + mx,
        yKm: parent.yKm + my,
        zKm: parent.zKm + mz,
        vxKms: parent.vxKms - dirSign * vMoon * Math.sin(angle),
        vyKms: parent.vyKms + dirSign * vMoon * Math.sin(inc) * Math.cos(angle),
        vzKms: parent.vzKms + dirSign * vMoon * Math.cos(angle),
      });
    }
  }

  // Compute ship 3D position & velocity in Float64 km & km/s
  let shipXKm = 0;
  let shipYKm = 0;
  let shipZKm = 0;
  let shipVxKms = 0;
  let shipVyKms = 0;
  let shipVzKms = 0;

  if (orbital && orbital.starId === star.id && orbitRegime !== 'SURFACE') {
    const parentEntry = rawMap.get(orbital.parentId);
    if (parentEntry) {
      shipXKm = parentEntry.xKm + orbital.r.x / 1000.0;
      shipYKm = parentEntry.yKm + orbital.r.y / 1000.0;
      shipZKm = parentEntry.zKm + orbital.r.z / 1000.0;
      shipVxKms = parentEntry.vxKms + orbital.v.x / 1000.0;
      shipVyKms = parentEntry.vyKms + orbital.v.y / 1000.0;
      shipVzKms = parentEntry.vzKms + orbital.v.z / 1000.0;
    }
  } else if (intraTransfer) {
    const tr = intraTransfer;
    const targetEntry = rawMap.get(tr.targetBodyId);
    const startX = tr.fromX * AU_KM;
    const startZ = tr.fromY * AU_KM;
    const startY = 0;

    // Arrival endpoint at target body's future position at arrival day
    let endX = startX;
    let endY = 0;
    let endZ = startZ;
    if (targetEntry) {
      const tb = targetEntry.body;
      const arrivalDay = tr.startDay + tr.durationDays;
      const endAu = bodyPositionAu(tb.orbitAu, tb.initialAngleRad, star.massSolar, arrivalDay);
      const parkKm = getParkingOrbitKm(tb, targetEntry.radiusKm, 'HIGH_ORBIT');
      const toStarAng = Math.atan2(-endAu.y, -endAu.x) + 0.85;
      endX = endAu.x * AU_KM + parkKm * Math.cos(toStarAng);
      endZ = endAu.y * AU_KM + parkKm * Math.sin(toStarAng);
      endY = targetEntry.yKm + parkKm * 0.22;
    }

    const durDays = Math.max(0.01, tr.durationDays);
    const p = Math.max(0, Math.min(1, tr.progressDays / durDays));
    // Smooth ease-in-out brachistochrone curve and its exact derivative dp/dt
    const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const dEaseDp = p < 0.5 ? 4 * p : 4 * (1 - p);
    const dpDtSec = 1 / (durDays * 86400);

    shipXKm = startX + (endX - startX) * ease;
    shipYKm = startY + (endY - startY) * ease;
    shipZKm = startZ + (endZ - startZ) * ease;

    shipVxKms = (endX - startX) * dEaseDp * dpDtSec;
    shipVyKms = (endY - startY) * dEaseDp * dpDtSec;
    shipVzKms = (endZ - startZ) * dEaseDp * dpDtSec;
  } else {
    const cur = rawMap.get(currentBodyId) || Array.from(rawMap.values())[0];
    if (cur) {
      const rPark = getParkingOrbitKm(cur.body, cur.radiusKm, orbitRegime);
      // Position ship on a sunlit ~54° phase vantage from the host star at t=0,
      // orbiting smoothly using true Keplerian speed around the host body.
      const toStarAngle =
        cur.body.kind === 'STAR' ? 0.5 : Math.atan2(-cur.zKm, -cur.xKm);

      const gmBody =
        cur.body.kind === 'STAR'
          ? star.massSolar * GM_SUN_KM3_S2
          : Math.max(0.0005, cur.body.massEarth) * GM_EARTH_KM3_S2;
      const vOrbKms = Math.sqrt(gmBody / Math.max(100, rPark));
      const orbPeriodDays = (2 * Math.PI * rPark) / Math.max(0.05, vOrbKms) / 86400;
      // Keep gentle visible orbit progression without jarring high-warp flicker
      const phaseAngle = toStarAngle + 0.94 + ((2 * Math.PI) / Math.max(0.4, orbPeriodDays)) * systemDay;

      // Elevated orbital inclination so ringed giants (Saturn) show glorious 3D ring perspective
      const elev = cur.body.id === 'sol-saturn' ? 0.36 : cur.body.kind === 'GAS_GIANT' ? 0.24 : 0.16;
      const cosE = Math.cos(elev);
      const sinE = Math.sin(elev);

      const ox = rPark * cosE * Math.cos(phaseAngle);
      const oz = rPark * cosE * Math.sin(phaseAngle);
      const oy = rPark * sinE * Math.sin(phaseAngle * 0.7 + 0.8);

      shipXKm = cur.xKm + ox;
      shipYKm = cur.yKm + oy;
      shipZKm = cur.zKm + oz;

      shipVxKms = cur.vxKms - vOrbKms * Math.sin(phaseAngle);
      shipVyKms = cur.vyKms + vOrbKms * sinE * 0.4 * Math.cos(phaseAngle * 0.7 + 0.8);
      shipVzKms = cur.vzKms + vOrbKms * Math.cos(phaseAngle);
    }
  }

  const speedKms = Math.hypot(shipVxKms, shipVyKms, shipVzKms);
  const beta = Math.min(0.9999, speedKms / C_KMS);

  const bodies: TrueScaleBody[] = [];
  const byId = new Map<string, TrueScaleBody>();

  for (const item of rawMap.values()) {
    const distStarKm = Math.hypot(item.xKm, item.yKm, item.zKm);
    const distShipKm = Math.hypot(
      item.xKm - shipXKm,
      item.yKm - shipYKm,
      item.zKm - shipZKm
    );
    const atmo = getBodyAtmosphereVisual(item.body);
    // Gentle axial rotation rate (fast for gas giants ~10h, 24h for terrestrials)
    const rotDays =
      item.body.kind === 'GAS_GIANT' || item.body.kind === 'ICE_GIANT'
        ? 0.42
        : item.body.kind === 'STAR'
          ? 25
          : 1.0;
    const spinRad = ((systemDay / rotDays) * Math.PI * 2 + hashString(item.body.id) * 0.01) % (Math.PI * 2);

    const entry: TrueScaleBody = {
      body: item.body,
      radiusKm: item.radiusKm,
      xKm: item.xKm,
      yKm: item.yKm,
      zKm: item.zKm,
      vxKms: item.vxKms,
      vyKms: item.vyKms,
      vzKms: item.vzKms,
      distStarKm,
      distShipKm,
      albedo: getBodyAlbedo(item.body),
      spinRad,
      rings: getBodyRings(item.body),
      atmoColor: atmo.color,
      atmoStrength: atmo.strength,
    };
    bodies.push(entry);
    byId.set(item.body.id, entry);
  }

  // Sort strictly FAR -> NEAR by Float64 distance from ship (no Z-buffer needed!)
  bodies.sort((a, b) => b.distShipKm - a.distShipKm);

  return {
    shipXKm,
    shipYKm,
    shipZKm,
    shipVxKms,
    shipVyKms,
    shipVzKms,
    speedKms,
    beta,
    bodiesFarToNear: bodies,
    byId,
  };
}

/** Human-readable astrophysical distance formatting (km / mln km / AU). */
export function formatDistanceKm(distKm: number): string {
  if (!Number.isFinite(distKm)) return '—';
  if (distKm < 1000) return `${Math.round(distKm)} км`;
  if (distKm < 1_000_000) return `${Math.round(distKm).toLocaleString('ru-RU')} км`;
  const au = distKm / AU_KM;
  if (au < 0.05) return `${(distKm / 1_000_000).toFixed(2)} млн км`;
  return `${au.toFixed(3)} а.е.`;
}

/** Human-readable angular diameter formatting (° / ′ / ″). */
export function formatAngularDiameter(diamRad: number): string {
  const deg = (diamRad * 180) / Math.PI;
  if (deg >= 1) return `${deg.toFixed(1)}°`;
  const arcmin = deg * 60;
  if (arcmin >= 1) return `${arcmin.toFixed(1)}′`;
  const arcsec = arcmin * 60;
  if (arcsec >= 0.1) return `${arcsec.toFixed(1)}″`;
  return `${arcsec.toFixed(2)}″`;
}
