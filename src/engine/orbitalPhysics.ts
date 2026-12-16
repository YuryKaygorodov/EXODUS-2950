import { bodyPositionAu, bodyPositionAuElliptic, orbitalAngularVelocity } from './orbits';
import { hashString, mulberry32 } from './prng';
import {
  AU_KM,
  R_EARTH_KM,
  R_SUN_KM,
  getBodyRadiusKm,
  getParkingOrbitKm,
} from './trueScale';
import type { DriveSpecs } from './relativity';
import type { ShipMassBreakdown } from '../state/gameState';
import type {
  AutopilotProgram,
  CelestialBody,
  EngineMode,
  GameState,
  OrbitRegime,
  OrbitalShipState,
  SasMode,
  ShipModules,
  StarNode,
  StarSystemData,
  Vec3,
} from '../types/game';

/**
 * Full 3D Patched-Conics Orbital Physics Engine (Float64, SI units: m, s, m/s, kg).
 * World frame matches trueScale.ts & UnifiedSpaceViewport.tsx:
 *   (x, z) = ecliptic plane
 *   +y     = ecliptic north
 * Standard prograde orbits in (x, z) have angular momentum h = r x v along -y.
 */

export const G_SI = 6.67430e-11;
export const MU_SUN_SI = 1.3271244e20; // m^3 / s^2
export const MU_EARTH_SI = 3.986004418e14; // m^3 / s^2
export const AU_M = AU_KM * 1000.0;
export const R_EARTH_M = R_EARTH_KM * 1000.0;
export const R_SUN_M = R_SUN_KM * 1000.0;
export const DAY_SEC = 86400.0;
export const G0_SI = 9.80665;

/** Reference normal for prograde ecliptic orbits (since x=r cos θ, z=r sin θ => r×v = (0, -rv, 0)). */
export const PROGRADE_ECL_NORMAL: Vec3 = { x: 0, y: -1, z: 0 };

// --- Pure Float64 Vec3 Math ---

export function v3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function vAdd(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vScale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vDot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vNormSq(a: Vec3): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function vNorm(a: Vec3): number {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

export function vNormalize(a: Vec3, fallback: Vec3 = { x: 0, y: 0, z: 1 }): Vec3 {
  const n = vNorm(a);
  if (n < 1e-18 || !Number.isFinite(n)) return { ...fallback };
  return { x: a.x / n, y: a.y / n, z: a.z / n };
}

export function vRotateAroundAxis(v: Vec3, axisUnit: Vec3, angleRad: number): Vec3 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const kdotv = vDot(axisUnit, v);
  const kcrossv = vCross(axisUnit, v);
  return {
    x: v.x * c + kcrossv.x * s + axisUnit.x * kdotv * (1 - c),
    y: v.y * c + kcrossv.y * s + axisUnit.y * kdotv * (1 - c),
    z: v.z * c + kcrossv.z * s + axisUnit.z * kdotv * (1 - c),
  };
}

function clampNum(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function wrapTwoPi(a: number): number {
  let x = a % (Math.PI * 2);
  if (x < 0) x += Math.PI * 2;
  return x;
}

// --- Gravitational Hierarchy & SOI Map ---

export interface BodyGravityInfo {
  id: string;
  name: string;
  parentId: string | null; // null only for the host Star
  childIds: string[];
  orbitM: number; // Semi-major axis around parentId (m)
  radiusM: number;
  mu: number; // GM (m^3 / s^2)
  rSoi: number; // Sphere of Influence radius (m); Infinity for star
  body: CelestialBody;
}

export function buildSystemGravityMap(
  star: StarNode,
  system: StarSystemData
): Map<string, BodyGravityInfo> {
  const map = new Map<string, BodyGravityInfo>();
  const rootBody =
    system.bodies.find((b) => b.kind === 'STAR' && !b.parentBodyId && b.starComponent !== 'B') ||
    system.bodies.find((b) => !b.parentBodyId) ||
    system.bodies[0];

  const isRootStar = rootBody.kind === 'STAR';
  const muRoot = isRootStar
    ? Math.max(0.005, rootBody.starMassSolar ?? star.massSolar) * MU_SUN_SI
    : Math.max(0.01, rootBody.massEarth) * MU_EARTH_SI;
  const rootRadiusM = getBodyRadiusKm(rootBody, star) * 1000.0;

  map.set(rootBody.id, {
    id: rootBody.id,
    name: rootBody.name,
    parentId: null,
    childIds: [],
    orbitM: 0,
    radiusM: rootRadiusM,
    mu: muRoot,
    rSoi: Infinity,
    body: rootBody,
  });

  // Pass 1: primary bodies with no parentBodyId (planets, belts, comets, binary star B)
  for (const b of system.bodies) {
    if (b.id === rootBody.id || b.parentBodyId) continue;
    const radiusM = getBodyRadiusKm(b, star) * 1000.0;
    const mu =
      b.kind === 'STAR'
        ? Math.max(0.02, b.starMassSolar ?? star.companionMassSolar ?? 0.5) * MU_SUN_SI
        : Math.max(0.0002, b.massEarth) * MU_EARTH_SI;
    const orbitM = Math.max(rootRadiusM * 2, b.orbitAu * AU_M);
    const rawSoi = orbitM * Math.pow(mu / muRoot, 0.4);
    const rSoi = Math.max(radiusM * 12, rawSoi);

    map.set(b.id, {
      id: b.id,
      name: b.name,
      parentId: rootBody.id,
      childIds: [],
      orbitM,
      radiusM,
      mu,
      rSoi,
      body: b,
    });
    map.get(rootBody.id)!.childIds.push(b.id);
  }

  // Multi-pass resolution for nested children (Star B -> Planets of B -> Moons; Pluto -> Charon; Saturn -> Rings)
  const pending = system.bodies.filter((b) => Boolean(b.parentBodyId));
  for (let pass = 0; pass < 4 && pending.length > 0; pass++) {
    for (let i = pending.length - 1; i >= 0; i--) {
      const b = pending[i];
      const parent = map.get(b.parentBodyId!);
      if (!parent && pass < 3) continue;
      pending.splice(i, 1);

      const radiusM = getBodyRadiusKm(b, star) * 1000.0;
      const mu =
        b.kind === 'STAR'
          ? Math.max(0.02, b.starMassSolar ?? 0.5) * MU_SUN_SI
          : Math.max(0.00001, b.massEarth) * MU_EARTH_SI;

      if (!parent) {
        const orbitM = Math.max(rootRadiusM * 2, b.orbitAu * AU_M);
        const rawSoi = orbitM * Math.pow(mu / muRoot, 0.4);
        map.set(b.id, {
          id: b.id,
          name: b.name,
          parentId: rootBody.id,
          childIds: [],
          orbitM,
          radiusM,
          mu,
          rSoi: Math.max(radiusM * 12, rawSoi),
          body: b,
        });
        map.get(rootBody.id)!.childIds.push(b.id);
        continue;
      }

      // If parent is a secondary STAR (Wide S-type binary), child orbits parent in AU
      if (parent.body.kind === 'STAR') {
        const orbitM = Math.max(parent.radiusM * 3, b.orbitAu * AU_M);
        const rawSoi = orbitM * Math.pow(mu / parent.mu, 0.4);
        const rSoi = Math.max(radiusM * 12, Math.min(parent.rSoi * 0.35, rawSoi));
        map.set(b.id, {
          id: b.id,
          name: b.name,
          parentId: parent.id,
          childIds: [],
          orbitM,
          radiusM,
          mu,
          rSoi,
          body: b,
        });
        parent.childIds.push(b.id);
        continue;
      }

      // Moon or Ring orbiting a planet/dwarf planet
      let moonOrbitM: number;
      if (b.moonOrbitKm && b.moonOrbitKm > 0) {
        moonOrbitM = b.moonOrbitKm * 1000.0;
      } else if (b.kind === 'RING') {
        const avgR = ((b.ringInnerR ?? 1.35) + (b.ringOuterR ?? 2.2)) * 0.5;
        moonOrbitM = parent.radiusM * avgR;
      } else if (b.id === 'sol-europa') {
        moonOrbitM = 670_900_000.0;
      } else if (b.id === 'sol-enceladus') {
        moonOrbitM = 238_040_000.0;
      } else {
        const h = hashString(b.id);
        const rnd = mulberry32(h ^ 0x771a);
        moonOrbitM = parent.radiusM * (7.2 + rnd() * 8.5);
      }

      const rawSoi = moonOrbitM * Math.pow(mu / parent.mu, 0.4);
      const rSoi = Math.max(radiusM * 12, Math.min(parent.rSoi * 0.25, rawSoi));

      map.set(b.id, {
        id: b.id,
        name: b.name,
        parentId: parent.id,
        childIds: [],
        orbitM: moonOrbitM,
        radiusM,
        mu,
        rSoi,
        body: b,
      });
      parent.childIds.push(b.id);
    }
  }

  return map;
}

/**
 * Exact 3D position & velocity (SI m, m/s) of a body relative to its direct parent at `systemDay`.
 * Matches `trueScale.ts` kinematics identically.
 */
export function getBodyStateInParent(
  bodyId: string,
  systemDay: number,
  star: StarNode,
  gravMap: Map<string, BodyGravityInfo>
): { r: Vec3; v: Vec3 } {
  const info = gravMap.get(bodyId);
  if (!info || !info.parentId) {
    return { r: v3(0, 0, 0), v: v3(0, 0, 0) };
  }

  const b = info.body;
  const parent = gravMap.get(info.parentId);

  // Orbiting root star or secondary companion star (AU scale)
  if (!b.parentBodyId || parent?.body.kind === 'STAR') {
    if (b.orbitAu <= 0.0005) {
      return { r: v3(0, 0, 0), v: v3(0, 0, 0) };
    }
    const centralMassSolar =
      b.parentBodyId && parent?.body.kind === 'STAR'
        ? Math.max(0.05, parent.body.starMassSolar ?? star.companionMassSolar ?? 0.5)
        : b.kind === 'STAR' && b.starComponent === 'B' && star.binaryType === 'WIDE_S'
          ? star.massSolar + (b.starMassSolar ?? 0.5)
          : star.binaryType === 'CLOSE_P' && star.companionMassSolar
            ? star.massSolar + star.companionMassSolar
            : Math.max(0.005, star.massSolar);

    let incRad = 0;
    let ascNode = 0;
    if (b.id !== 'sol-earth') {
      const h = hashString(b.id);
      const rnd = mulberry32(h ^ 0x3b71);
      const maxDeg =
        b.kind === 'COMET'
          ? 18.0
          : b.kind === 'DWARF_PLANET'
            ? 12.0
            : b.kind === 'ASTEROID_BELT' || b.kind === 'ICE_BELT'
              ? 4.5
              : 2.8;
      incRad = ((0.35 + rnd() * maxDeg) * Math.PI) / 180;
      ascNode = rnd() * Math.PI * 2;
    }

    if (b.eccentricity >= 0.08) {
      const el = bodyPositionAuElliptic(
        b.orbitAu,
        b.eccentricity,
        b.initialAngleRad,
        b.argPeriRad ?? 0,
        centralMassSolar,
        systemDay
      );
      const rM = el.rAu * AU_M;
      const xM = el.x * AU_M;
      const zM = el.y * AU_M;
      const yM = rM * Math.sin(incRad) * Math.sin(el.angle - ascNode);
      const vx = (el.vxAuDay * AU_M) / DAY_SEC;
      const vz = (el.vyAuDay * AU_M) / DAY_SEC;
      const vPlanar = Math.hypot(vx, vz);
      const vy = vPlanar * Math.sin(incRad) * Math.cos(el.angle - ascNode);
      return { r: v3(xM, yM, zM), v: v3(vx, vy, vz) };
    }

    const pos = bodyPositionAu(b.orbitAu, b.initialAngleRad, centralMassSolar, systemDay);
    const omegaRadPerDay = orbitalAngularVelocity(b.orbitAu, centralMassSolar);
    const omegaRadPerSec = omegaRadPerDay / DAY_SEC;

    const rM = b.orbitAu * AU_M;
    const xM = pos.x * AU_M;
    const zM = pos.y * AU_M;
    const yM = rM * Math.sin(incRad) * Math.sin(pos.angle - ascNode);

    const vMag = rM * omegaRadPerSec;
    const vx = -vMag * Math.sin(pos.angle);
    const vz = vMag * Math.cos(pos.angle);
    const vy = vMag * Math.sin(incRad) * Math.cos(pos.angle - ascNode);
    return { r: v3(xM, yM, zM), v: v3(vx, vy, vz) };
  }

  // Moon or Ring orbiting a planet/dwarf planet
  const moonOrbitM = info.orbitM;
  let periodDays: number;
  if (b.moonPeriodDays && b.moonPeriodDays > 0) {
    periodDays = b.moonPeriodDays;
  } else if (b.id === 'sol-europa') {
    periodDays = 3.551;
  } else if (b.id === 'sol-enceladus') {
    periodDays = 1.37;
  } else {
    const muParent = parent ? parent.mu : 10 * MU_EARTH_SI;
    periodDays = Math.max(
      0.25,
      (2 * Math.PI * Math.sqrt(Math.pow(moonOrbitM, 3) / muParent)) / DAY_SEC
    );
  }

  const dirSign = b.retrograde ? -1 : 1;
  const omegaDay = dirSign * ((Math.PI * 2) / periodDays);
  const omegaSec = omegaDay / DAY_SEC;
  const angle = b.initialAngleRad + omegaDay * systemDay;
  const inc = b.kind === 'RING' ? 0.01 : b.retrograde ? 0.24 : 0.04;

  const mx = moonOrbitM * Math.cos(angle);
  const mz = moonOrbitM * Math.sin(angle);
  const my = moonOrbitM * Math.sin(inc) * Math.sin(angle);

  const vMoon = moonOrbitM * Math.abs(omegaSec);
  return {
    r: v3(mx, my, mz),
    v: v3(
      -dirSign * vMoon * Math.sin(angle),
      dirSign * vMoon * Math.sin(inc) * Math.cos(angle),
      dirSign * vMoon * Math.cos(angle)
    ),
  };
}

/** Computes heliocentric (r, v) in SI for any body (including moons). */
export function getBodyHelioStateSI(
  bodyId: string,
  systemDay: number,
  star: StarNode,
  gravMap: Map<string, BodyGravityInfo>
): { r: Vec3; v: Vec3 } {
  let r = v3(0, 0, 0);
  let v = v3(0, 0, 0);
  let curId: string | null = bodyId;
  let guard = 0;
  while (curId && guard++ < 6) {
    const info = gravMap.get(curId);
    if (!info || !info.parentId) break;
    const local = getBodyStateInParent(curId, systemDay, star, gravMap);
    r = vAdd(r, local.r);
    v = vAdd(v, local.v);
    curId = info.parentId;
  }
  return { r, v };
}

/** Computes ship heliocentric (r, v) in SI from OrbitalShipState. */
export function getShipHelioStateSI(
  orbital: OrbitalShipState,
  systemDay: number,
  star: StarNode,
  gravMap: Map<string, BodyGravityInfo>
): { r: Vec3; v: Vec3 } {
  const parentHelio = getBodyHelioStateSI(orbital.parentId, systemDay, star, gravMap);
  return {
    r: vAdd(parentHelio.r, orbital.r),
    v: vAdd(parentHelio.v, orbital.v),
  };
}

// --- Keplerian Elements & Analytical Universal Variable Propagator ---

export interface KeplerElements {
  a: number; // Semi-major axis (m); negative for hyperbola
  e: number; // Eccentricity (>= 0)
  iRad: number; // Inclination (0..PI rad; 0 = prograde ecliptic, PI/2 = polar)
  omegaAsc: number; // Longitude of ascending node (rad)
  argPeri: number; // Argument of periapsis (rad)
  nu: number; // True anomaly (rad)
  rPe: number; // Periapsis radius (m)
  rAp: number; // Apoapsis radius (m; Infinity if e >= 1)
  altPeKm: number; // Periapsis altitude above surface (km)
  altApKm: number; // Apoapsis altitude above surface (km; Infinity if e >= 1)
  periodSec: number; // Orbital period (s; Infinity if e >= 1)
  timeToPeSec: number; // Time to next periapsis (s)
  timeToApSec: number; // Time to next apoapsis (s; Infinity if e >= 1)
  hVec: Vec3;
  eVec: Vec3;
  specificEnergy: number;
}

export function stateToKeplerElements(
  r: Vec3,
  v: Vec3,
  mu: number,
  bodyRadiusM: number
): KeplerElements {
  const rMag = Math.max(1.0, vNorm(r));
  const vSq = vNormSq(v);
  const hVec = vCross(r, v);
  const hMag = vNorm(hVec);
  const specificEnergy = 0.5 * vSq - mu / rMag;

  // eVec = ((v^2 - mu/r)*r - (r.v)*v) / mu
  const rdotv = vDot(r, v);
  const eVec = vScale(
    vSub(vScale(r, vSq - mu / rMag), vScale(v, rdotv)),
    1.0 / mu
  );
  const e = vNorm(eVec);

  const a =
    Math.abs(specificEnergy) > 1e-12
      ? -mu / (2.0 * specificEnergy)
      : 1e30;

  // Inclination relative to PROGRADE_ECL_NORMAL = (0, -1, 0)
  const hHat = hMag > 1e-12 ? vScale(hVec, 1 / hMag) : { ...PROGRADE_ECL_NORMAL };
  const cosI = clampNum(vDot(hHat, PROGRADE_ECL_NORMAL), -1, 1);
  const iRad = Math.acos(cosI);

  // Node vector n = PROGRADE_ECL_NORMAL x hVec
  const nVec = vCross(PROGRADE_ECL_NORMAL, hVec);
  const nMag = vNorm(nVec);
  // Reference X axis in ecliptic is (1, 0, 0)
  const omegaAsc =
    nMag > 1e-12
      ? wrapTwoPi(Math.atan2(nVec.z, nVec.x))
      : 0;

  let argPeri = 0;
  if (e > 1e-7) {
    if (nMag > 1e-12) {
      const cosW = clampNum(vDot(nVec, eVec) / (nMag * e), -1, 1);
      argPeri = Math.acos(cosW);
      if (vDot(vCross(nVec, eVec), hHat) < 0) {
        argPeri = Math.PI * 2 - argPeri;
      }
    } else {
      argPeri = wrapTwoPi(Math.atan2(eVec.z, eVec.x));
    }
  }

  let nu = 0;
  if (e > 1e-7) {
    const cosNu = clampNum(vDot(eVec, r) / (e * rMag), -1, 1);
    nu = Math.acos(cosNu);
    if (rdotv < 0) nu = Math.PI * 2 - nu;
  } else if (nMag > 1e-12) {
    const cosNu = clampNum(vDot(nVec, r) / (nMag * rMag), -1, 1);
    nu = Math.acos(cosNu);
    if (vDot(vCross(nVec, r), hHat) < 0) nu = Math.PI * 2 - nu;
  } else {
    nu = wrapTwoPi(Math.atan2(r.z, r.x));
  }

  const pParam = (hMag * hMag) / mu;
  const rPe = e < 1.0 - 1e-7 ? a * (1 - e) : pParam / (1 + e);
  const rAp = e < 1.0 - 1e-7 ? a * (1 + e) : Infinity;

  let periodSec = Infinity;
  let timeToPeSec = Infinity;
  let timeToApSec = Infinity;

  if (e < 1.0 - 1e-6 && a > 0) {
    periodSec = 2 * Math.PI * Math.sqrt((a * a * a) / mu);
    const tanHalfE = Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu * 0.5);
    const E = wrapTwoPi(2 * Math.atan(tanHalfE));
    const M = wrapTwoPi(E - e * Math.sin(E));
    const nMean = (2 * Math.PI) / periodSec;
    timeToPeSec = ((2 * Math.PI - M) % (2 * Math.PI)) / nMean;
    const dMToAp = (Math.PI - M + 2 * Math.PI) % (2 * Math.PI);
    timeToApSec = dMToAp / nMean;
  } else if (e > 1.0 + 1e-6 && a < 0) {
    // Hyperbolic time to periapsis (if approaching Pe, i.e. rdotv < 0)
    const coshH = clampNum((e + Math.cos(nu)) / (1 + e * Math.cos(nu)), 1, 1e12);
    const H = Math.acosh(coshH) * (Math.sin(nu) >= 0 ? 1 : -1);
    const Mh = e * Math.sinh(H) - H;
    const nHyp = Math.sqrt(mu / Math.pow(-a, 3));
    timeToPeSec = Mh < 0 ? -Mh / nHyp : 0;
  }

  return {
    a,
    e,
    iRad,
    omegaAsc,
    argPeri,
    nu,
    rPe,
    rAp,
    altPeKm: (rPe - bodyRadiusM) / 1000.0,
    altApKm: Number.isFinite(rAp) ? (rAp - bodyRadiusM) / 1000.0 : Infinity,
    periodSec,
    timeToPeSec,
    timeToApSec,
    hVec,
    eVec,
    specificEnergy,
  };
}

function stumpffC(z: number): number {
  if (z > 1e-6) {
    const sq = Math.sqrt(z);
    return (1 - Math.cos(sq)) / z;
  }
  if (z < -1e-6) {
    const sq = Math.sqrt(-z);
    return (Math.cosh(sq) - 1) / -z;
  }
  return 0.5 - z / 24.0 + (z * z) / 720.0;
}

function stumpffS(z: number): number {
  if (z > 1e-6) {
    const sq = Math.sqrt(z);
    return (sq - Math.sin(sq)) / (sq * sq * sq);
  }
  if (z < -1e-6) {
    const sq = Math.sqrt(-z);
    return (Math.sinh(sq) - sq) / (sq * sq * sq);
  }
  return 1 / 6.0 - z / 120.0 + (z * z) / 5040.0;
}

/**
 * Exact analytical Keplerian propagation using Universal Variables (Chobotov / Curtis).
 * Handles elliptic (e < 1), parabolic (e ≈ 1), and hyperbolic (e > 1) orbits with zero drift.
 */
export function universalKeplerPropagate(
  r0: Vec3,
  v0: Vec3,
  dtInputSec: number,
  mu: number
): { r: Vec3; v: Vec3 } {
  if (Math.abs(dtInputSec) < 1e-9 || mu <= 0) {
    return { r: { ...r0 }, v: { ...v0 } };
  }

  const r0Mag = vNorm(r0);
  if (r0Mag < 1e-3) return { r: { ...r0 }, v: { ...v0 } };

  const v0Sq = vNormSq(v0);
  const rdotv0 = vDot(r0, v0);
  const vr0 = rdotv0 / r0Mag;
  const sqrtMu = Math.sqrt(mu);
  const alpha = 2.0 / r0Mag - v0Sq / mu;

  // Reduce dt modulo orbital period for closed elliptic orbits so Newton converges in 3-5 steps even at 100 d/s!
  let dt = dtInputSec;
  if (alpha > 1e-13) {
    const a = 1.0 / alpha;
    const period = 2.0 * Math.PI * Math.sqrt((a * a * a) / mu);
    if (Number.isFinite(period) && period > 1e-3) {
      dt = dtInputSec % period;
      if (Math.abs(dt) < 1e-9) {
        return { r: { ...r0 }, v: { ...v0 } };
      }
    }
  }

  let chi: number;
  if (alpha > 1e-12) {
    chi = sqrtMu * dt * alpha;
  } else if (alpha < -1e-12) {
    const a = 1.0 / alpha;
    const signDt = dt >= 0 ? 1 : -1;
    const num = -2.0 * mu * alpha * dt;
    const den = rdotv0 + signDt * Math.sqrt(-mu * a) * (1.0 - r0Mag * alpha);
    const ratio = num / den;
    chi =
      ratio > 1e-9
        ? signDt * Math.sqrt(-a) * Math.log(ratio)
        : (sqrtMu * dt) / r0Mag;
  } else {
    chi = (sqrtMu * dt) / r0Mag;
  }

  let z = 0;
  let C = 0.5;
  let S = 1 / 6;

  for (let iter = 0; iter < 50; iter++) {
    const chi2 = chi * chi;
    const chi3 = chi2 * chi;
    z = alpha * chi2;
    C = stumpffC(z);
    S = stumpffS(z);

    const fVal =
      ((r0Mag * vr0) / sqrtMu) * chi2 * C +
      (1.0 - alpha * r0Mag) * chi3 * S +
      r0Mag * chi -
      sqrtMu * dt;

    const dfVal =
      ((r0Mag * vr0) / sqrtMu) * chi * (1.0 - z * S) +
      (1.0 - alpha * r0Mag) * chi2 * C +
      r0Mag;

    if (Math.abs(dfVal) < 1e-18) break;
    const step = fVal / dfVal;
    // Safeguarded step clamp
    chi -= clampNum(step, -Math.max(1.0, Math.abs(chi) * 0.5), Math.max(1.0, Math.abs(chi) * 0.5));
    if (Math.abs(step) <= 1e-9 * Math.max(1.0, Math.abs(chi))) {
      break;
    }
  }

  const chi2 = chi * chi;
  const chi3 = chi2 * chi;
  z = alpha * chi2;
  C = stumpffC(z);
  S = stumpffS(z);

  const f = 1.0 - (chi2 / r0Mag) * C;
  const g = dt - (chi3 / sqrtMu) * S;
  const r = vAdd(vScale(r0, f), vScale(v0, g));
  const rMag = vNorm(r);

  if (!Number.isFinite(rMag) || rMag < 1e-3) {
    return { r: { ...r0 }, v: { ...v0 } };
  }

  const fdot = (sqrtMu / (rMag * r0Mag)) * chi * (z * S - 1.0);
  const gdot = 1.0 - (chi2 / rMag) * C;
  const v = vAdd(vScale(r0, fdot), vScale(v0, gdot));

  return { r, v };
}

/**
 * Samples 3D points along the current conic orbit around its parent body for vector map drawing.
 */
export function sampleOrbitPath(
  r: Vec3,
  v: Vec3,
  mu: number,
  bodyRadiusM: number,
  rSoiM: number,
  numPoints = 96
): { points: Vec3[]; closed: boolean; rPePos: Vec3; rApPos: Vec3 | null } {
  const el = stateToKeplerElements(r, v, mu, bodyRadiusM);
  const hHat = vNormalize(el.hVec, PROGRADE_ECL_NORMAL);
  const pHat =
    el.e > 1e-6
      ? vNormalize(el.eVec)
      : vNormalize(r);
  const qHat = vNormalize(vCross(hHat, pHat));
  const hMag = vNorm(el.hVec);
  const pParam = (hMag * hMag) / mu;

  const rPePos = vScale(pHat, el.rPe);
  const rApPos = el.e < 0.999 && Number.isFinite(el.rAp) ? vScale(pHat, -el.rAp) : null;

  const points: Vec3[] = [];
  if (el.e < 0.98) {
    for (let k = 0; k <= numPoints; k++) {
      const nu = (k / numPoints) * Math.PI * 2;
      const rad = pParam / (1 + el.e * Math.cos(nu));
      points.push(vAdd(vScale(pHat, rad * Math.cos(nu)), vScale(qHat, rad * Math.sin(nu))));
    }
    return { points, closed: true, rPePos, rApPos };
  }

  // Hyperbolic or near-parabolic: clip to SOI (or 40 AU if star)
  const rMax = Number.isFinite(rSoiM) ? rSoiM * 1.02 : 60 * AU_M;
  const cosInf = -1 / Math.max(1.0001, el.e);
  const cosEdge = clampNum((pParam / rMax - 1) / Math.max(1e-6, el.e), cosInf + 0.01, 0.99);
  const nuLim = Math.acos(cosEdge) * 0.96;
  for (let k = 0; k <= numPoints; k++) {
    const nu = -nuLim + (k / numPoints) * (2 * nuLim);
    const denom = 1 + el.e * Math.cos(nu);
    if (denom <= 0.01) continue;
    const rad = Math.min(rMax, pParam / denom);
    points.push(vAdd(vScale(pHat, rad * Math.cos(nu)), vScale(qHat, rad * Math.sin(nu))));
  }
  return { points, closed: false, rPePos, rApPos };
}

// --- Universal Variable Lambert Solver ---

/**
 * Solves the 3D Lambert orbital boundary value problem:
 * finds departure velocity `v1` at `r1` and arrival velocity `v2` at `r2`
 * along a Keplerian conic around `mu` taking `tofSec` seconds.
 */
export function solveLambert(
  r1: Vec3,
  r2: Vec3,
  tofSec: number,
  mu: number,
  progradeNormal: Vec3 = PROGRADE_ECL_NORMAL
): { v1: Vec3; v2: Vec3 } {
  const r1Mag = vNorm(r1);
  const r2Mag = vNorm(r2);
  if (r1Mag < 1 || r2Mag < 1 || tofSec <= 1e-3 || mu <= 0) {
    return { v1: v3(0, 0, 0), v2: v3(0, 0, 0) };
  }

  const c12 = vCross(r1, r2);
  const cosDNu = clampNum(vDot(r1, r2) / (r1Mag * r2Mag), -1, 1);
  let dNu = Math.acos(cosDNu);
  if (vDot(c12, progradeNormal) < 0) {
    dNu = Math.PI * 2 - dNu;
  }

  // Handle near-0° or near-180° collinear edge cases cleanly via tangent plane
  if (Math.abs(Math.sin(dNu)) < 1e-5) {
    const r1Hat = vNormalize(r1);
    const tHat = vNormalize(vCross(progradeNormal, r1Hat));
    const aHoh = 0.5 * (r1Mag + r2Mag);
    const v1Mag = Math.sqrt(mu * (2 / r1Mag - 1 / aHoh));
    const v2Mag = Math.sqrt(mu * (2 / r2Mag - 1 / aHoh));
    const r2Hat = vNormalize(r2);
    const t2Hat = vNormalize(vCross(progradeNormal, r2Hat));
    return {
      v1: vScale(tHat, v1Mag),
      v2: vScale(t2Hat, v2Mag),
    };
  }

  const A = Math.sin(dNu) * Math.sqrt((r1Mag * r2Mag) / Math.max(1e-12, 1 - cosDNu));
  const sqrtMu = Math.sqrt(mu);

  const evalY = (z: number): number => {
    const C = stumpffC(z);
    const S = stumpffS(z);
    if (C <= 1e-12) return -1;
    return r1Mag + r2Mag + (A * (z * S - 1)) / Math.sqrt(C);
  };

  const evalF = (z: number): number => {
    const C = stumpffC(z);
    const S = stumpffS(z);
    const y = evalY(z);
    if (y <= 0 || C <= 1e-12) return -1e30;
    const x = Math.sqrt(y / C);
    return (x * x * x * S + A * Math.sqrt(y)) / sqrtMu - tofSec;
  };

  // Find lower bound where y(z) > 0
  let zLow = -40.0;
  while (evalY(zLow) <= 0 && zLow < 4 * Math.PI * Math.PI) {
    zLow += 0.5;
  }
  // Refine zLow slightly
  if (zLow > -40.0) {
    let a = zLow - 0.5;
    let b = zLow;
    for (let k = 0; k < 24; k++) {
      const mid = 0.5 * (a + b);
      if (evalY(mid) > 0) b = mid;
      else a = mid;
    }
    zLow = b + 1e-6;
  }

  // Find upper bound where F(zHigh) >= 0 (F(z) increases monotonically)
  let zHigh = 4 * Math.PI * Math.PI - 1e-4;
  let lo = zLow;
  let hi = zHigh;

  // Ensure F(lo) <= 0; if even zLow has F > 0, expand zLow negatively
  while (evalF(lo) > 0 && lo > -500) {
    const nextLo = lo - 4;
    if (evalY(nextLo) > 0) lo = nextLo;
    else break;
  }

  // Robust bisection on [lo, hi]
  for (let iter = 0; iter < 60; iter++) {
    const mid = 0.5 * (lo + hi);
    const fMid = evalF(mid);
    if (Math.abs(fMid) < 1e-6 * Math.max(1, tofSec)) {
      lo = hi = mid;
      break;
    }
    if (fMid > 0) hi = mid;
    else lo = mid;
  }

  const z = 0.5 * (lo + hi);
  const y = Math.max(1e-6, evalY(z));
  const f = 1 - y / r1Mag;
  const g = A * Math.sqrt(y / mu);
  const gdot = 1 - y / r2Mag;

  if (Math.abs(g) < 1e-9 || !Number.isFinite(g)) {
    const tHat = vNormalize(vCross(progradeNormal, vNormalize(r1)));
    const vCirc = Math.sqrt(mu / r1Mag);
    return { v1: vScale(tHat, vCirc), v2: vScale(tHat, vCirc) };
  }

  const v1 = vScale(vSub(r2, vScale(r1, f)), 1 / g);
  const v2 = vScale(vSub(vScale(r2, gdot), r1), 1 / g);
  return { v1, v2 };
}

// --- Engine Thrust & Tsiolkovsky Fuel Specs ---

export interface InSystemEngineSpecs {
  thrustN: number;
  veMps: number;
  maxAccelMps2: number;
}

export function getInSystemEngineSpecs(
  engineMode: EngineMode,
  driveSpecs: DriveSpecs,
  modules: ShipModules,
  mass: ShipMassBreakdown,
  ionFuelMult = 1.0
): InSystemEngineSpecs {
  const wetMassKg = Math.max(50_000, mass.totalWetMassT * 1000.0);
  if (engineMode === 'LIQUID') {
    const maxAccelMps2 = Math.max(1.2, driveSpecs.aLiqG * G0_SI);
    const thrustN = maxAccelMps2 * wetMassKg;
    // Exhaust velocity for fusion-assisted LH2/LOX in-system burns (~240..440 km/s)
    const veMps = (220_000 + (modules.liquidDrive - 1) * 55_000);
    return { thrustN, veMps, maxAccelMps2 };
  }
  const maxAccelMps2 = Math.max(0.15, driveSpecs.aIonG * G0_SI);
  const thrustN = maxAccelMps2 * wetMassKg;
  // Exhaust velocity for relativistic ion thruster (~2,000..5,200 km/s, reduced fuel use with MagSail)
  const veMps = (2_000_000 + (modules.ionDrive - 1) * 800_000) / Math.max(0.5, ionFuelMult);
  return { thrustN, veMps, maxAccelMps2 };
}

export function computeTsiolkovskyFuelKg(massKg: number, dvMps: number, veMps: number): number {
  if (dvMps <= 0 || veMps <= 0) return 0;
  return massKg * (1 - Math.exp(-dvMps / veMps));
}

export function computeBurnDurationSec(
  massKg: number,
  dvMps: number,
  thrustN: number,
  veMps: number
): number {
  if (dvMps <= 0 || thrustN <= 0 || veMps <= 0) return 0;
  const dm = computeTsiolkovskyFuelKg(massKg, dvMps, veMps);
  const mdot = thrustN / veMps;
  return dm / Math.max(1e-6, mdot);
}

// --- Velocity Verlet Integrator & Adaptive SOI Transitions ---

function stepThrustVelocityVerlet(
  r0: Vec3,
  v0: Vec3,
  massKg: number,
  thrustN: number,
  veMps: number,
  thrustDir: Vec3,
  dtSec: number,
  mu: number
): { r: Vec3; v: Vec3; fuelBurnedKg: number } {
  const dir = vNormalize(thrustDir);
  const mdot = thrustN / veMps;
  const totalFuelKg = Math.min(massKg * 0.9, mdot * dtSec);
  const r0Mag = Math.max(1000, vNorm(r0));
  const v0Mag = vNorm(v0);
  const orbScale = Math.max(1e-5, v0Mag / r0Mag);
  const accelScale = thrustN / Math.max(1000, massKg);

  // Adaptive sub-step count so orbit curvature and mass depletion stay accurate
  const nSteps = Math.max(
    1,
    Math.min(64, Math.ceil(dtSec * Math.max(0.25, orbScale * 48, accelScale / 200)))
  );
  const h = dtSec / nSteps;
  const dmStep = totalFuelKg / nSteps;

  let r = { ...r0 };
  let v = { ...v0 };
  let m = massKg;

  const evalAccel = (pos: Vec3, curMass: number): Vec3 => {
    const d2 = Math.max(1e6, vNormSq(pos));
    const d = Math.sqrt(d2);
    const gravScale = -mu / (d2 * d);
    const aThrust = thrustN / Math.max(1000, curMass);
    return {
      x: pos.x * gravScale + dir.x * aThrust,
      y: pos.y * gravScale + dir.y * aThrust,
      z: pos.z * gravScale + dir.z * aThrust,
    };
  };

  let a = evalAccel(r, m);
  for (let i = 0; i < nSteps; i++) {
    const rNext = vAdd(vAdd(r, vScale(v, h)), vScale(a, 0.5 * h * h));
    const mNext = Math.max(1000, m - dmStep);
    const aNext = evalAccel(rNext, mNext);
    const vNext = vAdd(v, vScale(vAdd(a, aNext), 0.5 * h));
    r = rNext;
    v = vNext;
    m = mNext;
    a = aNext;
  }

  return { r, v, fuelBurnedKg: totalFuelKg };
}

function checkAndApplySoiTransition(
  orbital: OrbitalShipState,
  systemDay: number,
  star: StarNode,
  gravMap: Map<string, BodyGravityInfo>
): { orbital: OrbitalShipState; transitionedTo: string | null } {
  const parent = gravMap.get(orbital.parentId);
  if (!parent) return { orbital, transitionedTo: null };

  // 1. Check SOI Exit (upward to grandparent) with 2% hysteresis
  if (parent.parentId && Number.isFinite(parent.rSoi)) {
    const dist = vNorm(orbital.r);
    if (dist > parent.rSoi * 1.02) {
      const parentState = getBodyStateInParent(parent.id, systemDay, star, gravMap);
      return {
        orbital: {
          ...orbital,
          parentId: parent.parentId,
          r: vAdd(parentState.r, orbital.r),
          v: vAdd(parentState.v, orbital.v),
        },
        transitionedTo: parent.parentId,
      };
    }
  }

  // 2. Check SOI Entry (downward into any direct child) with 2% hysteresis
  for (const childId of parent.childIds) {
    const child = gravMap.get(childId);
    if (!child || !Number.isFinite(child.rSoi)) continue;
    const childState = getBodyStateInParent(childId, systemDay, star, gravMap);
    const rRel = vSub(orbital.r, childState.r);
    const dist = vNorm(rRel);
    if (dist < child.rSoi * 0.98) {
      return {
        orbital: {
          ...orbital,
          parentId: childId,
          r: rRel,
          v: vSub(orbital.v, childState.v),
        },
        transitionedTo: childId,
      };
    }
  }

  return { orbital, transitionedTo: null };
}

// --- Initial State & Regime Sync ---

export function createInitialOrbitalState(
  star: StarNode,
  system: StarSystemData,
  bodyId: string,
  orbitRegime: OrbitRegime,
  systemDay: number
): OrbitalShipState {
  const gravMap = buildSystemGravityMap(star, system);
  const body = system.bodies.find((b) => b.id === bodyId) || system.bodies[0];
  const info = gravMap.get(body.id) || Array.from(gravMap.values())[0];

  const rParkKm = getParkingOrbitKm(body, info.radiusM / 1000, orbitRegime === 'SURFACE' ? 'LOW_ORBIT' : orbitRegime);
  const rParkM = Math.min(info.rSoi * 0.55, rParkKm * 1000);

  // Sunlit phase angle matching Step 1 initial viewpoint (~54 deg from star direction)
  const bodyHelio = getBodyHelioStateSI(info.id, systemDay, star, gravMap);
  const toStarAng =
    body.kind === 'STAR' ? 0.5 : Math.atan2(-bodyHelio.r.z, -bodyHelio.r.x);
  const phaseAng = toStarAng + 0.94;

  const elev = body.id === 'sol-saturn' ? 0.36 : body.kind === 'GAS_GIANT' ? 0.24 : 0.14;
  const rHat = vNormalize(
    v3(
      Math.cos(elev) * Math.cos(phaseAng),
      Math.sin(elev) * 0.5,
      Math.cos(elev) * Math.sin(phaseAng)
    )
  );
  // Prograde normal tilted slightly by elev
  const hHat = vNormalize(
    v3(
      Math.sin(elev) * Math.cos(phaseAng + Math.PI * 0.5) * 0.4,
      -1,
      Math.sin(elev) * Math.sin(phaseAng + Math.PI * 0.5) * 0.4
    )
  );
  // Make hHat strictly perpendicular to rHat
  const hPerp = vNormalize(vSub(hHat, vScale(rHat, vDot(hHat, rHat))), PROGRADE_ECL_NORMAL);
  const tHat = vNormalize(vCross(hPerp, rHat));
  const vCirc = Math.sqrt(info.mu / Math.max(1000, rParkM));

  const r = vScale(rHat, rParkM);
  const v = vScale(tHat, vCirc);

  return {
    starId: star.id,
    parentId: info.id,
    r,
    v,
    attitude: { ...tHat },
    engineMode: 'LIQUID',
    throttle: 0,
    sasMode: 'PROGRADE',
    controlMode: 'MANUAL',
    targetBodyId: body.id === 'sol-earth' ? 'sol-mars' : null,
    autopilot: null,
  };
}

export function inferOrbitRegime(
  orbital: OrbitalShipState,
  gravMap: Map<string, BodyGravityInfo>
): OrbitRegime {
  const info = gravMap.get(orbital.parentId);
  if (!info) return 'HIGH_ORBIT';
  const rMag = vNorm(orbital.r);
  const lowThresh =
    info.body.kind === 'STAR'
      ? Math.max(info.radiusM * 3.0, 0.05 * AU_M)
      : info.body.kind === 'GAS_GIANT' || info.body.kind === 'ICE_GIANT'
        ? info.radiusM * 3.4
        : info.radiusM * 2.15;
  return rMag <= lowThresh ? 'LOW_ORBIT' : 'HIGH_ORBIT';
}

// --- SAS Direction Calculation ---

export function computeSasDirection(
  sasMode: SasMode,
  orbital: OrbitalShipState,
  targetBodyHelioPos?: Vec3 | null,
  shipHelioPos?: Vec3 | null
): Vec3 | null {
  if (sasMode === 'FREE') return null;
  if (sasMode === 'TARGET') {
    if (targetBodyHelioPos && shipHelioPos) {
      return vNormalize(vSub(targetBodyHelioPos, shipHelioPos), orbital.attitude);
    }
    return null;
  }
  const pro = vNormalize(orbital.v, orbital.attitude);
  if (sasMode === 'PROGRADE') return pro;
  if (sasMode === 'RETROGRADE') return vScale(pro, -1);

  const rHat = vNormalize(orbital.r);
  if (sasMode === 'RADIAL_OUT') return rHat;
  if (sasMode === 'RADIAL_IN') return vScale(rHat, -1);

  const nrm = vNormalize(vCross(orbital.r, orbital.v), PROGRADE_ECL_NORMAL);
  if (sasMode === 'NORMAL') return nrm;
  if (sasMode === 'ANTI_NORMAL') return vScale(nrm, -1);
  return null;
}

// --- Mode A: Current Orbit Adjustment Planner ---

export interface OrbitAdjustPlan {
  valid: boolean;
  reason?: string;
  targetPeKm: number;
  targetApKm: number;
  targetIncDeg: number;
  engineMode: EngineMode;
  nodePos: Vec3; // Relative to parentId (m)
  nodeTimeSec: number; // Seconds from now until Burn 1
  dv1Vec: Vec3;
  dv1Mps: number;
  dv2Mps: number;
  totalDvMps: number;
  burnDurationSec: number;
  fuelKg: number;
  previewPoints: Vec3[]; // Closed target orbit preview relative to parentId
  previewPePos: Vec3;
  previewApPos: Vec3;
}

/** Computes target orbital angular momentum unit vector hHat perpendicular to rHat at desired inclination. */
function computeTargetHForPlane(
  rHat: Vec3,
  currentH: Vec3,
  targetIncRad: number
): Vec3 | null {
  const nPerp = vSub(PROGRADE_ECL_NORMAL, vScale(rHat, vDot(PROGRADE_ECL_NORMAL, rHat)));
  const nPerpMag = vNorm(nPerp);
  const cosInc = Math.cos(targetIncRad);

  if (nPerpMag < 1e-6) {
    // Ship is right at ecliptic pole: any plane perpendicular to rHat is polar (90°)
    if (Math.abs(cosInc) < 0.05) return vNormalize(currentH, PROGRADE_ECL_NORMAL);
    return null;
  }

  const ratio = cosInc / nPerpMag;
  if (Math.abs(ratio) > 1.0001) {
    // Current ship latitude exceeds target inclination; must wait for equatorial node
    return null;
  }

  const e1 = vScale(nPerp, 1 / nPerpMag);
  const e2 = vNormalize(vCross(rHat, e1));
  const cosA = clampNum(ratio, -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  const cand1 = vNormalize(vAdd(vScale(e1, cosA), vScale(e2, sinA)));
  const cand2 = vNormalize(vAdd(vScale(e1, cosA), vScale(e2, -sinA)));
  return vDot(cand1, currentH) >= vDot(cand2, currentH) ? cand1 : cand2;
}

export function planOrbitAdjustment(
  orbital: OrbitalShipState,
  targetPeKmInput: number,
  targetApKmInput: number,
  targetIncDegInput: number,
  engineMode: EngineMode,
  systemDay: number,
  star: StarNode,
  gravMap: Map<string, BodyGravityInfo>,
  driveSpecs: DriveSpecs,
  modules: ShipModules,
  mass: ShipMassBreakdown,
  ionFuelMult = 1.0
): OrbitAdjustPlan {
  const info = gravMap.get(orbital.parentId);
  if (!info) {
    return {
      valid: false,
      reason: 'Родительское тело не найдено',
      targetPeKm: targetPeKmInput,
      targetApKm: targetApKmInput,
      targetIncDeg: targetIncDegInput,
      engineMode,
      nodePos: orbital.r,
      nodeTimeSec: 0,
      dv1Vec: v3(0, 0, 0),
      dv1Mps: 0,
      dv2Mps: 0,
      totalDvMps: 0,
      burnDurationSec: 0,
      fuelKg: 0,
      previewPoints: [],
      previewPePos: orbital.r,
      previewApPos: orbital.r,
    };
  }

  const bodyRadiusKm = info.radiusM / 1000.0;
  const maxSafeAltKm = Number.isFinite(info.rSoi)
    ? Math.max(100, (info.rSoi * 0.72 - info.radiusM) / 1000.0)
    : 50 * AU_KM;

  const minAltKm = Math.max(20, Math.round(bodyRadiusKm * 0.04));
  const targetPeKm = clampNum(targetPeKmInput, minAltKm, maxSafeAltKm);
  const targetApKm = clampNum(Math.max(targetPeKm, targetApKmInput), targetPeKm, maxSafeAltKm);
  const targetIncDeg = clampNum(targetIncDegInput, 0, 90);
  const targetIncRad = (targetIncDeg * Math.PI) / 180.0;

  const rPeTgt = info.radiusM + targetPeKm * 1000.0;
  const rApTgt = info.radiusM + targetApKm * 1000.0;

  const el = stateToKeplerElements(orbital.r, orbital.v, info.mu, info.radiusM);
  const hHatCur = vNormalize(el.hVec, PROGRADE_ECL_NORMAL);

  // Determine Burn 1 node timing & state
  let nodeTimeSec = 0;
  if (el.e < 0.95 && Number.isFinite(el.periodSec)) {
    const curLat = Math.asin(clampNum(orbital.r.y / Math.max(1, vNorm(orbital.r)), -1, 1));
    const needEquatorialNode = Math.abs(curLat) > targetIncRad + 0.015;

    if (needEquatorialNode) {
      // Find time until next equatorial crossing (y = 0) within one period
      const samples = 48;
      let prevY = orbital.r.y;
      for (let k = 1; k <= samples; k++) {
        const dt = (k / samples) * el.periodSec;
        const st = universalKeplerPropagate(orbital.r, orbital.v, dt, info.mu);
        if ((prevY <= 0 && st.r.y >= 0) || (prevY >= 0 && st.r.y <= 0)) {
          nodeTimeSec = ((k - 0.5) / samples) * el.periodSec;
          break;
        }
        prevY = st.r.y;
      }
    } else if (el.e > 0.06) {
      // Never wait to dive through a sub-surface periapsis; burn at Ap or immediately if Pe is unsafe
      if (el.rPe < info.radiusM * 1.12) {
        nodeTimeSec = vDot(orbital.r, orbital.v) < 0 ? 0 : el.timeToApSec;
      } else {
        // Choose whichever apsis is closer
        nodeTimeSec = Math.min(el.timeToPeSec, el.timeToApSec);
      }
    }
  }

  const nodeState =
    nodeTimeSec > 1
      ? universalKeplerPropagate(orbital.r, orbital.v, nodeTimeSec, info.mu)
      : { r: orbital.r, v: orbital.v };

  const rNodeMag = vNorm(nodeState.r);
  const rNodeHat = vNormalize(nodeState.r);
  const hNodeCur = vNormalize(vCross(nodeState.r, nodeState.v), PROGRADE_ECL_NORMAL);

  let hHatTgt = computeTargetHForPlane(rNodeHat, hNodeCur, targetIncRad);
  if (!hHatTgt) {
    hHatTgt = hNodeCur;
  }

  const tHatTgt = vNormalize(vCross(hHatTgt, rNodeHat));

  // Decide transfer intermediate orbit from rNodeMag -> rOppTgt -> (rPeTgt, rApTgt)
  let rOppTgt: number;
  if (rNodeMag > rApTgt) {
    // Above target apoapsis: drop opposite apsis to rPeTgt (or rApTgt if plane change at Ap desired)
    rOppTgt = rPeTgt;
  } else if (rNodeMag < rPeTgt) {
    // Below target periapsis: raise opposite apsis to rApTgt
    rOppTgt = rApTgt;
  } else {
    // Inside [rPeTgt, rApTgt]: transfer to whichever target apsis is farther for clean 2-burn shape
    rOppTgt = Math.abs(rNodeMag - rApTgt) >= Math.abs(rNodeMag - rPeTgt) ? rApTgt : rPeTgt;
  }

  const aTrans = 0.5 * (rNodeMag + rOppTgt);
  const v1TgtMag = Math.sqrt(Math.max(1, info.mu * (2 / rNodeMag - 1 / aTrans)));
  const v1TgtVec = vScale(tHatTgt, v1TgtMag);
  const dv1Vec = vSub(v1TgtVec, nodeState.v);
  const dv1Mps = vNorm(dv1Vec);

  // Burn 2 at rOppTgt to set remaining apsis to final target
  const vAtOppCur = Math.sqrt(Math.max(1, info.mu * (2 / rOppTgt - 1 / aTrans)));
  const aFinal = 0.5 * (rPeTgt + rApTgt);
  const vAtOppFinal = Math.sqrt(Math.max(1, info.mu * (2 / rOppTgt - 1 / aFinal)));
  const dv2Mps = Math.abs(vAtOppFinal - vAtOppCur);
  const totalDvMps = dv1Mps + dv2Mps;

  const eng = getInSystemEngineSpecs(engineMode, driveSpecs, modules, mass, ionFuelMult);
  const wetKg = mass.totalWetMassT * 1000.0;
  const fuelKg = computeTsiolkovskyFuelKg(wetKg, totalDvMps, eng.veMps);
  const burnDurationSec = computeBurnDurationSec(wetKg, totalDvMps, eng.thrustN, eng.veMps);

  // Sample target orbit preview ellipse in target plane
  const pHatPreview =
    rOppTgt === rPeTgt ? vScale(rNodeHat, -1) : rNodeHat;
  const qHatPreview = vNormalize(vCross(hHatTgt, pHatPreview));
  const eFinal = (rApTgt - rPeTgt) / Math.max(1, rApTgt + rPeTgt);
  const pParamFinal = aFinal * (1 - eFinal * eFinal);
  const previewPoints: Vec3[] = [];
  for (let k = 0; k <= 96; k++) {
    const nu = (k / 96) * Math.PI * 2;
    const rad = pParamFinal / (1 + eFinal * Math.cos(nu));
    previewPoints.push(vAdd(vScale(pHatPreview, rad * Math.cos(nu)), vScale(qHatPreview, rad * Math.sin(nu))));
  }

  void systemDay;
  void star;
  void hHatCur;

  return {
    valid: true,
    targetPeKm,
    targetApKm,
    targetIncDeg,
    engineMode,
    nodePos: nodeState.r,
    nodeTimeSec,
    dv1Vec,
    dv1Mps,
    dv2Mps,
    totalDvMps,
    burnDurationSec,
    fuelKg,
    previewPoints,
    previewPePos: vScale(pHatPreview, rPeTgt),
    previewApPos: vScale(pHatPreview, -rApTgt),
  };
}

// --- Mode B: Interplanetary Patched-Conics Planner (Lambert + Phase Window) ---

export interface InterplanetaryPlan {
  valid: boolean;
  reason?: string;
  targetBodyId: string;
  targetBodyName: string;
  /** Direct target in current transfer leg (parent planet if target is a moon of another planet) */
  legTargetId: string;
  centralBodyId: string;
  aggressiveness: number; // 0..1
  capturePeKm: number;
  captureIncDeg: number;
  engineMode: EngineMode;
  waitDays: number;
  tofDays: number;
  departDay: number;
  arriveDay: number;
  dvDepartMps: number;
  dvCaptureMps: number;
  totalDvMps: number;
  burnDepartSec: number;
  burnCaptureSec: number;
  fuelDepartKg: number;
  fuelCaptureKg: number;
  totalFuelKg: number;
  departDvVec: Vec3; // In ship's current parent frame (for preview/HUD)
  /** Heliocentric (or parent-centric for moon legs) transfer arc points in SI meters */
  transferArcPoints: Vec3[];
  /** Heliocentric (or parent-centric) future intercept position of target at arrival */
  interceptPos: Vec3;
  isMoonTransfer: boolean;
  /** True if target is a moon around another planet (arrival enters parent SOI first) */
  viaParentPlanetName: string | null;
}

export function planInterplanetaryTransfer(
  orbital: OrbitalShipState,
  targetBodyId: string,
  aggressivenessInput: number,
  capturePeKmInput: number,
  captureIncDegInput: number,
  engineMode: EngineMode,
  systemDay: number,
  star: StarNode,
  system: StarSystemData,
  gravMap: Map<string, BodyGravityInfo>,
  driveSpecs: DriveSpecs,
  modules: ShipModules,
  mass: ShipMassBreakdown,
  ionFuelMult = 1.0
): InterplanetaryPlan {
  const aggressiveness = clampNum(aggressivenessInput, 0, 1);
  const captureIncDeg = clampNum(captureIncDegInput, 0, 90);
  const starBody = system.bodies.find((b) => b.kind === 'STAR') || system.bodies[0];
  const curParent = gravMap.get(orbital.parentId);
  const rawTarget = gravMap.get(targetBodyId);

  const emptyFail = (reason: string): InterplanetaryPlan => ({
    valid: false,
    reason,
    targetBodyId,
    targetBodyName: rawTarget?.name ?? targetBodyId,
    legTargetId: targetBodyId,
    centralBodyId: starBody.id,
    aggressiveness,
    capturePeKm: capturePeKmInput,
    captureIncDeg,
    engineMode,
    waitDays: 0,
    tofDays: 0,
    departDay: systemDay,
    arriveDay: systemDay,
    dvDepartMps: 0,
    dvCaptureMps: 0,
    totalDvMps: 0,
    burnDepartSec: 0,
    burnCaptureSec: 0,
    fuelDepartKg: 0,
    fuelCaptureKg: 0,
    totalFuelKg: 0,
    departDvVec: v3(0, 0, 0),
    transferArcPoints: [],
    interceptPos: v3(0, 0, 0),
    isMoonTransfer: false,
    viaParentPlanetName: null,
  });

  if (!curParent || !rawTarget) {
    return emptyFail('Не выбрана цель перелёта.');
  }
  if (rawTarget.id === curParent.id) {
    return emptyFail('Корабль уже находится на орбите этого тела.');
  }

  // Determine whether this is a local planet<->moon transfer or a heliocentric interplanetary transfer
  let centralBodyId = starBody.id;
  let legTargetId = rawTarget.id;
  let isMoonTransfer = false;
  let viaParentPlanetName: string | null = null;

  if (rawTarget.parentId && rawTarget.parentId === curParent.id) {
    // Planet -> own moon (e.g. Jupiter -> Europa)
    centralBodyId = curParent.id;
    legTargetId = rawTarget.id;
    isMoonTransfer = true;
  } else if (curParent.parentId && curParent.parentId === rawTarget.id) {
    // Moon -> parent planet (e.g. Europa -> Jupiter)
    centralBodyId = rawTarget.id;
    legTargetId = rawTarget.id;
    isMoonTransfer = true;
  } else if (
    curParent.parentId &&
    rawTarget.parentId &&
    curParent.parentId === rawTarget.parentId &&
    curParent.parentId !== starBody.id
  ) {
    // Moon -> sibling moon around same planet
    centralBodyId = curParent.parentId;
    legTargetId = rawTarget.id;
    isMoonTransfer = true;
  } else if (rawTarget.parentId && rawTarget.parentId !== starBody.id) {
    // Target is a moon of another planet: first fly to that parent planet's SOI
    legTargetId = rawTarget.parentId;
    viaParentPlanetName = gravMap.get(legTargetId)?.name ?? null;
  }

  const centralInfo = gravMap.get(centralBodyId)!;
  const legTarget = gravMap.get(legTargetId)!;
  const muCentral = centralInfo.mu;

  // Clamp capture altitude safely for target body
  const tgtMinPeKm = Math.max(30, Math.round((legTarget.radiusM / 1000) * 0.08));
  const tgtMaxPeKm = Number.isFinite(legTarget.rSoi)
    ? Math.max(tgtMinPeKm + 50, Math.round((legTarget.rSoi * 0.65 - legTarget.radiusM) / 1000))
    : Math.round(0.25 * AU_M / 1000);
  const capturePeKm = clampNum(capturePeKmInput, tgtMinPeKm, tgtMaxPeKm);
  const rCapM = legTarget.radiusM + capturePeKm * 1000.0;

  const eng = getInSystemEngineSpecs(engineMode, driveSpecs, modules, mass, ionFuelMult);
  const wetKg = mass.totalWetMassT * 1000.0;

  // Special case: Moon -> Parent Planet (e.g. Europa -> Jupiter)
  if (isMoonTransfer && legTargetId === centralBodyId) {
    const rMoon = curParent.orbitM;
    const aTrans = 0.5 * (rMoon + rCapM);
    const vMoonOrb = Math.sqrt(muCentral / rMoon);
    const vTransDep = Math.sqrt(Math.max(1, muCentral * (2 / rMoon - 1 / aTrans)));
    const vInfDep = Math.abs(vMoonOrb - vTransDep);

    const rPark = vNorm(orbital.r);
    const vPark = vNorm(orbital.v);
    const vEsc = Math.sqrt(vInfDep * vInfDep + (2 * curParent.mu) / Math.max(1000, rPark));
    const dvDepartMps = Math.max(5, vEsc - vPark);

    const vAtPlanet = Math.sqrt(Math.max(1, muCentral * (2 / rCapM - 1 / aTrans)));
    const vCircPlanet = Math.sqrt(muCentral / rCapM);
    const dvCaptureMps = Math.abs(vAtPlanet - vCircPlanet);

    const tofDays = (Math.PI * Math.sqrt((aTrans * aTrans * aTrans) / muCentral)) / DAY_SEC;
    const moonSt = getBodyStateInParent(curParent.id, systemDay, star, gravMap);
    const r1 = moonSt.r;
    const pHat = vNormalize(r1);
    const arc: Vec3[] = [];
    const eT = (rMoon - rCapM) / (rMoon + rCapM);
    const pParam = aTrans * (1 - eT * eT);
    const qHat = vNormalize(vCross(PROGRADE_ECL_NORMAL, pHat));
    for (let k = 0; k <= 48; k++) {
      const nu = Math.PI - (k / 48) * Math.PI;
      const rad = pParam / (1 + eT * Math.cos(nu));
      arc.push(vAdd(vScale(pHat, -rad * Math.cos(nu)), vScale(qHat, rad * Math.sin(nu))));
    }

    const totalDvMps = dvDepartMps + dvCaptureMps;
    const fuelDepartKg = computeTsiolkovskyFuelKg(wetKg, dvDepartMps, eng.veMps);
    const fuelCaptureKg = computeTsiolkovskyFuelKg(wetKg - fuelDepartKg, dvCaptureMps, eng.veMps);

    return {
      valid: true,
      targetBodyId,
      targetBodyName: rawTarget.name,
      legTargetId,
      centralBodyId,
      aggressiveness,
      capturePeKm,
      captureIncDeg,
      engineMode,
      waitDays: 0,
      tofDays,
      departDay: systemDay,
      arriveDay: systemDay + tofDays,
      dvDepartMps,
      dvCaptureMps,
      totalDvMps,
      burnDepartSec: computeBurnDurationSec(wetKg, dvDepartMps, eng.thrustN, eng.veMps),
      burnCaptureSec: computeBurnDurationSec(wetKg - fuelDepartKg, dvCaptureMps, eng.thrustN, eng.veMps),
      fuelDepartKg,
      fuelCaptureKg,
      totalFuelKg: fuelDepartKg + fuelCaptureKg,
      departDvVec: vScale(vNormalize(orbital.v), dvDepartMps),
      transferArcPoints: arc,
      interceptPos: v3(0, 0, 0),
      isMoonTransfer: true,
      viaParentPlanetName: null,
    };
  }

  // Special case: Target is the Host Star itself (e.g. Sol)
  if (legTargetId === starBody.id) {
    const depState =
      orbital.parentId === starBody.id
        ? { r: orbital.r, v: orbital.v }
        : getBodyHelioStateSI(orbital.parentId, systemDay, star, gravMap);
    const r1Mag = vNorm(depState.r);
    const rPeriStar = Math.max(starBody ? centralInfo.radiusM * 2.2 : R_SUN_M * 2.2, rCapM);
    const aHoh = 0.5 * (r1Mag + rPeriStar);
    const tofHohDays = (Math.PI * Math.sqrt((aHoh * aHoh * aHoh) / muCentral)) / DAY_SEC;
    const tofDays = clampNum(tofHohDays * (1 - 0.72 * aggressiveness), 1.0, tofHohDays);

    const vCirc1 = Math.sqrt(muCentral / r1Mag);
    const vTrans1 = Math.sqrt(Math.max(1, muCentral * (2 / r1Mag - 1 / aHoh)));
    const vInfDep = Math.abs(vCirc1 - vTrans1) * (1 + aggressiveness * 0.8);

    let dvDepartMps = vInfDep;
    if (orbital.parentId !== starBody.id) {
      const rPark = vNorm(orbital.r);
      const vPark = vNorm(orbital.v);
      dvDepartMps = Math.max(
        5,
        Math.sqrt(vInfDep * vInfDep + (2 * curParent.mu) / Math.max(1000, rPark)) - vPark
      );
    }

    const vAtStar = Math.sqrt(Math.max(1, muCentral * (2 / rPeriStar - 1 / aHoh)));
    const vCircStar = Math.sqrt(muCentral / rPeriStar);
    const dvCaptureMps = Math.abs(vAtStar - vCircStar);

    const pHat = vNormalize(vScale(depState.r, -1));
    const qHat = vNormalize(vCross(PROGRADE_ECL_NORMAL, pHat));
    const eT = (r1Mag - rPeriStar) / (r1Mag + rPeriStar);
    const pParam = aHoh * (1 - eT * eT);
    const arc: Vec3[] = [];
    for (let k = 0; k <= 48; k++) {
      const nu = Math.PI - (k / 48) * Math.PI;
      const rad = pParam / (1 + eT * Math.cos(nu));
      arc.push(vAdd(vScale(pHat, rad * Math.cos(nu)), vScale(qHat, rad * Math.sin(nu))));
    }

    const totalDvMps = dvDepartMps + dvCaptureMps;
    const fuelDepartKg = computeTsiolkovskyFuelKg(wetKg, dvDepartMps, eng.veMps);
    const fuelCaptureKg = computeTsiolkovskyFuelKg(wetKg - fuelDepartKg, dvCaptureMps, eng.veMps);

    return {
      valid: true,
      targetBodyId,
      targetBodyName: rawTarget.name,
      legTargetId,
      centralBodyId,
      aggressiveness,
      capturePeKm,
      captureIncDeg,
      engineMode,
      waitDays: 0,
      tofDays,
      departDay: systemDay,
      arriveDay: systemDay + tofDays,
      dvDepartMps,
      dvCaptureMps,
      totalDvMps,
      burnDepartSec: computeBurnDurationSec(wetKg, dvDepartMps, eng.thrustN, eng.veMps),
      burnCaptureSec: computeBurnDurationSec(wetKg - fuelDepartKg, dvCaptureMps, eng.thrustN, eng.veMps),
      fuelDepartKg,
      fuelCaptureKg,
      totalFuelKg: fuelDepartKg + fuelCaptureKg,
      departDvVec: vScale(vNormalize(orbital.v), dvDepartMps),
      transferArcPoints: arc,
      interceptPos: v3(0, 0, 0),
      isMoonTransfer: false,
      viaParentPlanetName: null,
    };
  }

  // General Patched-Conics Transfer (Planet <-> Planet OR Planet -> Moon)
  const getCentralPosVel = (id: string, day: number): { r: Vec3; v: Vec3 } => {
    if (centralBodyId === starBody.id) {
      return getBodyHelioStateSI(id, day, star, gravMap);
    }
    return getBodyStateInParent(id, day, star, gravMap);
  };

  const depCur =
    orbital.parentId === centralBodyId
      ? { r: orbital.r, v: orbital.v }
      : getCentralPosVel(orbital.parentId, systemDay);
  const tgtCur = getCentralPosVel(legTargetId, systemDay);

  const r1Mag = Math.max(1e5, vNorm(depCur.r));
  const r2Mag = Math.max(1e5, vNorm(tgtCur.r));
  const aHoh = 0.5 * (r1Mag + r2Mag);
  const tofHohSec = Math.PI * Math.sqrt((aHoh * aHoh * aHoh) / muCentral);
  const tofHohDays = tofHohSec / DAY_SEC;

  // Phase window computation for Hohmann baseline
  const omega1 = Math.sqrt(muCentral / Math.pow(r1Mag, 3)); // rad/s
  const omega2 = Math.sqrt(muCentral / Math.pow(r2Mag, 3)); // rad/s
  const theta1 = Math.atan2(depCur.r.z, depCur.r.x);
  const theta2 = Math.atan2(tgtCur.r.z, tgtCur.r.x);
  const phiCur = wrapTwoPi(theta2 - theta1);
  const phiReq = wrapTwoPi(Math.PI - omega2 * tofHohSec);

  let waitDaysHoh = 0;
  const omegaRel = omega2 - omega1;
  if (Math.abs(omegaRel) > 1e-11) {
    let dPhi = wrapTwoPi(phiReq - phiCur);
    if (omegaRel < 0) {
      dPhi = wrapTwoPi(phiCur - phiReq);
    }
    waitDaysHoh = dPhi / (Math.abs(omegaRel) * DAY_SEC);
    // Cap wait to 1.5 synodic periods or 900 days
    waitDaysHoh = Math.min(waitDaysHoh, 900);
  }

  // Aggressiveness slider: 0 -> Hohmann phase window & Hohmann TOF; 1 -> Immediate departure & Fast transfer
  const waitDays = waitDaysHoh * Math.pow(1 - aggressiveness, 1.8);
  const minTofDays = Math.max(
    isMoonTransfer ? 0.25 : 4.0,
    tofHohDays * (engineMode === 'LIQUID' ? 0.14 : 0.22)
  );
  const targetTofDays = clampNum(
    tofHohDays * (1 - 0.80 * Math.pow(aggressiveness, 0.9)),
    minTofDays,
    tofHohDays * 1.15
  );

  const departDay = systemDay + waitDays;
  const depAtDep =
    orbital.parentId === centralBodyId
      ? universalKeplerPropagate(orbital.r, orbital.v, waitDays * DAY_SEC, muCentral)
      : getCentralPosVel(orbital.parentId, departDay);

  // Evaluate candidate TOFs to avoid 180-deg polar ridges, Sun-diving arcs, and impossible low-thrust burns
  const candSet = new Set<number>();
  const spanMin = Math.max(minTofDays, targetTofDays * 0.72);
  const spanMax = Math.max(
    spanMin + 1,
    Math.min(tofHohDays * 1.4, Math.max(targetTofDays * 1.85, tofHohDays * 0.95))
  );
  const nCands = 11;
  for (let i = 0; i < nCands; i++) {
    const frac = i / (nCands - 1);
    candSet.add(spanMin + frac * (spanMax - spanMin));
  }
  candSet.add(targetTofDays);
  if (aggressiveness < 0.15) candSet.add(tofHohDays);

  const vCircRef = Math.sqrt(muCentral / r1Mag);
  const timeWeightMpsPerDay =
    aggressiveness <= 0.02
      ? 0
      : (vCircRef * 1.25 * Math.pow(aggressiveness, 1.35)) / Math.max(1, tofHohDays);
  const minSafePeriM = Math.max(
    centralInfo.radiusM * 3.0,
    Math.min(r1Mag, r2Mag) * 0.25
  );

  let bestScore = Infinity;
  let bestTofDays = targetTofDays;
  let bestArriveDay = departDay + targetTofDays;
  let bestTgtAtArr = getCentralPosVel(legTargetId, bestArriveDay);
  let bestLambert = solveLambert(depAtDep.r, bestTgtAtArr.r, targetTofDays * DAY_SEC, muCentral);
  let bestDvDepart = 0;
  let bestDvCapture = 0;
  let bestBurnDepSec = 0;
  let bestBurnCapSec = 0;
  let bestFuelDepKg = 0;
  let bestFuelCapKg = 0;
  let bestDepartDvVec = v3(0, 0, 0);

  for (const candTof of candSet) {
    const arrDay = departDay + candTof;
    const tgtArr = getCentralPosVel(legTargetId, arrDay);
    const lam = solveLambert(depAtDep.r, tgtArr.r, candTof * DAY_SEC, muCentral);
    if (vNorm(lam.v1) < 1 || !Number.isFinite(vNorm(lam.v1))) continue;

    const vInfDepVec = vSub(lam.v1, depAtDep.v);
    const vInfArrVec = vSub(lam.v2, tgtArr.v);
    const vInfDep = vNorm(vInfDepVec);
    const vInfArr = vNorm(vInfArrVec);

    let dvDep = vInfDep;
    let depVec = vInfDepVec;
    if (orbital.parentId !== centralBodyId) {
      const rPark = Math.max(curParent.radiusM * 1.05, vNorm(orbital.r));
      const vPark = vNorm(orbital.v);
      const vEsc = Math.sqrt(vInfDep * vInfDep + (2 * curParent.mu) / rPark);
      dvDep = Math.max(5, vEsc - vPark);
      depVec = vScale(vNormalize(orbital.v), dvDep);
    }

    const vHypPe = Math.sqrt(vInfArr * vInfArr + (2 * legTarget.mu) / rCapM);
    const vCapOrb = Math.sqrt(legTarget.mu / rCapM);
    const dvCap = Math.max(0, vHypPe - vCapOrb);
    const totalDv = dvDep + dvCap;

    const fDepKg = computeTsiolkovskyFuelKg(wetKg, dvDep, eng.veMps);
    const fCapKg = computeTsiolkovskyFuelKg(Math.max(1000, wetKg - fDepKg), dvCap, eng.veMps);
    const bDepSec = computeBurnDurationSec(wetKg, dvDep, eng.thrustN, eng.veMps);
    const bCapSec = computeBurnDurationSec(Math.max(1000, wetKg - fDepKg), dvCap, eng.thrustN, eng.veMps);

    const elLam = stateToKeplerElements(depAtDep.r, lam.v1, muCentral, centralInfo.radiusM);
    let penalty = 0;
    if (!Number.isFinite(elLam.rPe) || elLam.rPe < minSafePeriM) {
      penalty += 80_000;
    }
    if (elLam.e > 1.25) {
      // Strongly discourage wild hyperbolic solar escapes unless fast high-aggressiveness requested
      penalty += (elLam.e - 1.25) * 45_000 * (1.2 - aggressiveness);
    }
    // Check burn feasibility vs transfer duration
    if (bDepSec + bCapSec > candTof * DAY_SEC * 0.55) {
      penalty += 60_000;
    }
    // Slight preference for staying close to target aggressiveness TOF if delta-v is sane
    const score = totalDv + timeWeightMpsPerDay * candTof + penalty;

    if (score < bestScore) {
      bestScore = score;
      bestTofDays = candTof;
      bestArriveDay = arrDay;
      bestTgtAtArr = tgtArr;
      bestLambert = lam;
      bestDvDepart = dvDep;
      bestDvCapture = dvCap;
      bestBurnDepSec = bDepSec;
      bestBurnCapSec = bCapSec;
      bestFuelDepKg = fDepKg;
      bestFuelCapKg = fCapKg;
      bestDepartDvVec = depVec;
    }
  }

  const totalDvMps = bestDvDepart + bestDvCapture;

  // Sample transfer conic arc from depAtDep.r with bestLambert.v1 over bestTofDays
  const arc: Vec3[] = [];
  const arcSteps = 56;
  for (let k = 0; k <= arcSteps; k++) {
    const dtS = (k / arcSteps) * bestTofDays * DAY_SEC;
    const st = universalKeplerPropagate(depAtDep.r, bestLambert.v1, dtS, muCentral);
    arc.push(st.r);
  }

  return {
    valid: true,
    targetBodyId,
    targetBodyName: rawTarget.name,
    legTargetId,
    centralBodyId,
    aggressiveness,
    capturePeKm,
    captureIncDeg,
    engineMode,
    waitDays,
    tofDays: bestTofDays,
    departDay,
    arriveDay: bestArriveDay,
    dvDepartMps: bestDvDepart,
    dvCaptureMps: bestDvCapture,
    totalDvMps,
    burnDepartSec: bestBurnDepSec,
    burnCaptureSec: bestBurnCapSec,
    fuelDepartKg: bestFuelDepKg,
    fuelCaptureKg: bestFuelCapKg,
    totalFuelKg: bestFuelDepKg + bestFuelCapKg,
    departDvVec: bestDepartDvVec,
    transferArcPoints: arc,
    interceptPos: bestTgtAtArr.r,
    isMoonTransfer,
    viaParentPlanetName,
  };
}

// --- Full Orbital Simulation & Autopilot Step ---

export interface OrbitalStepResult {
  orbital: OrbitalShipState;
  lh2SpentT: number;
  ionSpentT: number;
  newBodyId: string | null;
  newOrbitRegime: OrbitRegime | null;
  recommendedTimeSpeed: number | null;
  logMessages: { category: 'NAV' | 'ALERT'; message: string }[];
  arrivedAtBodyName: string | null;
  burnedOutFuel: EngineMode | null;
}

/** Computes target hyperbolic aimpoint offset vector at arrival so ship hits target periapsis `rCapM` at `incRad`. */
function computeImpactOffsetVec(
  vInfArr: Vec3,
  muTarget: number,
  rCapM: number,
  incRad: number
): Vec3 {
  const vInfMag = Math.max(10, vNorm(vInfArr));
  const vHat = vScale(vInfArr, 1 / vInfMag);
  const bMag = rCapM * Math.sqrt(1 + (2 * muTarget) / (rCapM * vInfMag * vInfMag));

  // Choose an orbital angular momentum axis hHat perpendicular to vHat with desired inclination
  const hCand = computeTargetHForPlane(vHat, PROGRADE_ECL_NORMAL, incRad) ?? PROGRADE_ECL_NORMAL;
  const sideHat = vNormalize(vCross(vHat, hCand));
  return vScale(sideHat, bMag);
}

/** Computes exact analytical outgoing hyperbolic excess velocity vector v_inf from (r, v) around mu. */
function computeHyperbolicVInf(
  r: Vec3,
  v: Vec3,
  mu: number
): { valid: boolean; vInfVec: Vec3; vInfMag: number; e: number } {
  const rMag = Math.max(1.0, vNorm(r));
  const vSq = vNormSq(v);
  const specE = 0.5 * vSq - mu / rMag;
  const rdotv = vDot(r, v);
  const eVec = vScale(
    vSub(vScale(r, vSq - mu / rMag), vScale(v, rdotv)),
    1.0 / mu
  );
  const e = vNorm(eVec);
  if (specE <= 0 || e <= 1.0005) {
    return { valid: false, vInfVec: v3(0, 0, 0), vInfMag: 0, e };
  }
  const vInfMag = Math.sqrt(2.0 * specE);
  const hVec = vCross(r, v);
  const hHat = vNormalize(hVec, PROGRADE_ECL_NORMAL);
  const pHat = vScale(eVec, 1.0 / e);
  const qHat = vNormalize(vCross(hHat, pHat));
  const cosNuInf = clampNum(-1.0 / e, -1, 1);
  const sinNuInf = Math.sqrt(Math.max(0, 1.0 - cosNuInf * cosNuInf));
  const dirInf = vNormalize(vAdd(vScale(pHat, cosNuInf), vScale(qHat, sinNuInf)));
  return { valid: true, vInfVec: vScale(dirInf, vInfMag), vInfMag, e };
}

/** Computes responsive, curvature-safe autoWarp speed (days/s) for burns so long Ion burns finish in ~4-10 real seconds. */
function computeAutoWarpBurnSpeed(
  remBurnSec: number,
  curOrb: OrbitalShipState,
  pInfo: BodyGravityInfo
): number {
  if (remBurnSec <= 5) return 1 / 86400;
  if (remBurnSec <= 35) return clampNum(remBurnSec / 4, 1, 12) / DAY_SEC;

  const targetDaysPerSec = (remBurnSec / 4.5) / DAY_SEC;
  if (pInfo.parentId !== null) {
    // Inside planet/moon SOI: cap warp relative to local orbital time scale r/v
    const orbScaleSec = Math.max(60, vNorm(curOrb.r) / Math.max(100, vNorm(curOrb.v)));
    const maxDaysPerSec = clampNum((orbScaleSec * 0.45) / 0.04 / DAY_SEC, 1 / 720, 1 / 12);
    return clampNum(targetDaysPerSec, 1 / 86400, maxDaysPerSec);
  }
  // In central star SOI: allow up to 3 d/s for multi-day deep-space Ion burns
  return clampNum(targetDaysPerSec, 1 / 86400, 3.0);
}

/** Picks a well-conditioned Lambert intercept solution and avoids collapsed/singular TOFs or 359-deg wraparound in MCC_BURN. */
function computeSafeMccLambert(
  curPos: Vec3,
  curVel: Vec3,
  curDay: number,
  ap: AutopilotProgram,
  legTarget: BodyGravityInfo,
  centralId: string,
  starBodyId: string,
  centralInfo: BodyGravityInfo,
  isLocalMoonLeg: boolean,
  star: StarNode,
  gravMap: Map<string, BodyGravityInfo>
): { lam: { v1: Vec3; v2: Vec3 }; aimPoint: Vec3; remTofSec: number } {
  const getCentralSt = (day: number) =>
    centralId === starBodyId
      ? getBodyHelioStateSI(legTarget.id, day, star, gravMap)
      : getBodyStateInParent(legTarget.id, day, star, gravMap);

  const tgtNow = getCentralSt(curDay);
  const distToTgt = vNorm(vSub(tgtNow.r, curPos));
  const rCurMag = Math.max(1e6, vNorm(curPos));
  const vRef = Math.sqrt(centralInfo.mu / rCurMag);
  const orbPeriodDays = (2 * Math.PI * Math.sqrt(Math.pow(rCurMag, 3) / centralInfo.mu)) / DAY_SEC;

  // For short terminal approaches (< 15 SOI radii), allow short hours-to-days intercept; otherwise keep sane TOF
  const isCloseApproach = legTarget.id !== centralId && Number.isFinite(legTarget.rSoi) && distToTgt < legTarget.rSoi * 15;
  const minSaneTofDays = isCloseApproach
    ? clampNum((distToTgt / Math.max(2000, vRef * 0.25)) / DAY_SEC, 0.04, 15)
    : clampNum(
        ((distToTgt / Math.max(1500, vRef)) / DAY_SEC) * 0.45,
        isLocalMoonLeg ? 0.08 : 2.5,
        1200
      );

  const evalCandidate = (cDay: number) => {
    const tofDays = cDay - curDay;
    const tofSec = tofDays * DAY_SEC;
    const tSt = getCentralSt(cDay);
    const c12 = vCross(curPos, tSt.r);
    const cosDNu = clampNum(vDot(curPos, tSt.r) / (rCurMag * Math.max(1, vNorm(tSt.r))), -1, 1);
    let dNu = Math.acos(cosDNu);
    if (vDot(c12, PROGRADE_ECL_NORMAL) < 0) dNu = Math.PI * 2 - dNu;

    // Reject 330..360 deg wraparound solutions with short TOF (ship slightly ahead of target trying to loop around Sun!)
    if (dNu > Math.PI * 1.8 && tofDays < orbPeriodDays * 0.65) {
      return null;
    }

    const lamC = solveLambert(curPos, tSt.r, tofSec, centralInfo.mu);
    const dvC = vNorm(vSub(lamC.v1, curVel));
    const elC = stateToKeplerElements(curPos, lamC.v1, centralInfo.mu, centralInfo.radiusM);
    let pen = 0;
    if (!Number.isFinite(elC.rPe) || elC.rPe < centralInfo.radiusM * 2.5) pen += 150_000;
    if (elC.e > 1.6) pen += (elC.e - 1.6) * 50_000;
    return { cDay, tofSec, tSt, lamC, dvC, score: dvC + pen };
  };

  let arrDay = ap.arrivalDay;
  let chosen =
    arrDay > curDay + Math.max(0.03, minSaneTofDays * 0.6) ? evalCandidate(arrDay) : null;

  if (!chosen || chosen.score > Math.max(12_000, vRef * 0.75)) {
    const candsDays = isCloseApproach
      ? [0.15, 0.4, 1.0, 2.5, 6.0, 14.0, 30.0, 60.0]
      : [
          minSaneTofDays * 0.9,
          minSaneTofDays * 1.4,
          minSaneTofDays * 2.2,
          minSaneTofDays * 3.5,
          orbPeriodDays * 0.35,
          orbPeriodDays * 0.6,
        ];
    if (arrDay > curDay + 0.2) {
      candsDays.push((arrDay - curDay) * 1.08, (arrDay - curDay) * 0.92, (arrDay - curDay) * 1.25);
    }
    let bestCand = chosen;
    for (const dtD of candsDays) {
      if (dtD < (isLocalMoonLeg ? 0.03 : 0.08)) continue;
      const res = evalCandidate(curDay + dtD);
      if (res && (!bestCand || res.score < bestCand.score)) {
        bestCand = res;
      }
    }
    if (bestCand) {
      chosen = bestCand;
      arrDay = bestCand.cDay;
      ap.arrivalDay = arrDay;
    }
  }

  // Fallback terminal relative rendezvous if target is very close and slightly behind in angle
  if (!chosen) {
    const dtTermDays = clampNum(distToTgt / Math.max(1500, vRef * 0.25) / DAY_SEC, 0.08, 10);
    arrDay = curDay + dtTermDays;
    ap.arrivalDay = arrDay;
    const tSt = getCentralSt(arrDay);
    const dtSec = dtTermDays * DAY_SEC;
    const vDes = vAdd(tSt.v, vScale(vSub(tSt.r, curPos), 1 / dtSec));
    return { lam: { v1: vDes, v2: tSt.v }, aimPoint: tSt.r, remTofSec: dtSec };
  }

  const remTofSec = chosen.tofSec;
  const tgtArr = chosen.tSt;
  const lamRough = chosen.lamC;
  const roughDv = chosen.dvC;

  const vInfArr = vSub(lamRough.v2, tgtArr.v);
  const rCapM = legTarget.radiusM + ap.targetPeKm * 1000;
  const incRad = (ap.targetIncDeg * Math.PI) / 180;
  const offsetVec =
    legTarget.id !== centralId && distToTgt > legTarget.rSoi * 2.5
      ? computeImpactOffsetVec(vInfArr, legTarget.mu, rCapM, incRad)
      : v3(0, 0, 0);
  const aimPoint = vAdd(tgtArr.r, offsetVec);
  const lam = solveLambert(curPos, aimPoint, remTofSec, centralInfo.mu);

  // Guard if aiming offset caused a singular flip
  if (vNorm(vSub(lam.v1, curVel)) > roughDv * 1.6 + 500) {
    return { lam: lamRough, aimPoint: tgtArr.r, remTofSec };
  }
  return { lam, aimPoint, remTofSec };
}

/**
 * Advances orbital physics by `deltaDays` (Float64 SI):
 * - Runs Autopilot state machine (if controlMode === 'AUTOPILOT')
 * - Runs SAS attitude slewing (in MANUAL or AUTOPILOT)
 * - Uses analytical Universal Variable Kepler propagation when throttle === 0 (zero drift up to 100 d/s!)
 * - Uses adaptive Velocity Verlet integration + Tsiolkovsky propellant consumption when throttle > 0
 * - Detects and executes Patched-Conics SOI transitions accurately even at high time warp.
 */
export function stepOrbitalSimulation(
  state: GameState,
  deltaDays: number,
  star: StarNode,
  system: StarSystemData,
  gravMap: Map<string, BodyGravityInfo>,
  driveSpecs: DriveSpecs,
  mass: ShipMassBreakdown
): OrbitalStepResult {
  const logMessages: { category: 'NAV' | 'ALERT'; message: string }[] = [];
  let orbital = state.orbital;
  if (!orbital) {
    orbital = createInitialOrbitalState(
      star,
      system,
      state.currentBodyId,
      state.orbitRegime,
      state.systemDay
    );
  }

  const dtTotalSec = Math.max(0, deltaDays * DAY_SEC);
  if (dtTotalSec <= 0 || state.orbitRegime === 'SURFACE') {
    return {
      orbital,
      lh2SpentT: 0,
      ionSpentT: 0,
      newBodyId: null,
      newOrbitRegime: null,
      recommendedTimeSpeed: null,
      logMessages,
      arrivedAtBodyName: null,
      burnedOutFuel: null,
    };
  }

  const ionFuelMult = driveSpecs.ionFuelMult ?? 1.0;

  let curLh2T = state.resources.lh2Lox;
  let curIonT = state.resources.ionFuel;
  let lh2SpentT = 0;
  let ionSpentT = 0;
  let burnedOutFuel: EngineMode | null = null;
  let arrivedAtBodyName: string | null = null;
  let recommendedTimeSpeed: number | null = null;
  let curDay = state.systemDay;

  let curOrb: OrbitalShipState = {
    ...orbital,
    r: { ...orbital.r },
    v: { ...orbital.v },
    attitude: vNormalize(orbital.attitude),
    autopilot: orbital.autopilot ? { ...orbital.autopilot } : null,
  };

  // Determine number of curvature-safe & SOI-safe simulation substeps
  const starBody = system.bodies.find((b) => b.kind === 'STAR') || system.bodies[0];
  const parentInfo = gravMap.get(curOrb.parentId);
  const rMagInit = vNorm(curOrb.r);
  const vMagInit = vNorm(curOrb.v);
  const orbTimeScaleInit = Math.max(20, rMagInit / Math.max(100, vMagInit));

  let substeps = 1;
  const apInit = curOrb.autopilot;
  const isBurnPhase = Boolean(
    curOrb.throttle > 0 ||
      (apInit &&
        (apInit.phase.includes('BURN') ||
          apInit.phase === 'CAPTURE_WAIT' ||
          apInit.phase === 'WAIT_NODE' ||
          apInit.phase === 'WAIT_NODE_2'))
  );

  if (isBurnPhase) {
    const insidePlanet = parentInfo?.parentId !== null;
    const maxDtPerSubstep = insidePlanet
      ? Math.max(2.0, orbTimeScaleInit * 0.025)
      : Math.max(30.0, orbTimeScaleInit * 0.015);
    const maxCap = insidePlanet ? 1536 : 384;
    substeps = Math.max(1, Math.min(maxCap, Math.ceil(dtTotalSec / maxDtPerSubstep)));
  } else if (dtTotalSec > 5) {
    // Subdivide coasting when near SOI edge or approaching target arrival so we never tunnel past a planet SOI
    let targetSoiGuardDt = Infinity;
    if (apInit?.kind === 'INTERPLANETARY') {
      const rawTgt = gravMap.get(apInit.targetBodyId);
      const legTgtId =
        rawTgt?.parentId &&
        rawTgt.parentId !== starBody.id &&
        rawTgt.parentId !== apInit.departureParentId &&
        curOrb.parentId !== rawTgt.parentId
          ? rawTgt.parentId
          : apInit.targetBodyId;
      const legTgt = gravMap.get(legTgtId);
      if (legTgt && Number.isFinite(legTgt.rSoi)) {
        const nearArrival = Math.abs(apInit.arrivalDay - curDay) < Math.max(3.0, deltaDays * 3);
        if (nearArrival) {
          targetSoiGuardDt = Math.max(15, (legTgt.rSoi * 0.22) / Math.max(2500, vMagInit * 1.6));
        }
      }
    }

    if (Number.isFinite(targetSoiGuardDt)) {
      substeps = Math.max(8, Math.min(384, Math.ceil(dtTotalSec / targetSoiGuardDt)));
    } else if (dtTotalSec > orbTimeScaleInit * 0.15) {
      substeps = Math.max(1, Math.min(64, Math.ceil(dtTotalSec / Math.max(45, orbTimeScaleInit * 0.12))));
    }
  }

  const dtStep = dtTotalSec / substeps;

  for (let s = 0; s < substeps; s++) {
    const pInfo = gravMap.get(curOrb.parentId);
    if (!pInfo) break;
    const mu = pInfo.mu;
    const wetMassKg = Math.max(50_000, (mass.effectiveDryMassT + curLh2T + curIonT) * 1000.0);
    const eng = getInSystemEngineSpecs(
      curOrb.engineMode,
      driveSpecs,
      state.modules,
      mass,
      ionFuelMult
    );
    let maxBurnDtThisStep = dtStep;
    let completeActionAfterStep: (() => void) | null = null;

    // --- 1. Autopilot Guidance Logic ---
    if (curOrb.controlMode === 'AUTOPILOT' && curOrb.autopilot) {
      const ap = curOrb.autopilot;
      curOrb.engineMode = ap.engineMode;

      if (ap.kind === 'ORBIT_ADJUST') {
        const el = stateToKeplerElements(curOrb.r, curOrb.v, mu, pInfo.radiusM);
        const rPeTgt = pInfo.radiusM + ap.targetPeKm * 1000;
        const rApTgt = pInfo.radiusM + ap.targetApKm * 1000;
        const incTgtRad = (ap.targetIncDeg * Math.PI) / 180;

        const finishBurn1 = () => {
          const elNow = stateToKeplerElements(curOrb.r, curOrb.v, mu, pInfo.radiusM);
          curOrb.throttle = 0;
          const peErr = Math.abs(elNow.rPe - rPeTgt) / rPeTgt;
          const apErr = Number.isFinite(elNow.rAp) ? Math.abs(elNow.rAp - rApTgt) / rApTgt : 1;
          const incErr = Math.abs(elNow.iRad - incTgtRad);
          if (peErr < 0.02 && apErr < 0.02 && incErr < 0.03) {
            curOrb.autopilot = null;
            curOrb.controlMode = 'MANUAL';
            curOrb.sasMode = 'PROGRADE';
            recommendedTimeSpeed = 1 / 1440;
            logMessages.push({
              category: 'NAV',
              message: `Орбита вокруг ${pInfo.name} скорректирована (Pe ${elNow.altPeKm.toFixed(0)} км · Ap ${elNow.altApKm.toFixed(0)} км · Inc ${((elNow.iRad * 180) / Math.PI).toFixed(1)}°).`,
            });
          } else {
            const rCur = vNorm(curOrb.r);
            const rOpp =
              rCur > rApTgt ? rPeTgt : rCur < rPeTgt ? rApTgt : Math.abs(rCur - rApTgt) >= Math.abs(rCur - rPeTgt) ? rApTgt : rPeTgt;
            let wait2Sec = rOpp >= rCur ? elNow.timeToApSec : elNow.timeToPeSec;
            if (!Number.isFinite(wait2Sec) || (Number.isFinite(elNow.periodSec) && wait2Sec < elNow.periodSec * 0.12)) {
              wait2Sec = Math.max(elNow.timeToPeSec, elNow.timeToApSec);
            }
            if (!Number.isFinite(wait2Sec)) wait2Sec = 10;

            // Center Burn 2 around the target apsis so long low-thrust Ion burns stay symmetric!
            const aFinal = 0.5 * (rPeTgt + rApTgt);
            const vAtOppCur = Number.isFinite(elNow.a) && elNow.a > 0 ? Math.sqrt(Math.max(1, mu * (2 / rOpp - 1 / elNow.a))) : vNorm(curOrb.v);
            const vAtOppFin = Math.sqrt(Math.max(1, mu * (2 / rOpp - 1 / aFinal)));
            const estDv2 = Math.abs(vAtOppFin - vAtOppCur);
            const estBurn2Sec = computeBurnDurationSec(wetMassKg, estDv2, eng.thrustN, eng.veMps);
            const lead2Sec = Math.min(wait2Sec * 0.45, estBurn2Sec * 0.5);
            wait2Sec = Math.max(0, wait2Sec - lead2Sec);

            ap.phase = wait2Sec <= 2 ? 'BURN_2' : 'WAIT_NODE_2';
            ap.nextBurnDay = curDay + wait2Sec / DAY_SEC;
            ap.statusLabel = wait2Sec <= 2 ? 'Импульс 2: выход на заданную орбиту' : 'Переход к апсиде для скругления (Импульс 2)';
            if (ap.autoWarp && wait2Sec > 10) {
              recommendedTimeSpeed = clampNum(wait2Sec / 1.8 / DAY_SEC, 1 / 86400, 10);
            }
          }
        };

        const finishBurn2 = () => {
          const elDone = stateToKeplerElements(curOrb.r, curOrb.v, mu, pInfo.radiusM);
          curOrb.throttle = 0;
          // If orbit became unbound or too eccentric, drop into capture braking / trim instead of exiting DONE
          if (!Number.isFinite(elDone.rAp) || elDone.e >= 0.88) {
            ap.kind = 'INTERPLANETARY';
            ap.phase = 'CAPTURE_BURN';
            ap.statusLabel = `Стабилизация захвата (${pInfo.name})`;
            return;
          }
          // Guard: if a very long low-thrust burn dragged Pe dangerously low or missed Pe by >20%, run trim pass at Ap
          const badPe = elDone.rPe < Math.max(pInfo.radiusM * 1.06, rPeTgt * 0.78);
          const badAp = elDone.rAp > rApTgt * 1.35;
          if (badPe || badAp) {
            const waitTrimSec = badPe && elDone.timeToApSec < elDone.periodSec * 0.9 ? elDone.timeToApSec : 0;
            ap.phase = waitTrimSec > 5 ? 'WAIT_NODE' : 'BURN_1';
            ap.nextBurnDay = curDay + waitTrimSec / DAY_SEC;
            ap.statusLabel = `Точная доводка орбиты (${pInfo.name})`;
            if (ap.autoWarp && waitTrimSec > 5) {
              recommendedTimeSpeed = clampNum(waitTrimSec / 1.8 / DAY_SEC, 1 / 86400, 10);
            }
            return;
          }
          curOrb.autopilot = null;
          curOrb.controlMode = 'MANUAL';
          curOrb.sasMode = 'PROGRADE';
          recommendedTimeSpeed = 1 / 1440;
          logMessages.push({
            category: 'NAV',
            message: `Выход на целевую орбиту ${pInfo.name} завершён: Pe ${elDone.altPeKm.toFixed(0)} км · Ap ${elDone.altApKm.toFixed(0)} км · Inc ${((elDone.iRad * 180) / Math.PI).toFixed(1)}°.`,
          });
        };

        if (ap.phase === 'WAIT_NODE') {
          const remWaitSec = (ap.nextBurnDay - curDay) * DAY_SEC;
          const desiredDir = vNormalize(ap.plannedDvVec, curOrb.v);
          curOrb.attitude = desiredDir;
          curOrb.throttle = 0;

          if (remWaitSec <= 2.0) {
            ap.phase = 'BURN_1';
            ap.statusLabel = 'Импульс 1: формирование орбиты';
            recommendedTimeSpeed = 1 / 1440;
          } else if (ap.autoWarp) {
            recommendedTimeSpeed = clampNum(remWaitSec / 1.8 / DAY_SEC, 1 / 86400, 10);
          }
        } else if (ap.phase === 'BURN_1') {
          const rMag = vNorm(curOrb.r);
          const rHat = vScale(curOrb.r, 1 / Math.max(1, rMag));
          const hCur = vNormalize(vCross(curOrb.r, curOrb.v), PROGRADE_ECL_NORMAL);
          const hTgt = computeTargetHForPlane(rHat, hCur, incTgtRad) ?? hCur;
          const tHat = vNormalize(vCross(hTgt, rHat));

          let rOppTgt = rApTgt;
          if (rMag > rApTgt) rOppTgt = rPeTgt;
          else if (rMag < rPeTgt) rOppTgt = rApTgt;
          else rOppTgt = Math.abs(rMag - rApTgt) >= Math.abs(rMag - rPeTgt) ? rApTgt : rPeTgt;

          const aTrans = 0.5 * (rMag + rOppTgt);
          const v1Mag = Math.sqrt(Math.max(1, mu * (2 / rMag - 1 / aTrans)));
          const v1Desired = vScale(tHat, v1Mag);
          const dvVec = vSub(v1Desired, curOrb.v);
          const dvRem = vNorm(dvVec);

          ap.plannedDvVec = dvVec;
          ap.remainingDvMps = dvRem;

          if (dvRem <= Math.max(0.5, eng.maxAccelMps2 * 0.25)) {
            finishBurn1();
          } else {
            curOrb.attitude = vNormalize(dvVec);
            const reqBurnSec = dvRem / Math.max(1e-4, eng.maxAccelMps2);
            curOrb.throttle = 1.0;
            maxBurnDtThisStep = Math.min(dtStep, reqBurnSec);
            if (reqBurnSec <= dtStep) {
              ap.remainingDvMps = 0;
              completeActionAfterStep = finishBurn1;
            }
            if (ap.autoWarp) {
              recommendedTimeSpeed = computeAutoWarpBurnSpeed(reqBurnSec, curOrb, pInfo);
            }
          }
        } else if (ap.phase === 'WAIT_NODE_2') {
          const remWaitSec = (ap.nextBurnDay - curDay) * DAY_SEC;
          curOrb.attitude = vNormalize(curOrb.v);
          curOrb.throttle = 0;
          if (remWaitSec <= 2.0) {
            ap.phase = 'BURN_2';
            ap.statusLabel = 'Импульс 2: выход на заданную орбиту';
            recommendedTimeSpeed = 1 / 1440;
          } else if (ap.autoWarp) {
            recommendedTimeSpeed = clampNum(remWaitSec / 1.8 / DAY_SEC, 1 / 86400, 10);
          }
        } else if (ap.phase === 'BURN_2') {
          const rMag = vNorm(curOrb.r);
          const rHat = vScale(curOrb.r, 1 / Math.max(1, rMag));
          const hCur = vNormalize(vCross(curOrb.r, curOrb.v), PROGRADE_ECL_NORMAL);
          const hTgt = computeTargetHForPlane(rHat, hCur, incTgtRad) ?? hCur;
          const tHat = vNormalize(vCross(hTgt, rHat));

          const aFinal = 0.5 * (rPeTgt + rApTgt);
          const vFinalMag = Math.sqrt(Math.max(1, mu * (2 / rMag - 1 / aFinal)));
          const vFinalDesired = vScale(tHat, vFinalMag);
          const dvVec = vSub(vFinalDesired, curOrb.v);
          const dvRem = vNorm(dvVec);

          ap.plannedDvVec = dvVec;
          ap.remainingDvMps = dvRem;

          if (dvRem <= Math.max(0.5, eng.maxAccelMps2 * 0.25)) {
            finishBurn2();
          } else {
            curOrb.attitude = vNormalize(dvVec);
            const reqBurnSec = dvRem / Math.max(1e-4, eng.maxAccelMps2);
            curOrb.throttle = 1.0;
            maxBurnDtThisStep = Math.min(dtStep, reqBurnSec);
            if (reqBurnSec <= dtStep) {
              ap.remainingDvMps = 0;
              completeActionAfterStep = finishBurn2;
            }
            if (ap.autoWarp) {
              recommendedTimeSpeed = computeAutoWarpBurnSpeed(reqBurnSec, curOrb, pInfo);
            }
          }
        }
      } else if (ap.kind === 'INTERPLANETARY') {
        const rawTgt = gravMap.get(ap.targetBodyId);
        const legTargetId =
          rawTgt?.parentId &&
          rawTgt.parentId !== starBody.id &&
          rawTgt.parentId !== ap.departureParentId &&
          curOrb.parentId !== rawTgt.parentId
            ? rawTgt.parentId
            : ap.targetBodyId;
        const legTarget = gravMap.get(legTargetId) || pInfo;
        const isLocalMoonLeg =
          (rawTgt?.parentId && rawTgt.parentId === ap.departureParentId) ||
          curOrb.parentId === legTarget.parentId;
        const centralId = isLocalMoonLeg && legTarget.parentId ? legTarget.parentId : starBody.id;
        const centralInfo = gravMap.get(centralId)!;

        // Guard: if in CAPTURE_WAIT or CAPTURE_BURN for a planet/moon, never execute outside target SOI
        if (
          (ap.phase === 'CAPTURE_WAIT' || ap.phase === 'CAPTURE_BURN') &&
          legTargetId !== centralId &&
          curOrb.parentId !== legTargetId
        ) {
          ap.phase = 'MCC_BURN';
          ap.statusLabel = `Повторное сближение с ${legTarget.name}`;
        }

        if (ap.phase === 'WAIT_WINDOW') {
          const remWaitSec = (ap.nextBurnDay - curDay) * DAY_SEC;
          curOrb.throttle = 0;
          curOrb.attitude = vNormalize(curOrb.v);
          if (remWaitSec <= 2.0) {
            ap.phase = 'EJECTION_BURN';
            ap.statusLabel = `Разгонный импульс к ${legTarget.name}`;
            recommendedTimeSpeed = 1 / 1440;
          } else if (ap.autoWarp) {
            recommendedTimeSpeed = clampNum(remWaitSec / 1.8 / DAY_SEC, 1 / 86400, 100);
          }
        } else if (ap.phase === 'EJECTION_BURN') {
          const remTofSec = Math.max(3600, (ap.arrivalDay - curDay) * DAY_SEC);

          if (curOrb.parentId === centralId) {
            // Already in central SOI -> run precision Lambert MCC!
            ap.departureParentId = centralId;
            ap.phase = 'MCC_BURN';
            ap.statusLabel = `Коррекция курса к ${legTarget.name}`;
          } else if (legTargetId === centralId) {
            // Moon -> Parent planet drop burn
            const rMoon = pInfo.orbitM;
            const rCap = legTarget.radiusM + ap.targetPeKm * 1000;
            const aTrans = 0.5 * (rMoon + rCap);
            const vMoonOrb = Math.sqrt(centralInfo.mu / rMoon);
            const vTransDep = Math.sqrt(Math.max(1, centralInfo.mu * (2 / rMoon - 1 / aTrans)));
            const vInfReq = Math.abs(vMoonOrb - vTransDep);
            const rPark = vNorm(curOrb.r);
            const vTarget = Math.sqrt(vInfReq * vInfReq + (2 * mu) / rPark);
            const dvRem = Math.max(0, vTarget - vNorm(curOrb.v));
            ap.remainingDvMps = dvRem;
            curOrb.attitude = vNormalize(curOrb.v);
            if (dvRem <= Math.max(1, eng.maxAccelMps2 * 0.25)) {
              curOrb.throttle = 0;
              ap.phase = 'COAST_CRUISE';
              ap.statusLabel = `Выход из SOI ${pInfo.name} → ${legTarget.name}`;
              recommendedTimeSpeed = 1;
            } else {
              const reqBurnSec = dvRem / Math.max(1e-4, eng.maxAccelMps2);
              curOrb.throttle = 1.0;
              maxBurnDtThisStep = Math.min(dtStep, reqBurnSec);
              if (ap.autoWarp) {
                recommendedTimeSpeed = computeAutoWarpBurnSpeed(reqBurnSec, curOrb, pInfo);
              }
            }
          } else {
            // Planet -> Planet/Star escape burn with hyperbolic asymptote alignment
            const depSt =
              centralId === starBody.id
                ? getBodyHelioStateSI(pInfo.id, curDay, star, gravMap)
                : getBodyStateInParent(pInfo.id, curDay, star, gravMap);
            const tgtSt =
              centralId === starBody.id
                ? getBodyHelioStateSI(legTargetId, Math.max(curDay + 0.5, ap.arrivalDay), star, gravMap)
                : getBodyStateInParent(legTargetId, Math.max(curDay + 0.1, ap.arrivalDay), star, gravMap);
            const lam = solveLambert(depSt.r, tgtSt.r, remTofSec, centralInfo.mu);
            const vInfTarget = vSub(lam.v1, depSt.v);
            const vInfReq = vNorm(vInfTarget);

            const hyp = computeHyperbolicVInf(curOrb.r, curOrb.v, mu);
            const rdotv = vDot(curOrb.r, curOrb.v);

            if (hyp.valid) {
              // Already on a hyperbola: steer asymptotic velocity vector directly onto vInfTarget!
              const dvInfVec = vSub(vInfTarget, hyp.vInfVec);
              const dvInfRem = vNorm(dvInfVec);
              ap.remainingDvMps = dvInfRem;

              if (dvInfRem <= Math.max(25, vInfReq * 0.03) && rdotv > 0) {
                curOrb.throttle = 0;
                ap.phase = 'COAST_CRUISE';
                ap.statusLabel = `Выход из грав. колодца ${pInfo.name} → ${legTarget.name}`;
                recommendedTimeSpeed = 1;
              } else {
                // Blend radial safety if low over planet surface
                let steerDir = vNormalize(dvInfVec);
                const rMagCur = vNorm(curOrb.r);
                if (rMagCur < pInfo.radiusM * 1.35) {
                  const rHat = vScale(curOrb.r, 1 / Math.max(1, rMagCur));
                  if (vDot(steerDir, rHat) < -0.2) {
                    steerDir = vNormalize(vAdd(steerDir, vScale(rHat, -vDot(steerDir, rHat) + 0.15)));
                  }
                }
                curOrb.attitude = steerDir;
                const reqBurnSec = dvInfRem / Math.max(1e-4, eng.maxAccelMps2);
                curOrb.throttle = 1.0;
                maxBurnDtThisStep = Math.min(dtStep, reqBurnSec);
                if (ap.autoWarp) {
                  recommendedTimeSpeed = computeAutoWarpBurnSpeed(reqBurnSec, curOrb, pInfo);
                }
              }
            } else {
              // Bound orbit: wait for optimal ejection phase around planet, then burn prograde/aligned
              const rPark = Math.max(pInfo.radiusM * 1.05, vNorm(curOrb.r));
              const vCur = vNorm(curOrb.v);
              const vEscTarget = Math.sqrt(vInfReq * vInfReq + (2 * mu) / rPark);
              const dvRem = Math.max(10, vEscTarget - vCur);
              ap.remainingDvMps = dvRem;

              const el = stateToKeplerElements(curOrb.r, curOrb.v, mu, pInfo.radiusM);
              const hHat = vNormalize(el.hVec, PROGRADE_ECL_NORMAL);
              const vInfPlane = vSub(vInfTarget, vScale(hHat, vDot(vInfTarget, hHat)));
              const burnEstSec = computeBurnDurationSec(wetMassKg, dvRem, eng.thrustN, eng.veMps);

              let shouldCoastToAngle = false;
              let waitWarpSpeed: number | null = null;
              let thrustDir = vNormalize(curOrb.v);

              if (vNorm(vInfPlane) > 10 && Number.isFinite(el.periodSec)) {
                const uInf = vNormalize(vInfPlane);
                const eHypTarget = 1 + (rPark * vInfReq * vInfReq) / mu;
                const alphaTurn = Math.asin(clampNum(1 / Math.max(1.01, eHypTarget), -1, 1));
                const idealVelAtAsympStart = vRotateAroundAxis(uInf, hHat, -alphaTurn);
                const vHat = vNormalize(curOrb.v);

                if (el.e < 0.45 && burnEstSec < el.periodSec * 0.48) {
                  // Single-burn ejection: center burn around optimal departure phase
                  const halfSweep = Math.min(1.4, 0.5 * (vCur / rPark) * burnEstSec);
                  const idealStart = vRotateAroundAxis(idealVelAtAsympStart, hHat, -halfSweep);
                  const cosErr = vDot(vHat, idealStart);
                  if (cosErr < Math.cos(0.24)) {
                    shouldCoastToAngle = true;
                    // Compute positive orbital angle ahead until idealStart
                    const crossH = vDot(vCross(vHat, idealStart), hHat);
                    let angErr = Math.acos(clampNum(cosErr, -1, 1));
                    if (crossH < 0) angErr = Math.PI * 2 - angErr;
                    const etaSec = (angErr / (Math.PI * 2)) * el.periodSec;
                    waitWarpSpeed = clampNum(etaSec / 2.5 / DAY_SEC, 1 / 1440, 1 / 24);
                    thrustDir = idealStart;
                  }
                } else if (el.e < 0.78 && burnEstSec >= el.periodSec * 0.48) {
                  // Multi-orbit low-thrust Ion spiral: pump apogee strictly toward uInf by burning on the pro-asymptote arc
                  const alignDot = vDot(vHat, idealVelAtAsympStart);
                  if (alignDot < 0.22) {
                    shouldCoastToAngle = true;
                    const etaSec = el.periodSec * 0.15;
                    waitWarpSpeed = clampNum(etaSec / 1.5 / DAY_SEC, 1 / 1440, 1 / 24);
                  }
                }
                // Gently mix out-of-plane component of vInfTarget once moving fast
                if (!shouldCoastToAngle && el.e > 0.35) {
                  const planeDiff = vSub(vInfTarget, vInfPlane);
                  const oopFrac = clampNum(vNorm(planeDiff) / Math.max(100, vInfReq), 0, 0.45);
                  if (oopFrac > 0.02) {
                    thrustDir = vNormalize(vAdd(vScale(thrustDir, 1 - oopFrac * 0.35), vScale(vNormalize(planeDiff), oopFrac * 0.35)));
                  }
                }
              }

              curOrb.attitude = thrustDir;
              if (shouldCoastToAngle) {
                curOrb.throttle = 0;
                ap.statusLabel = `Выход на угол разгона (${pInfo.name})`;
                if (ap.autoWarp && waitWarpSpeed !== null) {
                  recommendedTimeSpeed = waitWarpSpeed;
                }
              } else {
                ap.statusLabel = `Разгонный импульс к ${legTarget.name}`;
                const reqBurnSec = dvRem / Math.max(1e-4, eng.maxAccelMps2);
                curOrb.throttle = 1.0;
                maxBurnDtThisStep = Math.min(dtStep, reqBurnSec);
                if (ap.autoWarp) {
                  recommendedTimeSpeed = computeAutoWarpBurnSpeed(
                    Math.max(burnEstSec, reqBurnSec),
                    curOrb,
                    pInfo
                  );
                }
              }
            }
          }
        } else if (ap.phase === 'COAST_CRUISE') {
          curOrb.throttle = 0;

          if (curOrb.parentId === legTargetId && legTargetId !== centralId) {
            ap.phase = 'CAPTURE_WAIT';
            ap.statusLabel = `Вход в SOI ${legTarget.name}: сближение к перицентру`;
            recommendedTimeSpeed = 1 / 24;
          } else if (curOrb.parentId === centralId && ap.departureParentId !== centralId) {
            // Just exited departure planet SOI into central SOI -> run precision Lambert MCC!
            ap.departureParentId = centralId;
            ap.phase = 'MCC_BURN';
            ap.statusLabel = `Коррекция перелётной траектории (Lambert MCC)`;
            recommendedTimeSpeed = 1 / 1440;
          } else if (curOrb.parentId === centralId && legTargetId === centralId) {
            // Flying directly to Host Star (Sol) or Moon -> Planet: capture at periapsis
            const elStar = stateToKeplerElements(curOrb.r, curOrb.v, centralInfo.mu, centralInfo.radiusM);
            curOrb.attitude = vScale(vNormalize(curOrb.v), -1);
            if (elStar.timeToPeSec <= 120 || vNorm(curOrb.r) <= centralInfo.radiusM + ap.targetPeKm * 1000 * 1.15) {
              ap.phase = 'CAPTURE_BURN';
              ap.statusLabel = `Торможение на орбиту ${legTarget.name}`;
              recommendedTimeSpeed = 1 / 1440;
            } else if (ap.autoWarp) {
              recommendedTimeSpeed = clampNum(elStar.timeToPeSec / 4 / DAY_SEC, 1 / 86400, 100);
            }
          } else {
            // Coasting smoothly toward target SOI
            const tgtNow =
              centralId === starBody.id
                ? getBodyHelioStateSI(legTargetId, curDay, star, gravMap)
                : getBodyStateInParent(legTargetId, curDay, star, gravMap);
            const distToTgt = vNorm(vSub(tgtNow.r, curOrb.r));

            // Check if we passed/reached planned arrival without entering target SOI -> re-run MCC!
            if (
              curOrb.parentId === centralId &&
              curDay >= ap.arrivalDay - (isLocalMoonLeg ? 0.05 : 0.25) &&
              distToTgt > legTarget.rSoi * 1.02
            ) {
              ap.phase = 'MCC_BURN';
              ap.statusLabel = `Донаведение на ${legTarget.name}`;
              recommendedTimeSpeed = 1 / 1440;
            } else {
              // Periodic trajectory check when coasting inside central SOI
              if (curOrb.parentId === centralId && s === 0) {
                const remDays = ap.arrivalDay - curDay;
                if (remDays > (isLocalMoonLeg ? 0.1 : 1.0)) {
                  const proj = universalKeplerPropagate(curOrb.r, curOrb.v, remDays * DAY_SEC, centralInfo.mu);
                  const tgtArr =
                    centralId === starBody.id
                      ? getBodyHelioStateSI(legTargetId, ap.arrivalDay, star, gravMap)
                      : getBodyStateInParent(legTargetId, ap.arrivalDay, star, gravMap);
                  const missDist = vNorm(vSub(proj.r, tgtArr.r));
                  if (missDist > legTarget.rSoi * 0.78) {
                    const mcc = computeSafeMccLambert(
                      curOrb.r,
                      curOrb.v,
                      curDay,
                      ap,
                      legTarget,
                      centralId,
                      starBody.id,
                      centralInfo,
                      isLocalMoonLeg,
                      star,
                      gravMap
                    );
                    const dvNeed = vNorm(vSub(mcc.lam.v1, curOrb.v));
                    if (dvNeed > Math.max(15, eng.maxAccelMps2 * 3)) {
                      ap.phase = 'MCC_BURN';
                      ap.statusLabel = `Коррекция сближения с ${legTarget.name}`;
                      recommendedTimeSpeed = 1 / 1440;
                    }
                  }
                }
              }

              const remSec = Math.max(60, (ap.arrivalDay - curDay) * DAY_SEC);
              if (ap.phase === 'COAST_CRUISE' && ap.autoWarp && curOrb.parentId === centralId) {
                const nearFactor = distToTgt < legTarget.rSoi * 5 ? 0.35 : 1.0;
                recommendedTimeSpeed = clampNum((remSec / 2.2 / DAY_SEC) * nearFactor, 1 / 24, 100);
              }
              curOrb.attitude = vNormalize(vSub(tgtNow.r, curOrb.r), curOrb.v);
            }
          }
        } else if (ap.phase === 'MCC_BURN') {
          if (curOrb.parentId === legTargetId && legTargetId !== centralId) {
            curOrb.throttle = 0;
            ap.phase = 'CAPTURE_WAIT';
            ap.statusLabel = `Вход в SOI ${legTarget.name}: сближение к перицентру`;
            recommendedTimeSpeed = 1 / 24;
          } else {
            const mcc = computeSafeMccLambert(
              curOrb.r,
              curOrb.v,
              curDay,
              ap,
              legTarget,
              centralId,
              starBody.id,
              centralInfo,
              isLocalMoonLeg,
              star,
              gravMap
            );

            const dvVec = vSub(mcc.lam.v1, curOrb.v);
            const dvRem = vNorm(dvVec);
            ap.plannedDvVec = dvVec;
            ap.remainingDvMps = dvRem;

            const finishMcc = () => {
              curOrb.throttle = 0;
              ap.phase = 'COAST_CRUISE';
              ap.statusLabel = `Свободный полёт к ${legTarget.name}`;
              recommendedTimeSpeed = clampNum(mcc.remTofSec / 2.2 / DAY_SEC, 1 / 24, 100);
            };

            if (dvRem <= Math.max(1.0, eng.maxAccelMps2 * 0.25)) {
              finishMcc();
            } else {
              curOrb.attitude = vNormalize(dvVec);
              const reqBurnSec = dvRem / Math.max(1e-4, eng.maxAccelMps2);
              curOrb.throttle = 1.0;
              maxBurnDtThisStep = Math.min(dtStep, reqBurnSec);
              if (reqBurnSec <= dtStep) {
                ap.remainingDvMps = 0;
                completeActionAfterStep = finishMcc;
              }
              if (ap.autoWarp) {
                recommendedTimeSpeed = computeAutoWarpBurnSpeed(reqBurnSec, curOrb, pInfo);
              }
            }
          }
        } else if (ap.phase === 'CAPTURE_WAIT') {
          const el = stateToKeplerElements(curOrb.r, curOrb.v, mu, pInfo.radiusM);
          curOrb.attitude = vScale(vNormalize(curOrb.v), -1);
          curOrb.throttle = 0;

          const rCapM = pInfo.radiusM + ap.targetPeKm * 1000;
          const vCapOrb = Math.sqrt(mu / rCapM);
          const estDv = Math.max(0, vNorm(curOrb.v) - vCapOrb * 0.9);
          const estBurnSec = computeBurnDurationSec(wetMassKg, estDv, eng.thrustN, eng.veMps);
          const leadSec = Math.max(15, estBurnSec * 0.55);

          if (el.e < 0.85 && Number.isFinite(el.rAp) && el.rAp <= pInfo.rSoi * 0.78) {
            ap.phase = 'CAPTURE_BURN';
            ap.statusLabel = `Формирование орбиты ${pInfo.name}`;
            recommendedTimeSpeed = 1 / 1440;
          } else if (el.timeToPeSec <= leadSec || (vDot(curOrb.r, curOrb.v) >= 0 && el.e >= 0.85)) {
            ap.phase = 'CAPTURE_BURN';
            ap.statusLabel = `Импульс захвата на орбиту ${pInfo.name}`;
            recommendedTimeSpeed = 1 / 1440;
          } else if (ap.autoWarp) {
            recommendedTimeSpeed = clampNum((el.timeToPeSec - leadSec) / 1.8 / DAY_SEC, 1 / 86400, 10);
          }
        } else if (ap.phase === 'CAPTURE_BURN') {
          const el = stateToKeplerElements(curOrb.r, curOrb.v, mu, pInfo.radiusM);
          const rCapM = pInfo.radiusM + ap.targetPeKm * 1000;

          // Stage 1: Brake RETROGRADE only until safely captured (bound inside SOI with e < 0.82)
          const needsCaptureBrake =
            el.e >= 0.82 || !Number.isFinite(el.rAp) || el.rAp > pInfo.rSoi * 0.78;
          const rMag = Math.max(1000, vNorm(curOrb.r));
          const aSafe = 0.5 * (rMag + Math.min(pInfo.rSoi * 0.55, Math.max(rMag * 2.5, rCapM * 2)));
          const vCapTarget = Math.sqrt(Math.max(1, mu * (2 / rMag - 1 / aSafe)));
          const vMag = vNorm(curOrb.v);
          const dvToCapture = Math.max(0, vMag - vCapTarget);

          if (needsCaptureBrake && (dvToCapture > 1.0 || el.e >= 0.96 || !Number.isFinite(el.rAp))) {
            const dvRemEst = Math.max(1.5, dvToCapture);
            ap.remainingDvMps = dvRemEst;

            let brakeDir = vScale(vNormalize(curOrb.v), -1);
            if (el.rPe < pInfo.radiusM * 1.12) {
              // Lift periapsis safely above atmosphere/surface while braking
              brakeDir = vNormalize(vAdd(brakeDir, vScale(vNormalize(curOrb.r), 0.45)));
            }
            curOrb.attitude = brakeDir;
            const reqBurnSec = dvRemEst / Math.max(1e-4, eng.maxAccelMps2);
            curOrb.throttle = 1.0;
            maxBurnDtThisStep = Math.min(dtStep, reqBurnSec);
            if (ap.autoWarp) {
              recommendedTimeSpeed = computeAutoWarpBurnSpeed(reqBurnSec, curOrb, pInfo);
            }
          } else {
            // Stage 2: Safely bound inside target SOI!
            curOrb.throttle = 0;

            // Chain automatically if original destination was a moon of this planet
            if (ap.targetBodyId !== pInfo.id && rawTgt?.parentId === pInfo.id) {
              const moonPlan = planInterplanetaryTransfer(
                curOrb,
                ap.targetBodyId,
                ap.aggressiveness,
                Math.max(30, ap.targetPeKm * 0.25),
                ap.targetIncDeg,
                ap.engineMode,
                curDay,
                star,
                system,
                gravMap,
                driveSpecs,
                state.modules,
                mass,
                ionFuelMult
              );
              if (moonPlan.valid) {
                curOrb.autopilot = {
                  ...ap,
                  kind: 'INTERPLANETARY',
                  phase: 'EJECTION_BURN',
                  departureParentId: pInfo.id,
                  nextBurnDay: curDay,
                  arrivalDay: moonPlan.arriveDay,
                  plannedDvVec: moonPlan.departDvVec,
                  remainingDvMps: moonPlan.dvDepartMps,
                  totalDvMps: moonPlan.totalDvMps,
                  statusLabel: `Выход на перехват спутника ${rawTgt.name}`,
                };
                logMessages.push({
                  category: 'NAV',
                  message: `Захват на орбиту ${pInfo.name} выполнен. Автопилот начинает сближение со спутником ${rawTgt.name}.`,
                });
                continue;
              }
            }

            const peErr = Math.abs(el.rPe - rCapM) / rCapM;
            const apErr = Number.isFinite(el.rAp) ? Math.abs(el.rAp - rCapM) / rCapM : 1;
            const incErrDeg = Math.abs((el.iRad * 180) / Math.PI - ap.targetIncDeg);

            if (peErr > 0.08 || apErr > 0.12 || incErrDeg > 3.5) {
              const adjPlan = planOrbitAdjustment(
                curOrb,
                ap.targetPeKm,
                ap.targetPeKm,
                ap.targetIncDeg,
                ap.engineMode,
                curDay,
                star,
                gravMap,
                driveSpecs,
                state.modules,
                mass,
                ionFuelMult
              );
              if (adjPlan.valid && adjPlan.totalDvMps >= 1.5) {
                const adjPhase = adjPlan.nodeTimeSec > 2 ? 'WAIT_NODE' : 'BURN_1';
                arrivedAtBodyName = pInfo.name;
                curOrb.autopilot = {
                  ...ap,
                  kind: 'ORBIT_ADJUST',
                  phase: adjPhase,
                  targetBodyId: pInfo.id,
                  targetBodyName: pInfo.name,
                  targetPeKm: adjPlan.targetPeKm,
                  targetApKm: adjPlan.targetApKm,
                  targetIncDeg: adjPlan.targetIncDeg,
                  nextBurnDay: curDay + Math.max(0, adjPlan.nodeTimeSec) / DAY_SEC,
                  plannedDvVec: adjPlan.dv1Vec,
                  remainingDvMps: adjPlan.totalDvMps,
                  totalDvMps: adjPlan.totalDvMps,
                  departureParentId: pInfo.id,
                  statusLabel:
                    adjPhase === 'WAIT_NODE'
                      ? `Выход к узлу скругления (${pInfo.name})`
                      : `Скругление орбиты ${pInfo.name}`,
                };
                recommendedTimeSpeed = adjPhase === 'WAIT_NODE' ? 1 / 24 : 1 / 1440;
                logMessages.push({
                  category: 'NAV',
                  message: `Захват на орбиту ${pInfo.name} выполнен. Точная доводка орбиты (Pe ${Math.round(adjPlan.targetPeKm)} км · Inc ${adjPlan.targetIncDeg.toFixed(0)}°).`,
                });
                continue;
              }
            }

            curOrb.autopilot = null;
            curOrb.controlMode = 'MANUAL';
            curOrb.sasMode = 'PROGRADE';
            recommendedTimeSpeed = 1 / 24;
            arrivedAtBodyName = pInfo.name;
            logMessages.push({
              category: 'NAV',
              message: `Захват завершён: EXODUS-1 вышел на орбиту ${pInfo.name}.`,
            });
          }
        }
      }
    } else if (curOrb.controlMode === 'MANUAL') {
      // --- 2. Manual SAS Orientation Hold ---
      if (curOrb.sasMode !== 'FREE') {
        const tgtHelio = curOrb.targetBodyId
          ? getBodyHelioStateSI(curOrb.targetBodyId, curDay, star, gravMap).r
          : null;
        const shipHelio = getShipHelioStateSI(curOrb, curDay, star, gravMap).r;
        const sasDir = computeSasDirection(curOrb.sasMode, curOrb, tgtHelio, shipHelio);
        if (sasDir) {
          curOrb.attitude = sasDir;
        }
      }
    }

    // --- 3. Fuel Availability Check & Integration ---
    const activeThrottle = clampNum(curOrb.throttle, 0, 1);
    const fuelAvailKg =
      (curOrb.engineMode === 'LIQUID' ? curLh2T : curIonT) * 1000.0;

    if (activeThrottle > 0.001 && fuelAvailKg <= 1.0) {
      curOrb.throttle = 0;
      burnedOutFuel = curOrb.engineMode;
      logMessages.push({
        category: 'ALERT',
        message: `Закончилось топливо ${curOrb.engineMode === 'LIQUID' ? 'LH2/LOX' : 'ION'}! Двигатель остановлен.`,
      });
    }

    if (curOrb.throttle > 0.001 && fuelAvailKg > 1.0 && maxBurnDtThisStep > 1e-6) {
      const effThrustN = eng.thrustN * curOrb.throttle;
      const maxTimeForFuel = fuelAvailKg / Math.max(1e-6, effThrustN / eng.veMps);
      const burnDt = Math.min(dtStep, maxTimeForFuel, maxBurnDtThisStep);

      const res = stepThrustVelocityVerlet(
        curOrb.r,
        curOrb.v,
        wetMassKg,
        effThrustN,
        eng.veMps,
        curOrb.attitude,
        burnDt,
        mu
      );
      curOrb.r = res.r;
      curOrb.v = res.v;
      const spentT = res.fuelBurnedKg / 1000.0;
      if (curOrb.engineMode === 'LIQUID') {
        curLh2T = Math.max(0, curLh2T - spentT);
        lh2SpentT += spentT;
      } else {
        curIonT = Math.max(0, curIonT - spentT);
        ionSpentT += spentT;
      }

      if (burnDt < dtStep) {
        curOrb.throttle = 0;
        const remCoast = dtStep - burnDt;
        const coasted = universalKeplerPropagate(curOrb.r, curOrb.v, remCoast, mu);
        curOrb.r = coasted.r;
        curOrb.v = coasted.v;
      }
    } else {
      // Pure analytical Keplerian propagation ("on rails" - zero drift!)
      const coasted = universalKeplerPropagate(curOrb.r, curOrb.v, dtStep, mu);
      curOrb.r = coasted.r;
      curOrb.v = coasted.v;
    }

    // Surface / core collision guard (prevents 1/r^2 singularity if diving straight into planet)
    const rPost = vNorm(curOrb.r);
    const minSafeR = pInfo.radiusM * 1.02;
    if (rPost < minSafeR) {
      const n = vNormalize(curOrb.r);
      curOrb.r = vScale(n, minSafeR);
      const vRad = vDot(curOrb.v, n);
      if (vRad < 0) {
        curOrb.v = vSub(curOrb.v, vScale(n, vRad * 1.1));
      }
    }

    curDay += dtStep / DAY_SEC;

    if (completeActionAfterStep) {
      completeActionAfterStep();
    }

    // --- 4. SOI Transition Check ---
    const soiRes = checkAndApplySoiTransition(curOrb, curDay, star, gravMap);
    if (soiRes.transitionedTo) {
      curOrb = soiRes.orbital;
      const enteredName = gravMap.get(soiRes.transitionedTo)?.name ?? soiRes.transitionedTo;
      logMessages.push({
        category: 'NAV',
        message: `Переход сферы влияния (SOI): ${enteredName}.`,
      });
    }
  }

  // Sync currentBodyId / orbitRegime if captured around a body
  const finalParent = gravMap.get(curOrb.parentId);
  let newBodyId: string | null = null;
  let newOrbitRegime: OrbitRegime | null = null;
  if (finalParent) {
    const el = stateToKeplerElements(curOrb.r, curOrb.v, finalParent.mu, finalParent.radiusM);
    // Update currentBodyId when in planet/moon/belt SOI or when captured around the star
    if (finalParent.parentId !== null || (el.e < 0.9 && !curOrb.autopilot)) {
      newBodyId = finalParent.id;
      newOrbitRegime = inferOrbitRegime(curOrb, gravMap);
    }
  }

  return {
    orbital: curOrb,
    lh2SpentT,
    ionSpentT,
    newBodyId,
    newOrbitRegime,
    recommendedTimeSpeed,
    logMessages,
    arrivedAtBodyName,
    burnedOutFuel,
  };
}
