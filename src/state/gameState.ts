import { getSectorStars, generateStarSystem } from '../engine/galaxyGen';
import { createInitialOrbitalState } from '../engine/orbitalPhysics';
import type { DriveSpecs } from '../engine/relativity';
import type {
  BodyExplorationState,
  CrewGroup,
  GameState,
  LogEntry,
  ModuleKey,
  ShipModules,
  StationSystemKey,
  SyntheticAllocation,
} from '../types/game';

export const STORAGE_KEY = 'exodus_2950_save_v2';
export const SAVE_VERSION = 5;

export interface TimeSpeedPreset {
  id: string;
  label: string;
  daysPerSec: number;
}

export const TIME_SPEED_PRESETS: TimeSpeedPreset[] = [
  { id: 'pause', label: 'Пауза', daysPerSec: 0 },
  { id: '1s', label: '1 с/с', daysPerSec: 1 / 86400 },
  { id: '1m', label: '1 мин/с', daysPerSec: 1 / 1440 },
  { id: '1h', label: '1 ч/с', daysPerSec: 1 / 24 },
  { id: '6h', label: '6 ч/с', daysPerSec: 6 / 24 },
  { id: '1d', label: '1 д/с', daysPerSec: 1 },
  { id: '10d', label: '10 д/с', daysPerSec: 10 },
  { id: '100d', label: '100 д/с', daysPerSec: 100 },
];

export function formatDurationDays(days: number): string {
  if (!Number.isFinite(days) || days <= 0) return '0 мин';
  const totalMinutes = days * 1440;
  if (totalMinutes < 90) return `${Math.max(1, Math.round(totalMinutes))} мин`;
  const totalHours = days * 24;
  if (totalHours < 36) return `${totalHours.toFixed(1)} ч`;
  return `${days.toFixed(1)} дн.`;
}

export function formatSystemClock(systemDay: number): string {
  const wholeDays = Math.floor(systemDay);
  const fracDay = systemDay - wholeDays;
  const totalMins = Math.floor(fracDay * 1440);
  const hh = Math.floor(totalMins / 60)
    .toString()
    .padStart(2, '0');
  const mm = (totalMins % 60).toString().padStart(2, '0');
  return `Дн ${wholeDays} · ${hh}:${mm}`;
}

export interface ShipMassBreakdown {
  baseHullMassT: number; // Empty hull + installed modules
  cargoMassT: number; // Raw resources + alloys/electronics + hangar drones/probes
  propellantMassT: number; // Current LH2/LOX + ION in tanks
  effectiveDryMassT: number; // baseHullMassT + cargoMassT (used in Tsiolkovsky rocket equation!)
  totalWetMassT: number; // effectiveDryMassT + propellantMassT
  massFactor: number; // Ratio vs nominal 120t dry reference (scales fuel burns)
  accelFactor: number; // Thrust-to-mass acceleration multiplier (<= 1.0 when loaded with cargo/fuel)
}

export function getShipMassBreakdown(state: GameState): ShipMassBreakdown {
  // Base hull 110 t + 4 t per module upgrade level beyond Tier 1
  const moduleExtra = Object.values(state.modules).reduce((sum, lvl) => sum + Math.max(0, lvl - 1) * 4, 0);
  const baseHullMassT = 110 + moduleExtra;

  // Cargo & hangar payload mass in metric tons
  const rawCargo =
    state.resources.ice +
    state.resources.ore +
    state.resources.rare +
    state.resources.iso;
  const refinedCargo = state.resources.alloys + state.resources.electronics * 0.6;
  const hangarCargo =
    state.skimmerDrones * 2.5 +
    state.drillDrones * 3.0 +
    state.surfaceProbes * 0.1;

  const cargoMassT = rawCargo + refinedCargo + hangarCargo;
  const propellantMassT = state.resources.lh2Lox + state.resources.ionFuel;
  const effectiveDryMassT = baseHullMassT + cargoMassT;
  const totalWetMassT = effectiveDryMassT + propellantMassT;

  // Scale maneuver fuel & thrust reference with upgraded tanks and drives
  // so Tier-5 ships with large fuel tanks aren't permanently penalized when unloaded.
  const nominalCargoRef = 420 + (state.modules.tanks - 1) * 260;
  const massFactor = Number(
    Math.max(0.85, Math.min(5.0, effectiveDryMassT / (baseHullMassT + nominalCargoRef * 0.7))).toFixed(2)
  );
  // Effective thrust-to-mass ratio: F(drives, tanks) / (M_dry + M_cargo + 0.35 * M_propellant)
  const avgDriveTier = (state.modules.liquidDrive + state.modules.ionDrive) / 2;
  const thrustRef = 650 + (avgDriveTier - 1) * 320 + (state.modules.tanks - 1) * 220;
  const inertialMass = effectiveDryMassT + propellantMassT * 0.35;
  const accelFactor = Number(Math.max(0.25, Math.min(1.15, thrustRef / Math.max(200, inertialMass))).toFixed(2));

  return {
    baseHullMassT: Number(baseHullMassT.toFixed(1)),
    cargoMassT: Number(cargoMassT.toFixed(1)),
    propellantMassT: Number(propellantMassT.toFixed(1)),
    effectiveDryMassT: Number(effectiveDryMassT.toFixed(1)),
    totalWetMassT: Number(totalWetMassT.toFixed(1)),
    massFactor,
    accelFactor,
  };
}

export function isDockedAtEarthStation(state: GameState): boolean {
  return (
    state.currentStarId === 'sol' &&
    state.currentBodyId === 'sol-earth' &&
    !state.interstellarFlight &&
    !state.intraTransfer &&
    (!state.orbital ||
      (state.orbital.parentId === 'sol-earth' &&
        state.orbital.autopilot?.kind !== 'INTERPLANETARY'))
  );
}

export function getStationSystemBonuses(state: GameState) {
  const s = state.stationSystems;
  const ionFuelMult = [1.0, 0.84, 0.72, 0.6][s.magneticSail] ?? 1.0;
  const ismLoadMult = [1.0, 0.82, 0.68, 0.55][s.magneticSail] ?? 1.0;
  const vIonBoost = [1.0, 1.18, 1.35, 1.55][s.antimatterCatalyst] ?? 1.0;
  const aIonBoost = [1.0, 1.15, 1.3, 1.45][s.antimatterCatalyst] ?? 1.0;
  const extraScanRangeLy = [0, 140, 480, 1300][s.quantumObservatory] ?? 0;
  const landmarkDataMult = [1.0, 1.25, 1.55, 1.9][s.quantumObservatory] ?? 1.0;
  const stasisStressMult = [1.0, 0.78, 0.6, 0.45][s.cryoBayExpansion] ?? 1.0;
  return {
    ionFuelMult,
    ismLoadMult,
    vIonBoost,
    aIonBoost,
    extraScanRangeLy,
    landmarkDataMult,
    stasisStressMult,
  };
}

export function getEffectiveInterferometerRange(state: GameState): number {
  return 14 + state.modules.interferometer * 18 + getStationSystemBonuses(state).extraScanRangeLy;
}

export function getDeepIrScanRangeLy(state: GameState): number {
  const crewBonus = getCrewBonuses(state.crew);
  return Math.round(
    14 +
      state.modules.interferometer * 10 +
      (crewBonus.astroAwake ? 12 : 0) +
      state.stationSystems.quantumObservatory * 8
  );
}

export function getEffectiveUpgradeCostMult(state: GameState): number {
  const crewBonus = getCrewBonuses(state.crew);
  const earthDiscount = isDockedAtEarthStation(state) ? 0.75 : 1.0; // -25% at Earth Orbital Shipyard
  return crewBonus.upgradeCostMult * earthDiscount;
}

/**
 * Computes realistic execution duration (in simulated days) for ship operations.
 * Used identically by both the task scheduler in App.tsx and UI button estimates.
 */
export function getOperationDurations(state: GameState) {
  const limits = getDroneLimits(state.modules.droneFactory);
  const synBonus = getSyntheticBonuses(state.syntheticAllocation);
  const crewBonus = getCrewBonuses(state.crew);
  const atEarth = isDockedAtEarthStation(state);
  const factoryMult = limits.factoryEff * synBonus.factorySpeedMult * (atEarth ? 1.5 : 1.0);
  const repairMult = (1 + state.syntheticAllocation.SHIELD * 0.05) * (atEarth ? 2.4 : 1.0);
  const upgradeSpeedMult = factoryMult * (crewBonus.engAwake ? 1.35 : 1.0) * (atEarth ? 2.2 : 1.0);
  const scanDiv = Math.sqrt(crewBonus.scanSpeedMult);

  return {
    orbitLowHighDays: 6 / 24, // 6 ч
    landingDays: 4 / 24, // 4 ч
    liftoffDays: 5 / 24, // 5 ч
    radarSweepDays: 12 / 24, // 12 ч
    probeLaunchDays: 3 / 24, // 3 ч
    orbitalScanDays: Number((1.5 / scanDiv).toFixed(3)),
    deepScanDays: Number((2.5 / scanDiv).toFixed(3)),
    landmarkSurveyDays: Number((2.2 / scanDiv).toFixed(3)),
    evaSampleDays: 18 / 24, // 18 ч
    bussardDays: 10, // 10 дн.
    ringHarvestDays: 10 / 24, // 10 ч
    stasisToggleDays: 3 / 24, // 3 ч
    stasisAllDays: 4 / 24, // 4 ч
    medicalCheckupDays: 5, // 5 дн.
    deepIrScanDays: Number(
      Math.max(
        4,
        18 /
          (1 +
            (state.modules.interferometer - 1) * 0.22 +
            (crewBonus.astroAwake ? 0.6 : 0) +
            state.stationSystems.quantumObservatory * 0.35)
      ).toFixed(2)
    ),
    longRangeScanDays: (distanceLy: number) =>
      Number(
        Math.max(
          0.2,
          (0.32 + Math.min(distanceLy, 240) * 0.018) /
            (1 + (state.modules.interferometer - 1) * 0.22 + state.stationSystems.quantumObservatory * 0.35)
        ).toFixed(3)
      ),
    electrolyzeDays: (tons: number) => Number(Math.max(0.05, (tons / 95) / factoryMult).toFixed(3)),
    smeltDays: (tons: number) => Number(Math.max(0.06, (tons / 80) / factoryMult).toFixed(3)),
    refineDays: (tons: number) => Number(Math.max(0.06, (tons / 60) / factoryMult).toFixed(3)),
    buildDroneDays: Number(Math.max(0.2, 1.5 / factoryMult).toFixed(3)),
    buildProbeDays: (count: number) => Number(Math.max(0.05, (0.06 * count) / factoryMult).toFixed(3)),
    repairHullDays: Number(Math.max(0.15, 1.5 / repairMult).toFixed(3)),
    repairShieldDays: Number(Math.max(0.15, 1.2 / repairMult).toFixed(3)),
    repairSynthsDays: (count: number) =>
      Number(Math.max(0.08, (0.32 * count) / (1 + state.syntheticAllocation.FACTORY * 0.04) / (atEarth ? 2.2 : 1)).toFixed(3)),
    upgradeModuleDays: (targetTier: number) =>
      Number(Math.max(0.3, (targetTier * 2.4) / upgradeSpeedMult).toFixed(3)),
    buildStationSystemDays: (targetLevel: number) =>
      Number(Math.max(0.8, (targetLevel * 2.2) / (crewBonus.engAwake ? 1.35 : 1.0)).toFixed(3)),
    stationRefuelDays: 8 / 24, // 8 ч
    stationOverhaulDays: 14 / 24, // 14 ч
    stationSupplyDays: 6 / 24, // 6 ч
  };
}

export interface StationSystemDefinition {
  key: StationSystemKey;
  name: string;
  shortDesc: string;
  levelEffects: [string, string, string];
  buildCosts: {
    alloys: number;
    electronics: number;
    iso: number;
    scienceData: number;
  }[]; // index 0 = build L1, index 1 = upgrade L2, index 2 = upgrade L3
}

export const STATION_SYSTEM_DEFINITIONS: StationSystemDefinition[] = [
  {
    key: 'magneticSail',
    name: 'Магнитный парус торможения (MagSail)',
    shortDesc: 'Опирается на плазму ISM: снижает расход ION и нагрузку на щит на сверхдальних трассах.',
    levelEffects: [
      'Ур. 1: -16% расхода ION · -18% износа щита ISM',
      'Ур. 2: -28% расхода ION · -32% износа щита ISM',
      'Ур. 3: -40% расхода ION · -45% износа щита ISM',
    ],
    buildCosts: [
      { alloys: 120, electronics: 55, iso: 12, scienceData: 95 },
      { alloys: 260, electronics: 125, iso: 42, scienceData: 240 },
      { alloys: 460, electronics: 230, iso: 95, scienceData: 480 },
    ],
  },
  {
    key: 'antimatterCatalyst',
    name: 'Катализатор антиматерии (AM-инжектор)',
    shortDesc: 'Микровпрыск антипротонов усиливает тягу и удельный импульс ионного ускорителя.',
    levelEffects: [
      'Ур. 1: +18% v_ion · +15% тяга ионников',
      'Ур. 2: +35% v_ion · +30% тяга ионников',
      'Ур. 3: +55% v_ion · +45% тяга ионников',
    ],
    buildCosts: [
      { alloys: 135, electronics: 70, iso: 24, scienceData: 120 },
      { alloys: 295, electronics: 155, iso: 62, scienceData: 290 },
      { alloys: 520, electronics: 280, iso: 135, scienceData: 560 },
    ],
  },
  {
    key: 'quantumObservatory',
    name: 'Квантовая обсерватория дальнего космоса',
    shortDesc: 'Многократно расширяет радиус сканирования до туманностей и повышает Data за достопримечательности.',
    levelEffects: [
      'Ур. 1: +140 св.л к радиусу · +25% Data за достоприм.',
      'Ур. 2: +480 св.л к радиусу · +55% Data за достоприм.',
      'Ур. 3: +1300 св.л к радиусу · +90% Data за достоприм.',
    ],
    buildCosts: [
      { alloys: 95, electronics: 80, iso: 14, scienceData: 110 },
      { alloys: 210, electronics: 175, iso: 46, scienceData: 260 },
      { alloys: 390, electronics: 310, iso: 105, scienceData: 510 },
    ],
  },
  {
    key: 'cryoBayExpansion',
    name: 'Автономный криоблок и регенератор стазиса',
    shortDesc: 'Дублирующий криоконтур верфи Земли для многодесятилетних рейсов к сверхгигантам.',
    levelEffects: [
      'Ур. 1: -22% усталости стазиса и износа синтетиков',
      'Ур. 2: -40% усталости стазиса и износа синтетиков',
      'Ур. 3: -55% усталости стазиса и износа синтетиков',
    ],
    buildCosts: [
      { alloys: 105, electronics: 65, iso: 16, scienceData: 95 },
      { alloys: 235, electronics: 145, iso: 48, scienceData: 230 },
      { alloys: 420, electronics: 260, iso: 100, scienceData: 450 },
    ],
  },
];

export interface ModuleDefinition {
  key: ModuleKey;
  name: string;
  shortDesc: string;
  tierEffects: [string, string, string, string, string];
  upgradeCosts: {
    alloys: number;
    electronics: number;
    iso: number;
    scienceData: number;
  }[]; // index 0 = cost to go 1->2, index 3 = cost to go 4->5
}

export const MODULE_DEFINITIONS: ModuleDefinition[] = [
  {
    key: 'liquidDrive',
    name: 'Жидкостные двигатели (ЖРД)',
    shortDesc: 'Ускорение a_liq, удельный импульс v_liq и потолок форсажа β_liq.',
    tierEffects: [
      'T1: 0.8g · v_liq 0.08c · β_liq ≤ 0.08',
      'T2: 1.3g · v_liq 0.12c · β_liq ≤ 0.12',
      'T3: 1.8g · v_liq 0.16c · β_liq ≤ 0.16',
      'T4: 2.4g · v_liq 0.21c · β_liq ≤ 0.20',
      'T5: 3.0g · v_liq 0.25c · β_liq ≤ 0.25',
    ],
    upgradeCosts: [
      { alloys: 90, electronics: 30, iso: 0, scienceData: 55 },
      { alloys: 195, electronics: 78, iso: 24, scienceData: 155 },
      { alloys: 340, electronics: 155, iso: 62, scienceData: 320 },
      { alloys: 560, electronics: 270, iso: 135, scienceData: 580 },
    ],
  },
  {
    key: 'ionDrive',
    name: 'Релятивистский ионный ускоритель',
    shortDesc: 'Тяга a_ion, эффективность v_ion и максимальная скорость β_max до 0.9999.',
    tierEffects: [
      'T1: 0.05g · v_ion 0.45c · β_max 0.45',
      'T2: 0.12g · v_ion 0.95c · β_max 0.72',
      'T3: 0.22g · v_ion 1.80c · β_max 0.90',
      'T4: 0.34g · v_ion 2.90c · β_max 0.985',
      'T5: 0.45g · v_ion 4.00c · β_max 0.9999',
    ],
    upgradeCosts: [
      { alloys: 105, electronics: 45, iso: 0, scienceData: 75 },
      { alloys: 230, electronics: 110, iso: 34, scienceData: 210 },
      { alloys: 410, electronics: 210, iso: 85, scienceData: 420 },
      { alloys: 680, electronics: 360, iso: 175, scienceData: 760 },
    ],
  },
  {
    key: 'ismShield',
    name: 'Лобовой щит ISM',
    shortDesc: 'Магнитная и абляционная защита от пыли и протонов на высоких β.',
    tierEffects: [
      'T1: Рейтинг 1.0× (до β ~ 0.50)',
      'T2: Рейтинг 1.9× (до β ~ 0.75)',
      'T3: Рейтинг 3.2× (до β ~ 0.92)',
      'T4: Рейтинг 5.2× (до β ~ 0.985)',
      'T5: Рейтинг 8.5× (до β = 0.9999)',
    ],
    upgradeCosts: [
      { alloys: 95, electronics: 38, iso: 0, scienceData: 60 },
      { alloys: 210, electronics: 95, iso: 28, scienceData: 175 },
      { alloys: 380, electronics: 185, iso: 76, scienceData: 360 },
      { alloys: 620, electronics: 310, iso: 155, scienceData: 660 },
    ],
  },
  {
    key: 'reactor',
    name: 'Термоядерный реактор',
    shortDesc: 'Бюджет мощности (МВт): усиливает тягу ионников, электролиз и стазис.',
    tierEffects: [
      'T1: 120 МВт (базовый режим)',
      'T2: 240 МВт (+15% тяга ионников и завод)',
      'T3: 420 МВт (+30% тяга ионников и завод)',
      'T4: 680 МВт (+48% тяга ионников и завод)',
      'T5: 1050 МВт (+68% тяга ионников и завод)',
    ],
    upgradeCosts: [
      { alloys: 85, electronics: 40, iso: 8, scienceData: 65 },
      { alloys: 190, electronics: 105, iso: 36, scienceData: 190 },
      { alloys: 345, electronics: 195, iso: 88, scienceData: 380 },
      { alloys: 560, electronics: 330, iso: 165, scienceData: 680 },
    ],
  },
  {
    key: 'tanks',
    name: 'Криотанки и баки',
    shortDesc: 'Увеличивает ёмкость LH2/LOX, ION и грузового трюма сырья.',
    tierEffects: [
      'T1: 420 т LH2/LOX · 420 т ION',
      'T2: 720 т LH2/LOX · 760 т ION',
      'T3: 1150 т LH2/LOX · 1250 т ION',
      'T4: 1750 т LH2/LOX · 1950 т ION',
      'T5: 2600 т LH2/LOX · 3000 т ION',
    ],
    upgradeCosts: [
      { alloys: 110, electronics: 24, iso: 0, scienceData: 40 },
      { alloys: 230, electronics: 58, iso: 18, scienceData: 120 },
      { alloys: 400, electronics: 120, iso: 48, scienceData: 260 },
      { alloys: 640, electronics: 210, iso: 105, scienceData: 480 },
    ],
  },
  {
    key: 'stasisSystem',
    name: 'Система стазиса и СЖО',
    shortDesc: 'Снижает усталость 20 криокапсул на больших τ и расход LOX бодрствующими.',
    tierEffects: [
      'T1: 1.0× защита стазиса · 0.044 т LOX/д на 20 чел.',
      'T2: 1.45× защита · -18% расход LOX',
      'T3: 2.05× защита · -34% расход LOX',
      'T4: 2.85× защита · -48% расход LOX',
      'T5: 3.90× защита · -60% расход LOX',
    ],
    upgradeCosts: [
      { alloys: 75, electronics: 42, iso: 0, scienceData: 60 },
      { alloys: 170, electronics: 98, iso: 26, scienceData: 165 },
      { alloys: 310, electronics: 185, iso: 68, scienceData: 340 },
      { alloys: 500, electronics: 310, iso: 130, scienceData: 600 },
    ],
  },
  {
    key: 'interferometer',
    name: 'Дальний интерферометр',
    shortDesc: 'Дальность и точность прогноза звёздных систем на карте сектора.',
    tierEffects: [
      'T1: радиус 32 св.л · базовая точность',
      'T2: радиус 50 св.л · средняя точность',
      'T3: радиус 68 св.л · высокая точность',
      'T4: радиус 86 св.л · точный спектральный анализ',
      'T5: радиус 104 св.л · суб-процентная точность',
    ],
    upgradeCosts: [
      { alloys: 70, electronics: 48, iso: 0, scienceData: 70 },
      { alloys: 160, electronics: 112, iso: 24, scienceData: 180 },
      { alloys: 290, electronics: 205, iso: 62, scienceData: 365 },
      { alloys: 460, electronics: 340, iso: 128, scienceData: 630 },
    ],
  },
  {
    key: 'droneFactory',
    name: 'Ангар дронов, манипуляторы и завод',
    shortDesc: 'Лимит дронов и зондов DSS, скорость добычи и КПД электролиза H2O → LH2/LOX.',
    tierEffects: [
      'T1: лимит 6+6 дронов · 36 зондов · КПД 1.0×',
      'T2: лимит 10+10 дронов · 48 зондов · КПД 1.35×',
      'T3: лимит 14+14 дронов · 64 зонда · КПД 1.75×',
      'T4: лимит 18+18 дронов · 84 зонда · КПД 2.25×',
      'T5: лимит 24+24 дронов · 120 зондов · КПД 2.90×',
    ],
    upgradeCosts: [
      { alloys: 95, electronics: 38, iso: 0, scienceData: 55 },
      { alloys: 205, electronics: 92, iso: 22, scienceData: 155 },
      { alloys: 360, electronics: 175, iso: 58, scienceData: 320 },
      { alloys: 570, electronics: 300, iso: 120, scienceData: 570 },
    ],
  },
];

export function getTankCapacities(tanksTier: number) {
  const lh2Cap = [420, 720, 1150, 1750, 2600][tanksTier - 1] ?? 420;
  const ionCap = [420, 760, 1250, 1950, 3000][tanksTier - 1] ?? 420;
  const cargoCap = [600, 1000, 1600, 2400, 3600][tanksTier - 1] ?? 600;
  return { lh2Cap, ionCap, cargoCap };
}

export function getDroneLimits(factoryTier: number) {
  const maxEach = [6, 10, 14, 18, 24][factoryTier - 1] ?? 6;
  const maxProbes = [36, 48, 64, 84, 120][factoryTier - 1] ?? 36;
  const factoryEff = [1.0, 1.35, 1.75, 2.25, 2.9][factoryTier - 1] ?? 1.0;
  return { maxSkimmers: maxEach, maxDrills: maxEach, maxProbes, factoryEff };
}

export function getReactorPowerMw(reactorTier: number): number {
  return [120, 240, 420, 680, 1050][reactorTier - 1] ?? 120;
}

export function getDriveSpecs(state: GameState): DriveSpecs {
  const m = state.modules;
  const mass = getShipMassBreakdown(state);
  const st = getStationSystemBonuses(state);

  const baseALiqG = [0.8, 1.3, 1.8, 2.4, 3.0][m.liquidDrive - 1] ?? 0.8;
  const aLiqG = Number((baseALiqG * mass.accelFactor).toFixed(3));
  const vLiqC = [0.08, 0.12, 0.16, 0.21, 0.25][m.liquidDrive - 1] ?? 0.08;
  const maxBetaLiq = [0.08, 0.12, 0.16, 0.2, 0.25][m.liquidDrive - 1] ?? 0.08;

  const reactorMult = [1.0, 1.15, 1.3, 1.48, 1.68][m.reactor - 1] ?? 1.0;
  const baseAIonG = [0.05, 1.2e-1, 0.22, 0.34, 0.45][m.ionDrive - 1] ?? 0.05;
  const aIonG = Number((baseAIonG * Math.min(1.35, reactorMult) * st.aIonBoost * mass.accelFactor).toFixed(3));
  const baseVIonC = [0.45, 0.95, 1.8, 2.9, 4.0][m.ionDrive - 1] ?? 0.45;
  const vIonC = Number((baseVIonC * st.vIonBoost).toFixed(3));
  const maxBetaIon = [0.45, 0.72, 0.9, 0.985, 0.9999][m.ionDrive - 1] ?? 0.45;

  const shieldRating = [1.0, 1.9, 3.2, 5.2, 8.5][m.ismShield - 1] ?? 1.0;
  const stasisRating = [1.0, 1.45, 2.05, 2.85, 3.9][m.stasisSystem - 1] ?? 1.0;

  const shieldSynBonus = Math.min(0.5, state.syntheticAllocation.SHIELD * 0.025);
  const stasisSynBonus = Math.min(0.5, state.syntheticAllocation.STASIS * 0.025);
  const awakeCrewCount = state.crew
    .filter((g) => !g.inStasis)
    .reduce((sum, g) => sum + g.count, 0);

  // Use effectiveDryMassT scaled moderately (120 + 0.55 * cargoMass) so cargo strongly impacts fuel
  // while keeping early Sol -> Alpha Centauri launches playable with initial supplies.
  const effectiveRocketMassT = Number((mass.baseHullMassT + mass.cargoMassT * 0.55).toFixed(1));

  return {
    aLiqG,
    vLiqC,
    maxBetaLiq,
    aIonG,
    vIonC,
    maxBetaIon,
    dryMassT: effectiveRocketMassT,
    shieldRating,
    stasisRating,
    shieldSynBonus,
    stasisSynBonus,
    awakeCrewCount,
    ionFuelMult: st.ionFuelMult,
    ismLoadMult: st.ismLoadMult,
    stasisStressMult: st.stasisStressMult,
  };
}

/**
 * Daily LOX consumption in tons for currently awake humans.
 */
export function getDailyLoxConsumption(crew: CrewGroup[], stasisTier: number): number {
  const awakeCount = crew.filter((g) => !g.inStasis).reduce((s, g) => s + g.count, 0);
  if (awakeCount === 0) return 0;
  const effMult = [1.0, 0.82, 0.66, 0.52, 0.4][stasisTier - 1] ?? 1.0;
  // 20 awake humans at T1 consume ~0.044 t/day (~16 t/year)
  return Number((awakeCount * 0.0022 * effMult).toFixed(4));
}

export function getCrewBonuses(crew: CrewGroup[]) {
  const astroAwake = crew.find((c) => c.id === 'ASTRO' && !c.inStasis) != null;
  const xenoAwake = crew.find((c) => c.id === 'XENO' && !c.inStasis) != null;
  const engAwake = crew.find((c) => c.id === 'ENG' && !c.inStasis) != null;
  const medAwake = crew.find((c) => c.id === 'MED' && !c.inStasis) != null;

  const scanSpeedMult = 1 + (astroAwake ? 0.8 : 0) + (xenoAwake ? 0.7 : 0);
  const scienceDataMult = 1 + (astroAwake ? 0.9 : 0) + (xenoAwake ? 1.1 : 0); // up to 3.0x
  const upgradeCostMult = engAwake ? 0.82 : 1.0; // -18% upgrade costs when engineers are awake

  return {
    astroAwake,
    xenoAwake,
    engAwake,
    medAwake,
    scanSpeedMult,
    scienceDataMult,
    upgradeCostMult,
  };
}

export function getSyntheticBonuses(alloc: SyntheticAllocation) {
  return {
    stasisCarePct: Math.min(50, alloc.STASIS * 2.5),
    shieldMaintPct: Math.min(50, alloc.SHIELD * 2.5),
    droneYieldMult: 1 + alloc.DRONES * 0.045,
    droneSafetyPct: Math.min(60, alloc.DRONES * 3.0),
    factorySpeedMult: 1 + alloc.FACTORY * 0.05,
    sciencePassiveMult: 1 + alloc.SCIENCE * 0.04,
  };
}

export function normalizeAllocation(
  alloc: SyntheticAllocation,
  workingTotal: number
): SyntheticAllocation {
  const keys: (keyof SyntheticAllocation)[] = ['STASIS', 'SHIELD', 'DRONES', 'FACTORY', 'SCIENCE'];
  const next: SyntheticAllocation = { ...alloc };
  let sum = keys.reduce((acc, k) => acc + next[k], 0);
  while (sum > workingTotal) {
    // Reduce from largest sector first
    let maxKey = keys[0];
    for (const k of keys) {
      if (next[k] > next[maxKey]) maxKey = k;
    }
    if (next[maxKey] <= 0) break;
    next[maxKey] -= 1;
    sum -= 1;
  }
  return next;
}

export function createInitialGameState(): GameState {
  // Pre-seed Sol system exploration so Earth is recognized immediately
  const stars = getSectorStars();
  const sol = stars.find((s) => s.id === 'sol')!;
  const solSys = generateStarSystem(sol);
  const initialOrbital = createInitialOrbitalState(sol, solSys, 'sol-earth', 'HIGH_ORBIT', 0);

  const initialExploration: Record<string, BodyExplorationState> = {
    'sol-earth': {
      orbitalScanPct: 100,
      deepScanPct: 100,
      certified: true,
      transmittedToEarth: true,
      discoveredEarthYear: 2950.0,
      discoveredTau: 0,
      iceMined: 0,
      oreMined: 0,
      rareMined: 0,
      isoMined: 0,
    },
  };

  const initialLog: LogEntry[] = [
    {
      id: 'log-init-1',
      earthYear: 2950.0,
      shipTau: 0,
      category: 'NAV',
      message: 'Экспедиционный корабль EXODUS-1 выведен на опорную орбиту Земли (Sol, 2950.0). Все системы номинальны.',
    },
    {
      id: 'log-init-2',
      earthYear: 2950.0,
      shipTau: 0,
      category: 'CREW',
      message: 'Экипаж из 20 специалистов готов к криостазису. 50 синтетиков распределены по 5 отсекам обслуживания.',
    },
  ];

  return {
    version: SAVE_VERSION,
    activeScreen: 'system',
    earthYear: 2950.0,
    shipTau: 0,
    systemDay: 0,
    currentStarId: 'sol',
    currentBodyId: 'sol-earth',
    orbitRegime: 'HIGH_ORBIT',
    landedSiteId: null,
    visitedStarIds: ['sol'],
    longRangeScans: {},
    bodyExploration: initialExploration,
    bodyDss: {
      'sol-earth': {
        coveragePct: 100,
        probesUsed: 0,
        efficiencyBonusAwarded: false,
        impacts: [],
        passiveRadarPct: 100,
      },
    },
    siteStates: {},
    activeTasks: [],
    resources: {
      lh2Lox: 260, // Enough for immediate jump to Alpha Centauri + Sol maneuvers
      ionFuel: 280, // Enough for immediate relativistic ion acceleration
      ice: 90,
      ore: 110,
      rare: 40,
      iso: 6,
      alloys: 95,
      electronics: 42,
      scienceData: 30,
    },
    hullPct: 100,
    shieldPct: 100,
    skimmerDrones: 4,
    drillDrones: 4,
    surfaceProbes: 24,
    syntheticsWorking: 50,
    syntheticsTotal: 50,
    syntheticAllocation: {
      STASIS: 10,
      SHIELD: 10,
      DRONES: 12,
      FACTORY: 10,
      SCIENCE: 8,
    },
    crew: [
      {
        id: 'ASTRO',
        title: 'Астрофизики',
        roleDesc: 'Ускоряют орбитальное сканирование и умножают научные данные.',
        count: 5,
        inStasis: true,
        bioAgeYears: 31.0,
        healthPct: 100,
        stasisFatiguePct: 0,
      },
      {
        id: 'XENO',
        title: 'Ксенобиологи',
        roleDesc: 'Открывают биосигнатуры; обязательны для сертификации обитаемых миров.',
        count: 5,
        inStasis: true,
        bioAgeYears: 29.5,
        healthPct: 100,
        stasisFatiguePct: 0,
      },
      {
        id: 'ENG',
        title: 'Геологи и инженеры',
        roleDesc: 'Снижают стоимость модернизации модулей Tier 2–5 на 18%.',
        count: 5,
        inStasis: true,
        bioAgeYears: 32.0,
        healthPct: 100,
        stasisFatiguePct: 0,
      },
      {
        id: 'MED',
        title: 'Медики и стазис-техники',
        roleDesc: 'Проводят медосмотр после прыжков, снимая усталость стазис-капсул.',
        count: 5,
        inStasis: true,
        bioAgeYears: 30.5,
        healthPct: 100,
        stasisFatiguePct: 0,
      },
    ],
    modules: {
      liquidDrive: 1,
      ionDrive: 1,
      ismShield: 1,
      reactor: 1,
      tanks: 1,
      stasisSystem: 1,
      interferometer: 1,
      droneFactory: 1,
    },
    stationSystems: {
      magneticSail: 0,
      antimatterCatalyst: 0,
      quantumObservatory: 0,
      cryoBayExpansion: 0,
    },
    documentedLandmarks: {},
    discoveredRogueIds: [],
    irScanCones: [],
    enRouteRogueAlert: null,
    chemosyntheticDiscoveries: {},
    interstellarFlight: null,
    intraTransfer: null,
    orbital: initialOrbital,
    systemTimeSpeed: 1 / 24, // Default: 1 hour/sec (smooth, realistic pace)
    radioPackets: [],
    log: initialLog,
    activeIncident: null,
    checklist: {
      dismissed: false,
      inspectedSol: true,
      gatheredResource: false,
      scannedStar: false,
      completedFirstJump: false,
    },
    stats: {
      totalDistanceLy: 0,
      jumpsCompleted: 0,
      worldsScanned: 1,
      worldsCertified: 0,
      landmarksDocumented: 0,
      incidentsResolved: 0,
    },
  };
}

export function loadGameState(): GameState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialGameState();
    const parsed = JSON.parse(raw) as Partial<GameState>;
    if (!parsed || !parsed.resources || !parsed.crew) {
      return createInitialGameState();
    }
    // Seamless migration from v2/v3/v4/v5 so existing players keep their expedition!
    if (
      parsed.version === 2 ||
      parsed.version === 3 ||
      parsed.version === 4 ||
      parsed.version === SAVE_VERSION
    ) {
      const defaults = createInitialGameState();
      const starId = parsed.currentStarId ?? defaults.currentStarId;
      const bodyId = parsed.currentBodyId ?? defaults.currentBodyId;
      const orbitRegime = parsed.orbitRegime ?? 'HIGH_ORBIT';
      const systemDay = parsed.systemDay ?? 0;

      let orbital = parsed.orbital ?? null;
      if (!orbital || orbital.starId !== starId) {
        const stars = getSectorStars();
        const star = stars.find((s) => s.id === starId) || stars[0];
        const sys = generateStarSystem(star);
        orbital = createInitialOrbitalState(star, sys, bodyId, orbitRegime, systemDay);
      }

      // Migrate legacy siteStates so activePad and scanProgressPct exist cleanly
      const migratedSites: GameState['siteStates'] = {};
      if (parsed.siteStates) {
        for (const [sid, st] of Object.entries(parsed.siteStates)) {
          migratedSites[sid] = {
            probed: Boolean(st?.probed),
            scanProgressPct: typeof st?.scanProgressPct === 'number' ? st.scanProgressPct : st?.probed ? 100 : 0,
            radarRevealed: Boolean(st?.radarRevealed),
            iceMined: st?.iceMined ?? 0,
            oreMined: st?.oreMined ?? 0,
            rareMined: st?.rareMined ?? 0,
            isoMined: st?.isoMined ?? 0,
            deployedDrills: st?.deployedDrills ?? 0,
            deployedSkimmers: st?.deployedSkimmers ?? 0,
            activePad: st?.activePad ?? null,
            evaSampled: st?.evaSampled,
          };
        }
      }

      const migratedProbes =
        typeof parsed.surfaceProbes === 'number'
          ? parsed.version !== undefined && parsed.version < 5 && parsed.surfaceProbes <= 6
            ? 24
            : parsed.surfaceProbes
          : 24;

      return {
        ...defaults,
        ...parsed,
        version: SAVE_VERSION,
        orbitRegime,
        landedSiteId: parsed.landedSiteId ?? null,
        bodyDss: {
          ...defaults.bodyDss,
          ...(parsed.bodyDss ?? {}),
        },
        siteStates: migratedSites,
        activeTasks: Array.isArray(parsed.activeTasks) ? parsed.activeTasks : [],
        surfaceProbes: migratedProbes,
        intraTransfer: null,
        orbital,
        stationSystems: {
          ...defaults.stationSystems,
          ...(parsed.stationSystems ?? {}),
        },
        documentedLandmarks: parsed.documentedLandmarks ?? {},
        discoveredRogueIds: Array.isArray(parsed.discoveredRogueIds) ? parsed.discoveredRogueIds : [],
        irScanCones: Array.isArray(parsed.irScanCones) ? parsed.irScanCones : [],
        enRouteRogueAlert: parsed.enRouteRogueAlert ?? null,
        chemosyntheticDiscoveries: parsed.chemosyntheticDiscoveries ?? {},
        stats: {
          ...defaults.stats,
          ...(parsed.stats ?? {}),
        },
      } as GameState;
    }
    return createInitialGameState();
  } catch {
    return createInitialGameState();
  }
}

export function saveGameState(state: GameState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function pushLog(
  state: GameState,
  category: LogEntry['category'],
  message: string
): LogEntry[] {
  const entry: LogEntry = {
    id: `log-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    earthYear: Number(state.earthYear.toFixed(2)),
    shipTau: Number(state.shipTau.toFixed(2)),
    category,
    message,
  };
  return [entry, ...state.log].slice(0, 180);
}
