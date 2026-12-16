import type { HybridFlightPlan } from '../engine/relativity';
import type { TransferMode } from '../engine/orbits';

export type ScreenId =
  | 'starmap'
  | 'flight'
  | 'system'
  | 'operations'
  | 'crew'
  | 'engineering'
  | 'archive';

export type SpectralClass =
  | 'O'
  | 'B'
  | 'A'
  | 'F'
  | 'G'
  | 'K'
  | 'M'
  | 'L'
  | 'T'
  | 'Y'
  | 'D'
  | 'NS'
  | 'FFP';

export interface LongRangeScanResult {
  scannedAtTier: number;
  confidencePct: number; // 25..99
  estimatedGasGiants: string; // e.g., "1–2" or "Высокая вероятность"
  estimatedIceBodies: string;
  hzSignature: 'NONE' | 'WEAK' | 'PROMISING' | 'STRONG';
  estimatedEsiMin: number | null;
  estimatedEsiMax: number | null;
  scanNotes: string;
}

export type LandmarkKind =
  | 'SUPERGIANT'
  | 'NEBULA'
  | 'PULSAR'
  | 'GIANT_STAR'
  | 'PROTO_DISK'
  | 'CLUSTER';

export interface LandmarkInfo {
  kind: LandmarkKind;
  subtitle: string;
  description: string;
  scienceObjective: string;
  scienceReward: number;
  isoReward: number;
  accentColor: string;
}

export type RogueKind = 'FFP_GIANT' | 'BROWN_DWARF' | 'ROGUE_SUPER_EARTH';

export type BinaryType = 'SINGLE' | 'CLOSE_P' | 'WIDE_S';

export interface StarNode {
  id: string;
  name: string;
  catalog: string;
  spectral: SpectralClass;
  tempK: number;
  luminositySolar: number;
  massSolar: number;
  radiusSolar: number;
  x: number; // ly from Sol
  y: number; // ly from Sol
  z: number; // ly from Sol
  distFromSol: number;
  seed: number;
  isReal: boolean;
  hasGuaranteedHabitable?: boolean;
  landmark?: LandmarkInfo;
  isRogue?: boolean;
  rogueKind?: RogueKind;
  binaryType?: BinaryType;
  isGiantStar?: boolean;
  starSubtypeLabel?: string;
  companionSpectral?: SpectralClass;
  companionTempK?: number;
  companionMassSolar?: number;
  companionRadiusSolar?: number;
  companionLuminositySolar?: number;
  companionSeparationAu?: number;
}

export type BodyKind =
  | 'STAR'
  | 'ROCKY'
  | 'TERRESTRIAL'
  | 'GAS_GIANT'
  | 'ICE_GIANT'
  | 'DWARF_PLANET'
  | 'ICE_MOON'
  | 'ROCKY_MOON'
  | 'RING'
  | 'ASTEROID_BELT'
  | 'ICE_BELT'
  | 'COMET';

export interface BodyResources {
  ionRichness: number; // 0..100 (gas/ice giants)
  iceReserve: number; // tons remaining
  oreReserve: number;
  rareReserve: number;
  isoReserve: number;
}

export interface CelestialBody {
  id: string;
  starId: string;
  name: string;
  kind: BodyKind;
  parentBodyId?: string; // If moon, parent planet id (rendered near parent or as selectable target)
  orbitAu: number;
  initialAngleRad: number;
  eccentricity: number;
  radiusEarth: number;
  massEarth: number;
  gravityG: number;
  tempK: number;
  atmosphere: string;
  waterPresence: 'Нет' | 'Следы льда' | 'Подлёдный океан' | 'Жидкие океаны' | 'Плотная атмосфера';
  inHabitableZone: boolean;
  trueEsi: number; // 0..1
  hazards: string[];
  biosignature: string | null;
  color: string;
  resources: BodyResources;
  moonOrbitKm?: number; // Exact semi-major axis around parent planet/body in km
  moonPeriodDays?: number; // Exact orbital period around parent in Earth days
  retrograde?: boolean; // Retrograde orbit (e.g., Triton around Neptune)
  argPeriRad?: number; // Argument of periapsis (rad) for eccentric orbits (comets)
  beltSpectralType?: 'C' | 'S' | 'M' | 'MIXED';
  ringComposition?: 'ICE' | 'SILICATE' | 'METALLIC';
  ringInnerR?: number; // Multiples of parent radius
  ringOuterR?: number;
  internalHeatK?: number; // Internal heat temperature for IR thermal viewport
  tidallyLocked?: boolean;
  starMassSolar?: number;
  starLuminositySolar?: number;
  starRadiusSolar?: number;
  starTempK?: number;
  starComponent?: 'A' | 'B';
  isChemosyntheticOcean?: boolean;
}

export interface StarSystemData {
  starId: string;
  hzInnerAu: number;
  hzOuterAu: number;
  bodies: CelestialBody[];
}

export interface BodyExplorationState {
  orbitalScanPct: number; // 0..100
  deepScanPct: number; // 0..100
  certified: boolean;
  transmittedToEarth: boolean;
  discoveredEarthYear?: number;
  discoveredTau?: number;
  iceMined: number;
  oreMined: number;
  rareMined: number;
  isoMined: number;
}

export type CrewSpecialty = 'ASTRO' | 'XENO' | 'ENG' | 'MED';

export interface CrewGroup {
  id: CrewSpecialty;
  title: string;
  roleDesc: string;
  count: number; // 5 per group = 20 total
  inStasis: boolean;
  bioAgeYears: number; // starts ~30
  healthPct: number; // 0..100
  stasisFatiguePct: number; // 0..100
}

export type SyntheticSector = 'STASIS' | 'SHIELD' | 'DRONES' | 'FACTORY' | 'SCIENCE';

export interface SyntheticAllocation {
  STASIS: number;
  SHIELD: number;
  DRONES: number;
  FACTORY: number;
  SCIENCE: number;
}

export type ModuleKey =
  | 'liquidDrive'
  | 'ionDrive'
  | 'ismShield'
  | 'reactor'
  | 'tanks'
  | 'stasisSystem'
  | 'interferometer'
  | 'droneFactory';

export type ShipModules = Record<ModuleKey, number>; // Tier 1..5

export type StationSystemKey =
  | 'magneticSail'
  | 'antimatterCatalyst'
  | 'quantumObservatory'
  | 'cryoBayExpansion';

export type StationSystems = Record<StationSystemKey, number>; // Level 0..3 (built only at Earth Orbital Shipyard)

export interface ShipResources {
  lh2Lox: number; // Liquid fuel + breathable LOX (tons)
  ionFuel: number; // Ion propellant / Xe-H2 / He-3 (tons)
  ice: number; // H2O ice raw (tons)
  ore: number; // Silicates & iron (tons)
  rare: number; // Heavy & rare-earth metals (tons)
  iso: number; // Exotic isotopes (tons)
  alloys: number; // Refined structural alloys (tons)
  electronics: number; // Refined composites & electronics (units/tons)
  scienceData: number; // Scientific data points (TB / Data)
}

export interface ActiveInterstellarFlight {
  fromStarId: string;
  toStarId: string;
  targetName: string;
  targetTempK: number;
  targetRadiusSolar: number;
  plan: HybridFlightPlan;
  tau: number;
  startEarthYear: number;
  startShipTau: number;
  startLh2Lox: number;
  startIonFuel: number;
  startShieldPct: number;
  startStasisFatigueAvg: number;
  speedMult: number; // 0.25 | 1 | 4 | 16
  paused: boolean;
  incidentsTriggered: number;
  nextIncidentTau: number | null;
}

export interface ActiveIntraTransfer {
  targetBodyId: string;
  targetBodyName: string;
  mode: TransferMode;
  fromX: number;
  fromY: number;
  startDay: number;
  durationDays: number;
  progressDays: number;
  deltaVKms: number;
  fuelLiqSpent: number;
  fuelIonSpent: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type EngineMode = 'LIQUID' | 'ION';

export type OrbitalControlMode = 'AUTOPILOT' | 'MANUAL';

export type SasMode =
  | 'PROGRADE'
  | 'RETROGRADE'
  | 'NORMAL'
  | 'ANTI_NORMAL'
  | 'RADIAL_IN'
  | 'RADIAL_OUT'
  | 'TARGET'
  | 'FREE';

export type AutopilotPhase =
  | 'WAIT_NODE'
  | 'BURN_1'
  | 'WAIT_NODE_2'
  | 'BURN_2'
  | 'WAIT_WINDOW'
  | 'EJECTION_BURN'
  | 'COAST_CRUISE'
  | 'MCC_BURN'
  | 'CAPTURE_WAIT'
  | 'CAPTURE_BURN';

export interface AutopilotProgram {
  kind: 'ORBIT_ADJUST' | 'INTERPLANETARY';
  phase: AutopilotPhase;
  engineMode: EngineMode;
  targetBodyId: string;
  targetBodyName: string;
  targetPeKm: number;
  targetApKm: number;
  targetIncDeg: number;
  aggressiveness: number; // 0..1 for interplanetary
  /** Scheduled maneuver start time in systemDay */
  nextBurnDay: number;
  /** Scheduled arrival time in systemDay (for interplanetary) */
  arrivalDay: number;
  /** Desired Δv vector in current parent frame (m/s) */
  plannedDvVec: Vec3;
  /** Remaining Δv magnitude (m/s) */
  remainingDvMps: number;
  /** Total initial Δv estimate for progress display */
  totalDvMps: number;
  /** Optional departure body id so MCC knows when ship entered heliocentric cruise */
  departureParentId: string;
  /** Auto time-warp enabled during waiting/coasting */
  autoWarp: boolean;
  /** Status text shown in HUD */
  statusLabel: string;
}

export interface OrbitalShipState {
  starId: string;
  parentId: string;
  /** Position relative to parentId in SI meters (ecliptic X,Z; North +Y) */
  r: Vec3;
  /** Velocity relative to parentId in SI m/s */
  v: Vec3;
  /** Unit forward nose vector in world coordinates */
  attitude: Vec3;
  engineMode: EngineMode;
  /** 0..1 throttle */
  throttle: number;
  sasMode: SasMode;
  controlMode: OrbitalControlMode;
  targetBodyId: string | null;
  autopilot: AutopilotProgram | null;
}

export interface RadioPacket {
  id: string;
  kind?: 'WORLD' | 'LANDMARK' | 'CHEMOSYNTHETIC';
  starId: string;
  starName: string;
  bodyId: string;
  bodyName: string;
  esi: number;
  sentEarthYear: number;
  distanceLy: number;
  arrivalEarthYear: number;
  biosignature: string | null;
}

export interface LogEntry {
  id: string;
  earthYear: number;
  shipTau: number;
  category: 'NAV' | 'SCI' | 'OPS' | 'CREW' | 'ENG' | 'ALERT';
  message: string;
}

export interface IncidentOption {
  id: string;
  label: string;
  detail: string;
  costHint: string;
  disabled?: boolean;
}

export interface ActiveIncident {
  id: string;
  kind: 'ISM_DUST' | 'STASIS_DRIFT' | 'SOLAR_FLARE' | 'SKIMMER_SHEAR';
  title: string;
  description: string;
  telemetryNote: string;
  options: IncidentOption[];
}

export interface ChecklistState {
  dismissed: boolean;
  inspectedSol: boolean;
  gatheredResource: boolean;
  scannedStar: boolean;
  completedFirstJump: boolean;
}

export type OrbitRegime = 'HIGH_ORBIT' | 'LOW_ORBIT' | 'SURFACE';

export type ResourceFilterKey = 'COVERAGE' | 'ICE' | 'ORE' | 'RARE' | 'ISO' | 'ION' | 'TURB';

export interface DssProbeImpact {
  latDeg: number;
  lonDeg: number;
  radiusDeg: number;
  gravBend: boolean;
}

export interface BodyDssState {
  coveragePct: number; // 0..100
  probesUsed: number;
  efficiencyBonusAwarded: boolean;
  impacts: DssProbeImpact[];
  passiveRadarPct: number; // 0..100 fallback coverage
}

export interface ProbRange {
  minPct: number;
  maxPct: number;
  label: 'Нет' | 'Следы' | 'Низкая' | 'Средняя' | 'Высокая' | 'Аномалия';
}

export interface ActivePadState {
  padIndex: number;
  latDeg: number;
  lonDeg: number;
  veinRichnessMult: number; // e.g. 0.50 .. 2.25
  veinLabel: string;
  iceShare: number;
  oreShare: number;
  rareShare: number;
  isoShare: number;
  wellWearDays: number; // drives well-deepening efficiency 100% -> 40%
}

export interface SurfaceSite {
  id: string;
  bodyId: string;
  name: string;
  biome: string;
  latDeg: number; // -90..90
  lonDeg: number; // -180..180
  radiusDeg: number;
  focus: 'ICE' | 'ORE' | 'RARE' | 'ISO' | 'ION';
  richnessLabel: string;
  richnessMult: number;
  minRichnessMult: number;
  maxRichnessMult: number;
  hazardPct: number;
  // Underlying normalized potential [0..1] per resource (used for heatmap + vein rolls)
  iceWeight: number;
  oreWeight: number;
  rareWeight: number;
  isoWeight: number;
  ionRichness: number;
  scienceBonus: number;
}

export interface SiteRuntimeState {
  probed: boolean;
  scanProgressPct: number; // 0..100
  radarRevealed: boolean;
  iceMined: number;
  oreMined: number;
  rareMined: number;
  isoMined: number;
  deployedDrills: number;
  deployedSkimmers: number;
  activePad: ActivePadState | null;
  evaSampled?: boolean;
}

export type TaskSlot =
  | 'ORBIT'
  | 'SCANNER'
  | 'DRONES'
  | 'INTERFEROMETER'
  | 'FACTORY'
  | 'REPAIR'
  | 'UPGRADE'
  | 'CREW';

export type ShipTaskKind =
  | 'CHANGE_ORBIT'
  | 'RADAR_SWEEP'
  | 'LAUNCH_PROBE'
  | 'SCAN_BODY'
  | 'SCOUT_DEPLOY_DRONE'
  | 'EVA_SAMPLE'
  | 'BUSSARD_COLLECT'
  | 'SURVEY_LANDMARK'
  | 'LONG_RANGE_SCAN'
  | 'DEEP_IR_SCAN'
  | 'RING_HARVEST'
  | 'ELECTROLYZE_ICE'
  | 'SMELT_ORE'
  | 'REFINE_RARE'
  | 'REPAIR_HULL'
  | 'REPAIR_SHIELD'
  | 'REPAIR_SYNTHETICS'
  | 'BUILD_DRONE'
  | 'BUILD_PROBE'
  | 'UPGRADE_MODULE'
  | 'BUILD_STATION_SYSTEM'
  | 'STATION_REFUEL'
  | 'STATION_OVERHAUL'
  | 'STATION_SUPPLY'
  | 'CREW_STASIS_TOGGLE'
  | 'CREW_ALL_STASIS'
  | 'MEDICAL_CHECKUP';

export interface DeepIrScanCone {
  id: string;
  originX: number;
  originY: number;
  angleRad: number;
  halfWidthRad: number;
  rangeLy: number;
  earthYear: number;
  foundIds: string[];
}

export interface EnRouteRogueAlert {
  rogueId: string;
  rogueName: string;
  rogueKind: RogueKind;
  distanceLy: number;
  remainingToRogueLy: number;
  canIntercept: boolean;
  detectedAtTau: number;
}

export interface ShipTask {
  id: string;
  slot: TaskSlot;
  kind: ShipTaskKind;
  title: string;
  durationDays: number;
  progressDays: number;
  payload: Record<string, string | number | boolean>;
}

export interface GameState {
  version: number;
  activeScreen: ScreenId;
  earthYear: number; // Starts at 2950.0
  shipTau: number; // Ship proper time elapsed (years)
  systemDay: number; // Days elapsed in current star system (drives Kepler orbits)
  currentStarId: string;
  currentBodyId: string; // Current orbiting body in currentStarId
  orbitRegime: OrbitRegime; // HIGH_ORBIT | LOW_ORBIT | SURFACE
  landedSiteId: string | null; // Active landed site when orbitRegime === 'SURFACE'
  visitedStarIds: string[];
  longRangeScans: Record<string, LongRangeScanResult>;
  bodyExploration: Record<string, BodyExplorationState>;
  bodyDss: Record<string, BodyDssState>; // DSS surface probe coverage & impacts per body
  siteStates: Record<string, SiteRuntimeState>; // Keyed by SurfaceSite.id
  activeTasks: ShipTask[]; // Ongoing timed ship operations
  resources: ShipResources;
  hullPct: number; // 0..100
  shieldPct: number; // 0..100
  skimmerDrones: number;
  drillDrones: number;
  surfaceProbes: number; // Expendable lightweight DSS probes (0.1 t each, craftable in batches of 6)
  syntheticsWorking: number; // out of 50
  syntheticsTotal: number; // 50
  syntheticAllocation: SyntheticAllocation;
  crew: CrewGroup[];
  modules: ShipModules;
  stationSystems: StationSystems; // Specialized deep-space systems built at Earth Orbital Shipyard
  documentedLandmarks: Record<
    string,
    { earthYear: number; shipTau: number; dataEarned: number }
  >;
  discoveredRogueIds: string[];
  irScanCones: DeepIrScanCone[];
  enRouteRogueAlert: EnRouteRogueAlert | null;
  chemosyntheticDiscoveries: Record<
    string,
    { starName: string; bodyName: string; earthYear: number; shipTau: number; dataEarned: number }
  >;
  interstellarFlight: ActiveInterstellarFlight | null;
  intraTransfer: ActiveIntraTransfer | null;
  orbital: OrbitalShipState | null;
  systemTimeSpeed: number; // days per real second (0, 1/86400, 1/1440, 1/24, 0.25, 1, 10, 100)
  radioPackets: RadioPacket[];
  log: LogEntry[];
  activeIncident: ActiveIncident | null;
  checklist: ChecklistState;
  stats: {
    totalDistanceLy: number;
    jumpsCompleted: number;
    worldsScanned: number;
    worldsCertified: number;
    landmarksDocumented: number;
    incidentsResolved: number;
  };
}
