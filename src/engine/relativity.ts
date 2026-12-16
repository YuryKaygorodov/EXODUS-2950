/**
 * 5-phase Hybrid Relativistic Flight Physics (Liquid Rocket + Relativistic Ion Drive)
 * Exact rapidity formulation: dη/dτ = a, Δz = (cosh η1 - cosh η0)/a, Δt = (sinh η1 - sinh η0)/a
 */

export const G_LY_YR2 = 1.0323; // 1 g in ly/yr² (c = 1)
export const D_FIN = 0.01; // Arrival distance to target star, ly
export const R_SUN_LY = 7.36e-8; // Solar radius, ly

export type FlightPhaseId =
  | 'LIQUID_BURN'
  | 'ION_ACCEL'
  | 'CRUISE'
  | 'ION_DECEL'
  | 'LIQUID_BRAKE'
  | 'ARRIVED';

export const PHASE_LABELS: Record<FlightPhaseId, string> = {
  LIQUID_BURN: 'ФОРСАЖ ЖРД',
  ION_ACCEL: 'ИОННЫЙ РАЗГОН',
  CRUISE: 'КРЕЙСЕРСКИЙ ХОД',
  ION_DECEL: 'ИОННОЕ ТОРМОЖЕНИЕ',
  LIQUID_BRAKE: 'ТОРМОЖЕНИЕ ЖРД',
  ARRIVED: 'ПРИБЫТИЕ',
};

export interface DriveSpecs {
  aLiqG: number; // Liquid acceleration in g (0.8 - 3.0)
  vLiqC: number; // Effective liquid exhaust velocity in c (0.08 - 0.25)
  maxBetaLiq: number; // Practical cap on liquid boost beta
  aIonG: number; // Ion acceleration in g (0.05 - 0.45)
  vIonC: number; // Effective ion exhaust velocity in c (0.45 - 4.0)
  maxBetaIon: number; // Maximum achievable beta (0.45 -> 0.9999)
  dryMassT: number; // Ship dry mass in metric tons
  shieldRating: number; // ISM shield tier rating (1.0 - 5.0+)
  stasisRating: number; // Stasis tier rating (1.0 - 5.0+)
  shieldSynBonus: number; // Synthetic maintenance bonus (0 - 0.5)
  stasisSynBonus: number; // Synthetic stasis care bonus (0 - 0.5)
  awakeCrewCount: number; // Number of awake humans during transit
  ionFuelMult?: number; // MagSail fuel reduction multiplier (<= 1.0)
  ismLoadMult?: number; // MagSail ISM load reduction multiplier (<= 1.0)
  stasisStressMult?: number; // CryoBay stasis fatigue & synth wear multiplier (<= 1.0)
}

export interface HybridFlightPlan {
  L: number; // Total star-to-star distance, ly
  S: number; // Travel distance L - D_FIN, ly
  aLiq: number; // ly/yr²
  aIon: number; // ly/yr²
  etaLiq: number; // Actual rapidity reached at end of Phase 1
  etaPeak: number; // Peak rapidity reached
  betaLiqActual: number;
  betaPeak: number;
  gammaPeak: number;
  // Phase durations in ship proper time τ (years)
  tau1: number; // Phase 1: Liquid accel
  tau2: number; // Phase 2: Ion accel
  tau3: number; // Phase 3: Cruise
  tau4: number; // Phase 4: Ion decel (= tau2)
  tau5: number; // Phase 5: Liquid decel (= tau1)
  tauEnd: number;
  // Cumulative τ boundaries
  T1: number;
  T2: number;
  T3: number;
  T4: number;
  // Cumulative z boundaries (ly)
  z1: number;
  z2: number;
  z3: number;
  z4: number;
  // Cumulative Earth coordinate time t boundaries (years)
  t1: number;
  t2: number;
  t3: number;
  t4: number;
  tEnd: number;
  // Resource & engineering estimates
  fuelLiqT: number; // Total LH2/LOX required (accel + brake)
  fuelIonT: number; // Total ION required (accel + brake)
  awakeLoxT: number; // Extra LOX breathed by awake humans during τ
  ismShieldLoadPct: number; // Estimated shield wear (%) over the flight
  stasisStressPct: number; // Estimated stasis capsule fatigue increase (%)
  synthWearCount: number; // Expected synthetics degraded during flight
}

export interface ShipKinematics {
  tau: number;
  beta: number;
  gamma: number;
  z: number;
  t: number;
  phase: FlightPhaseId;
  phaseLabel: string;
  liqFuelSpentFrac: number; // 0..1 of total planned fuelLiqT
  ionFuelSpentFrac: number; // 0..1 of total planned fuelIonT
}

/**
 * Computes a complete 5-phase hybrid relativistic flight profile.
 */
export function computeHybridFlightPlan(
  L: number,
  targetBetaLiq: number,
  targetBetaMax: number,
  specs: DriveSpecs
): HybridFlightPlan {
  const S = Math.max(0.02, L - D_FIN);
  const aLiq = Math.max(0.05, specs.aLiqG) * G_LY_YR2;
  const aIon = Math.max(0.01, specs.aIonG) * G_LY_YR2;

  const clampedBetaLiq = Math.max(0, Math.min(targetBetaLiq, specs.maxBetaLiq, 0.99));
  const clampedBetaMax = Math.max(clampedBetaLiq, Math.min(targetBetaMax, specs.maxBetaIon, 0.9999));

  const etaLiqReq = clampedBetaLiq > 0 ? Math.atanh(clampedBetaLiq) : 0;
  const etaMaxReq = clampedBetaMax > 0 ? Math.atanh(clampedBetaMax) : 0;

  let etaLiq = etaLiqReq;
  let etaPeak = etaMaxReq;
  let sCruise = 0;

  // Distance for liquid accel + liquid decel
  const sLiqFull = (2 * (Math.cosh(etaLiqReq) - 1)) / aLiq;

  if (etaLiqReq > 0 && sLiqFull >= S) {
    // Short distance: liquid burn alone covers the entire trip
    etaLiq = Math.acosh(1 + (aLiq * S) / 2);
    etaPeak = etaLiq;
    sCruise = 0;
  } else {
    const sRem = Math.max(0, S - sLiqFull);
    if (etaMaxReq <= etaLiq) {
      // Pure liquid + cruise (no ion phase requested)
      etaPeak = etaLiq;
      sCruise = sRem;
    } else {
      const sIonFull = (2 * (Math.cosh(etaMaxReq) - Math.cosh(etaLiq))) / aIon;
      if (sIonFull <= sRem) {
        etaPeak = etaMaxReq;
        sCruise = sRem - sIonFull;
      } else {
        // No cruise phase: ion accel meets ion decel at midpoint
        etaPeak = Math.acosh(Math.cosh(etaLiq) + (aIon * sRem) / 2);
        sCruise = 0;
      }
    }
  }

  const gammaLiq = Math.cosh(etaLiq);
  const gammaPeak = Math.cosh(etaPeak);
  const betaLiqActual = Math.tanh(etaLiq);
  const betaPeak = Math.tanh(etaPeak);

  // Proper times τ for each phase
  const tau1 = etaLiq / aLiq;
  const tau2 = Math.max(0, etaPeak - etaLiq) / aIon;
  const tau3 = betaPeak > 1e-9 && sCruise > 0 ? sCruise / (gammaPeak * betaPeak) : 0;
  const tau4 = tau2;
  const tau5 = tau1;

  const T1 = tau1;
  const T2 = T1 + tau2;
  const T3 = T2 + tau3;
  const T4 = T3 + tau4;
  const tauEnd = T4 + tau5;

  // Spatial distances z at phase boundaries
  const dz1 = (gammaLiq - 1) / aLiq;
  const dz2 = (gammaPeak - gammaLiq) / aIon;
  const z1 = dz1;
  const z2 = z1 + dz2;
  const z3 = z2 + sCruise;
  const z4 = z3 + dz2;

  // Earth coordinate times t at phase boundaries
  const dt1 = Math.sinh(etaLiq) / aLiq;
  const dt2 = (Math.sinh(etaPeak) - Math.sinh(etaLiq)) / aIon;
  const dt3 = gammaPeak * tau3;
  const t1 = dt1;
  const t2 = t1 + dt2;
  const t3 = t2 + dt3;
  const t4 = t3 + dt2;
  const tEnd = t4 + dt1;

  // Relativistic rocket equation (accel + decel):
  // m_liq = M_dry * (exp(2 * eta_liq / v_liq) - 1)
  // m_ion = M_dry * (exp(2 * (eta_peak - eta_liq) / v_ion) - 1)
  const fuelLiqT =
    etaLiq > 1e-6 ? specs.dryMassT * (Math.exp((2 * etaLiq) / specs.vLiqC) - 1) : 0;
  const deltaEtaIon = Math.max(0, etaPeak - etaLiq);
  const ionFuelMult = specs.ionFuelMult ?? 1.0;
  const fuelIonT =
    deltaEtaIon > 1e-6
      ? specs.dryMassT * (Math.exp((2 * deltaEtaIon) / specs.vIonC) - 1) * ionFuelMult
      : 0;

  // Awake human LOX consumption during proper time τ (~0.0022 t/day per person ≈ 0.8 t/yr)
  const awakeLoxT = specs.awakeCrewCount * 0.8 * tauEnd;

  // ISM shield stress increases strongly with gammaPeak and distance L.
  // Beyond 40 ly, magnetic deflection + thinner inter-arm ISM gives sublinear distance scaling
  // so 400–1350 ly landmark expeditions remain playable on upgraded shields + Earth MagSail.
  const effectiveDistForIsm = L <= 40 ? L : 40 + Math.pow(L - 40, 0.56) * 2.3;
  const shieldDefense = specs.shieldRating * (1 + specs.shieldSynBonus);
  const ismLoadMult = specs.ismLoadMult ?? 1.0;
  const rawIsm =
    (Math.pow(Math.max(0, gammaPeak - 1), 1.18) * (effectiveDistForIsm * 0.88) +
      betaPeak * effectiveDistForIsm * 0.72) *
    ismLoadMult;
  const ismShieldLoadPct = Math.min(100, (rawIsm / (shieldDefense * 2.25)) * 11.5);

  // Stasis capsule fatigue grows with ship proper time τ
  const stasisDefense = specs.stasisRating * (1 + specs.stasisSynBonus);
  const stasisStressMult = specs.stasisStressMult ?? 1.0;
  const stasisStressPct = Math.min(100, ((tauEnd * 6.5) / stasisDefense) * stasisStressMult);

  // Synthetic wear proportional to proper time τ and relativistic stress
  const synthWearCount = Math.max(
    0,
    Math.floor(
      ((tauEnd * 0.52 + ismShieldLoadPct * 0.038) / (1 + specs.shieldSynBonus * 0.8)) *
        stasisStressMult
    )
  );

  return {
    L,
    S,
    aLiq,
    aIon,
    etaLiq,
    etaPeak,
    betaLiqActual,
    betaPeak,
    gammaPeak,
    tau1,
    tau2,
    tau3,
    tau4,
    tau5,
    tauEnd,
    T1,
    T2,
    T3,
    T4,
    z1,
    z2,
    z3,
    z4,
    t1,
    t2,
    t3,
    t4,
    tEnd,
    fuelLiqT,
    fuelIonT,
    awakeLoxT,
    ismShieldLoadPct,
    stasisStressPct,
    synthWearCount,
  };
}

/**
 * Evaluates ship relativistic state at ship proper time τ along a 5-phase profile.
 */
export function evaluateHybridShipAt(plan: HybridFlightPlan, tauInput: number): ShipKinematics {
  const tau = Math.max(0, Math.min(tauInput, plan.tauEnd));

  if (tau >= plan.tauEnd || plan.tauEnd <= 1e-9) {
    return {
      tau: plan.tauEnd,
      beta: 0,
      gamma: 1,
      z: plan.S,
      t: plan.tEnd,
      phase: 'ARRIVED',
      phaseLabel: PHASE_LABELS.ARRIVED,
      liqFuelSpentFrac: 1,
      ionFuelSpentFrac: 1,
    };
  }

  // Phase 1: Liquid acceleration
  if (tau < plan.T1) {
    const eta = plan.aLiq * tau;
    const gamma = Math.cosh(eta);
    const beta = Math.tanh(eta);
    const z = (gamma - 1) / plan.aLiq;
    const t = Math.sinh(eta) / plan.aLiq;
    const liqFrac = plan.tau1 > 0 ? 0.5 * (tau / plan.tau1) : 0;
    return {
      tau,
      beta,
      gamma,
      z,
      t,
      phase: 'LIQUID_BURN',
      phaseLabel: PHASE_LABELS.LIQUID_BURN,
      liqFuelSpentFrac: liqFrac,
      ionFuelSpentFrac: 0,
    };
  }

  // Phase 2: Ion acceleration
  if (tau < plan.T2) {
    const dTau = tau - plan.T1;
    const eta = plan.etaLiq + plan.aIon * dTau;
    const gamma = Math.cosh(eta);
    const beta = Math.tanh(eta);
    const z = plan.z1 + (gamma - Math.cosh(plan.etaLiq)) / plan.aIon;
    const t = plan.t1 + (Math.sinh(eta) - Math.sinh(plan.etaLiq)) / plan.aIon;
    const ionFrac = plan.tau2 > 0 ? 0.5 * (dTau / plan.tau2) : 0;
    return {
      tau,
      beta,
      gamma,
      z,
      t,
      phase: 'ION_ACCEL',
      phaseLabel: PHASE_LABELS.ION_ACCEL,
      liqFuelSpentFrac: plan.tau1 > 0 ? 0.5 : 0,
      ionFuelSpentFrac: ionFrac,
    };
  }

  // Phase 3: Cruise
  if (tau < plan.T3) {
    const dTau = tau - plan.T2;
    const z = plan.z2 + plan.gammaPeak * plan.betaPeak * dTau;
    const t = plan.t2 + plan.gammaPeak * dTau;
    return {
      tau,
      beta: plan.betaPeak,
      gamma: plan.gammaPeak,
      z,
      t,
      phase: 'CRUISE',
      phaseLabel: PHASE_LABELS.CRUISE,
      liqFuelSpentFrac: plan.tau1 > 0 ? 0.5 : 0,
      ionFuelSpentFrac: plan.tau2 > 0 ? 0.5 : 0,
    };
  }

  // Phase 4: Ion deceleration
  if (tau < plan.T4) {
    const dTau = tau - plan.T3;
    const rem = plan.T4 - tau;
    const eta = plan.etaLiq + plan.aIon * rem;
    const gamma = Math.cosh(eta);
    const beta = Math.tanh(eta);
    const z = plan.z4 - (gamma - Math.cosh(plan.etaLiq)) / plan.aIon;
    const t = plan.t4 - (Math.sinh(eta) - Math.sinh(plan.etaLiq)) / plan.aIon;
    const ionFrac = plan.tau4 > 0 ? 0.5 + 0.5 * (dTau / plan.tau4) : 1;
    return {
      tau,
      beta,
      gamma,
      z,
      t,
      phase: 'ION_DECEL',
      phaseLabel: PHASE_LABELS.ION_DECEL,
      liqFuelSpentFrac: plan.tau1 > 0 ? 0.5 : 0,
      ionFuelSpentFrac: ionFrac,
    };
  }

  // Phase 5: Liquid braking
  const rem = plan.tauEnd - tau;
  const dTau = tau - plan.T4;
  const eta = plan.aLiq * rem;
  const gamma = Math.cosh(eta);
  const beta = Math.tanh(eta);
  const z = plan.S - (gamma - 1) / plan.aLiq;
  const t = plan.tEnd - Math.sinh(eta) / plan.aLiq;
  const liqFrac = plan.tau5 > 0 ? 0.5 + 0.5 * (dTau / plan.tau5) : 1;

  return {
    tau,
    beta,
    gamma,
    z,
    t,
    phase: 'LIQUID_BRAKE',
    phaseLabel: PHASE_LABELS.LIQUID_BRAKE,
    liqFuelSpentFrac: liqFrac,
    ionFuelSpentFrac: 1,
  };
}
