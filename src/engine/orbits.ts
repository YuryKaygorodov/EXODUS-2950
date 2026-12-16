/**
 * Keplerian orbital mechanics and intra-system transfer calculations.
 * Angular velocity: ω ∝ sqrt(M_star) * a^(-3/2)
 */

const TWO_PI = Math.PI * 2;
const AU_KM = 149597870.7;
const EARTH_ORBIT_V_KMS = 29.78; // km/s at 1 AU around 1 M_sun

export type TransferMode = 'LIQUID' | 'ION';

export interface OrbitalBody {
  id: string;
  orbitAu: number;
  initialAngleRad: number;
  eccentricity: number;
}

export interface TransferEstimate {
  mode: TransferMode;
  distanceAu: number;
  deltaVKms: number;
  durationDays: number;
  fuelLiqT: number;
  fuelIonT: number;
}

/**
 * Computes orbital angular speed in radians per Earth day.
 */
export function orbitalAngularVelocity(orbitAu: number, starMassSolar: number): number {
  if (orbitAu <= 0.001) return 0;
  const periodYears = Math.sqrt(Math.pow(orbitAu, 3) / Math.max(0.002, starMassSolar));
  const periodDays = Math.max(1.5, periodYears * 365.25);
  return TWO_PI / periodDays;
}

/**
 * Returns body heliocentric (x, y) coordinates in AU at given mission day (circular orbit).
 */
export function bodyPositionAu(
  orbitAu: number,
  initialAngleRad: number,
  starMassSolar: number,
  systemDay: number
): { x: number; y: number; angle: number } {
  if (orbitAu <= 0.001) return { x: 0, y: 0, angle: 0 };
  const omega = orbitalAngularVelocity(orbitAu, starMassSolar);
  const angle = (initialAngleRad + omega * systemDay) % TWO_PI;
  return {
    x: orbitAu * Math.cos(angle),
    y: orbitAu * Math.sin(angle),
    angle,
  };
}

/**
 * Full 2D Keplerian elliptical position & velocity (AU, AU/day) for comets and eccentric bodies.
 * Falls back cleanly to circular motion when e < 0.04.
 */
export function bodyPositionAuElliptic(
  semiMajorAu: number,
  eccentricity: number,
  initialMeanAnomalyRad: number,
  argPeriRad: number,
  starMassSolar: number,
  systemDay: number
): { x: number; y: number; vxAuDay: number; vyAuDay: number; rAu: number; trueAnomaly: number; angle: number } {
  if (semiMajorAu <= 0.001) {
    return { x: 0, y: 0, vxAuDay: 0, vyAuDay: 0, rAu: 0, trueAnomaly: 0, angle: 0 };
  }
  const e = Math.max(0, Math.min(0.95, eccentricity));
  const n = orbitalAngularVelocity(semiMajorAu, starMassSolar); // rad / day
  let M = (initialMeanAnomalyRad + n * systemDay) % TWO_PI;
  if (M < 0) M += TWO_PI;

  if (e < 0.04) {
    const ang = M + argPeriRad;
    const x = semiMajorAu * Math.cos(ang);
    const y = semiMajorAu * Math.sin(ang);
    return {
      x,
      y,
      vxAuDay: -semiMajorAu * n * Math.sin(ang),
      vyAuDay: semiMajorAu * n * Math.cos(ang),
      rAu: semiMajorAu,
      trueAnomaly: M,
      angle: ang,
    };
  }

  // Solve Kepler's equation M = E - e * sin(E) via Newton-Raphson
  let E = e > 0.75 ? Math.PI : M + e * Math.sin(M);
  for (let iter = 0; iter < 8; iter++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    const step = f / Math.max(1e-6, fp);
    E -= step;
    if (Math.abs(step) < 1e-8) break;
  }

  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const sqrtOneMinusE2 = Math.sqrt(Math.max(1e-6, 1 - e * e));
  const xOrb = semiMajorAu * (cosE - e);
  const yOrb = semiMajorAu * sqrtOneMinusE2 * sinE;
  const rAu = Math.max(0.005, semiMajorAu * (1 - e * cosE));

  // Derivatives in orbital plane (AU / day): dE/dt = n / (1 - e cos E)
  const dEdt = n / Math.max(1e-6, 1 - e * cosE);
  const vxOrb = -semiMajorAu * sinE * dEdt;
  const vyOrb = semiMajorAu * sqrtOneMinusE2 * cosE * dEdt;

  const cosW = Math.cos(argPeriRad);
  const sinW = Math.sin(argPeriRad);
  const x = xOrb * cosW - yOrb * sinW;
  const y = xOrb * sinW + yOrb * cosW;
  const vxAuDay = vxOrb * cosW - vyOrb * sinW;
  const vyAuDay = vxOrb * sinW + vyOrb * cosW;
  const trueAnomaly = Math.atan2(yOrb, xOrb);
  const angle = Math.atan2(y, x);

  return { x, y, vxAuDay, vyAuDay, rAu, trueAnomaly, angle };
}

/**
 * Computes intra-system transfer options:
 * - LIQUID: Fast brachistochrone burn (hours to days), consumes LH2/LOX
 * - ION: Low-thrust spiral/Hohmann-like (weeks to months), negligible ION fuel
 * Heavy cargo reduces loaded acceleration (aLiqG, aIonG) and scales fuel consumption by massFactor.
 */
export function computeIntraSystemTransfer(
  fromPos: { x: number; y: number },
  toOrbitAu: number,
  toInitialAngle: number,
  starMassSolar: number,
  currentDay: number,
  aLiqG: number,
  aIonG: number,
  massFactor = 1.0
): { liquid: TransferEstimate; ion: TransferEstimate; interceptPos: { x: number; y: number } } {
  // Estimate current straight-line distance first
  const curTarget = bodyPositionAu(toOrbitAu, toInitialAngle, starMassSolar, currentDay);
  const dx0 = curTarget.x - fromPos.x;
  const dy0 = curTarget.y - fromPos.y;
  const dist0 = Math.max(0.02, Math.hypot(dx0, dy0));

  const mScale = Math.max(0.85, massFactor);

  // Fast Liquid transfer: brachistochrone acceleration ~ 0.25 * effective loaded aLiqG
  const aLiqMs2 = Math.max(0.15, aLiqG * 0.25) * 9.81;
  const distMeters = dist0 * AU_KM * 1000;
  const liqSeconds = 2 * Math.sqrt(distMeters / aLiqMs2);
  const liqDays = Math.max(0.15, liqSeconds / 86400);
  const liqDeltaVKms = Math.max(2.5, (aLiqMs2 * liqSeconds) / 1000);
  // Fuel scales directly with ship loaded mass ratio
  const fuelLiqT = Math.max(2, Math.round((4 + Math.pow(dist0, 0.72) * 18) * mScale * 10) / 10);

  // Economical Ion transfer: Hohmann-like / low-thrust spiral
  const rFrom = Math.max(0.15, Math.hypot(fromPos.x, fromPos.y));
  const rTo = Math.max(0.15, toOrbitAu);
  const aTransfer = (rFrom + rTo) / 2;
  const hohmannDays = 0.5 * Math.sqrt(Math.pow(aTransfer, 3) / Math.max(0.08, starMassSolar)) * 365.25;
  const ionScale = 1 / Math.sqrt(Math.max(0.015, aIonG) / 0.05);
  const ionDays = Math.max(2.5, Math.min(480, hohmannDays * 0.55 * ionScale + dist0 * 14));
  const mu = starMassSolar;
  const v1 = EARTH_ORBIT_V_KMS * Math.sqrt(mu / rFrom);
  const v2 = EARTH_ORBIT_V_KMS * Math.sqrt(mu / rTo);
  const ionDeltaVKms = Math.max(1.2, Math.abs(v2 - v1) + 2.4);
  const fuelIonT = Math.round((0.3 + Math.pow(dist0, 0.55) * 0.9) * mScale * 10) / 10;

  const interceptPos = bodyPositionAu(toOrbitAu, toInitialAngle, starMassSolar, currentDay + liqDays);

  return {
    liquid: {
      mode: 'LIQUID',
      distanceAu: dist0,
      deltaVKms: liqDeltaVKms,
      durationDays: liqDays,
      fuelLiqT,
      fuelIonT: 0,
    },
    ion: {
      mode: 'ION',
      distanceAu: dist0,
      deltaVKms: ionDeltaVKms,
      durationDays: ionDays,
      fuelLiqT: 0,
      fuelIonT,
    },
    interceptPos,
  };
}
