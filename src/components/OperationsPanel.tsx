import React, { useEffect, useMemo, useState } from 'react';
import {
  Radar,
  Crosshair,
  ArrowDownToLine,
  ArrowUpFromLine,
  Pickaxe,
  Wind,
  Microscope,
  Radio,
  Sun,
  AlertTriangle,
  CheckCircle2,
  Users,
  Play,
  Pause,
  Minus,
  Plus,
  RotateCcw,
  Compass,
  Sparkles,
  Building2,
  Eye,
  RefreshCw,
  Layers,
} from 'lucide-react';
import { getSectorStars, generateStarSystem } from '../engine/galaxyGen';
import { buildSystemGravityMap } from '../engine/orbitalPhysics';
import {
  computeBodyDssCoverage,
  evaluateOrbitAndLanding,
  getBodySurfaceSites,
  getDroneDeploySpecs,
  getGiantBandLiveConditions,
  getOrbitalDssProfile,
  getOrbitYieldMultiplier,
  getProvinceEstimates,
  getWellEfficiency,
  MAX_LANDING_GRAVITY_G,
} from '../engine/surfaceGen';
import {
  TIME_SPEED_PRESETS,
  formatDurationDays,
  getCrewBonuses,
  getOperationDurations,
  getShipMassBreakdown,
  getStationSystemBonuses,
  getSyntheticBonuses,
  getTankCapacities,
  isDockedAtEarthStation,
} from '../state/gameState';
import { PlanetaryGlobe, type ProbeFlightAnim } from './PlanetaryGlobe';
import type {
  BodyDssState,
  GameState,
  OrbitRegime,
  ProbRange,
  ResourceFilterKey,
  ScreenId,
  SiteRuntimeState,
  SurfaceSite,
} from '../types/game';

interface OperationsPanelProps {
  state: GameState;
  onChangeOrbitRegime: (nextRegime: OrbitRegime, siteId?: string) => void;
  onFireDssProbe: (latDeg: number, lonDeg: number, gravBend: boolean) => void;
  onOrbitalRadarSweep: () => void;
  onScoutDeployPad: (siteId: string, kind: 'DRILL' | 'SKIMMER', count: number) => void;
  onAssignSiteDrone: (siteId: string, kind: 'DRILL' | 'SKIMMER', delta: number) => void;
  onRecallAllBodyDrones: () => void;
  onEvaFieldSample: (siteId: string) => void;
  onSetTimeSpeed: (speed: number) => void;
  onScanBody: (mode: 'ORBITAL' | 'DEEP') => void;
  onCertifyAndTransmit: () => void;
  onCertifyChemosynthetic: () => void;
  onRingHarvest: (ringBodyId: string, intensity: 'SAFE' | 'DEEP') => void;
  onSurveyLandmark: () => void;
  onBussardCollect: () => void;
  onNavigate: (screen: ScreenId) => void;
}

const CLIP_SIZE = 3;
const RELOAD_MS = 2000;

const FOCUS_SHORT: Record<SurfaceSite['focus'], string> = {
  ICE: 'Лёд',
  ORE: 'Руда',
  RARE: 'Редкие',
  ISO: 'Изотопы',
  ION: 'ION',
};

const EMPTY_DSS: BodyDssState = {
  coveragePct: 0,
  probesUsed: 0,
  efficiencyBonusAwarded: false,
  passiveRadarPct: 0,
  impacts: [],
};

const EMPTY_SITE_STATE: SiteRuntimeState = {
  probed: false,
  radarRevealed: false,
  scanProgressPct: 0,
  iceMined: 0,
  oreMined: 0,
  rareMined: 0,
  isoMined: 0,
  deployedDrills: 0,
  deployedSkimmers: 0,
  activePad: null,
};

function probColorClass(label: ProbRange['label']): string {
  switch (label) {
    case 'Аномалия':
      return 'text-[#34d399]';
    case 'Высокая':
      return 'text-[#7dd3fc]';
    case 'Средняя':
      return 'text-[#fde68a]';
    case 'Низкая':
      return 'text-[#94a3b8]';
    case 'Следы':
      return 'text-[#64748b]';
    default:
      return 'text-[#475569]';
  }
}

export const OperationsPanel: React.FC<OperationsPanelProps> = ({
  state,
  onChangeOrbitRegime,
  onFireDssProbe,
  onOrbitalRadarSweep,
  onScoutDeployPad,
  onAssignSiteDrone,
  onRecallAllBodyDrones,
  onEvaFieldSample,
  onSetTimeSpeed,
  onScanBody,
  onCertifyAndTransmit,
  onCertifyChemosynthetic,
  onRingHarvest,
  onSurveyLandmark,
  onBussardCollect,
  onNavigate,
}) => {
  const stars = useMemo(() => getSectorStars(), []);
  const currentStar = useMemo(
    () => stars.find((s) => s.id === state.currentStarId) || stars[0],
    [stars, state.currentStarId]
  );
  const system = useMemo(() => generateStarSystem(currentStar), [currentStar]);
  const body = useMemo(
    () => system.bodies.find((b) => b.id === state.currentBodyId) || system.bodies[0],
    [system.bodies, state.currentBodyId]
  );

  const sites = useMemo(() => getBodySurfaceSites(body), [body]);
  const gravMap = useMemo(() => buildSystemGravityMap(currentStar, system), [currentStar, system]);
  const mass = useMemo(() => getShipMassBreakdown(state), [state]);
  const eligibility = useMemo(() => evaluateOrbitAndLanding(body, mass.massFactor), [body, mass.massFactor]);
  const durs = useMemo(() => getOperationDurations(state), [state]);

  const orbitTask = state.activeTasks.find((t) => t.slot === 'ORBIT');
  const scannerTask = state.activeTasks.find((t) => t.slot === 'SCANNER');
  const dronesTask = state.activeTasks.find((t) => t.slot === 'DRONES');

  const isGiant = body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT';
  const isStar = body.kind === 'STAR';
  const isBelt = body.kind === 'ASTEROID_BELT' || body.kind === 'ICE_BELT' || body.kind === 'RING';
  const isScannablePlanet =
    body.kind === 'ROCKY' ||
    body.kind === 'TERRESTRIAL' ||
    body.kind === 'DWARF_PLANET' ||
    body.kind === 'ICE_MOON' ||
    body.kind === 'ROCKY_MOON' ||
    body.kind === 'COMET';

  const adjacentRingBody = useMemo(
    () =>
      body.kind === 'RING'
        ? body
        : system.bodies.find((b) => b.kind === 'RING' && b.parentBodyId === body.id) || null,
    [body, system.bodies]
  );

  const [selectedSiteId, setSelectedSiteId] = useState<string>(sites[0]?.id ?? '');
  const [activeFilter, setActiveFilter] = useState<ResourceFilterKey>('COVERAGE');
  const [aimMode, setAimMode] = useState<'DSS' | 'INSPECT'>('DSS');
  const [probeFlights, setProbeFlights] = useState<ProbeFlightAnim[]>([]);
  const [radarAnimAt, setRadarAnimAt] = useState<number>(0);

  // 3-shot DSS magazine + 2s reload timer
  const [clipAmmo, setClipAmmo] = useState<number>(() => Math.min(CLIP_SIZE, state.surfaceProbes));
  const [reloadEndTs, setReloadEndTs] = useState<number | null>(null);
  const [reloadPct, setReloadPct] = useState<number>(0);
  const [deployCountInput, setDeployCountInput] = useState<number>(1);

  // Keep selectedSiteId valid & reset inappropriate filters when switching bodies
  useEffect(() => {
    if (!sites.some((s) => s.id === selectedSiteId)) {
      setSelectedSiteId(
        state.landedSiteId && sites.some((s) => s.id === state.landedSiteId)
          ? state.landedSiteId
          : sites[0]?.id ?? ''
      );
    }
    if (isGiant && activeFilter !== 'COVERAGE' && activeFilter !== 'ION' && activeFilter !== 'TURB') {
      setActiveFilter('COVERAGE');
    } else if (!isGiant && (activeFilter === 'ION' || activeFilter === 'TURB')) {
      setActiveFilter('COVERAGE');
    }
  }, [sites, selectedSiteId, state.landedSiteId, isGiant, activeFilter]);

  // Clamp clipAmmo to available probes in hangar
  useEffect(() => {
    setClipAmmo((prev) => Math.min(prev, state.surfaceProbes));
  }, [state.surfaceProbes]);

  // Smooth reload progress loop for 3-shot DSS launcher
  useEffect(() => {
    if (!reloadEndTs) {
      setReloadPct(0);
      return;
    }
    const tick = () => {
      const rem = reloadEndTs - Date.now();
      if (rem <= 0) {
        setReloadEndTs(null);
        setReloadPct(0);
        setClipAmmo(Math.min(CLIP_SIZE, state.surfaceProbes));
      } else {
        setReloadPct(Math.round(((RELOAD_MS - rem) / RELOAD_MS) * 100));
      }
    };
    tick();
    const id = window.setInterval(tick, 50);
    return () => window.clearInterval(id);
  }, [reloadEndTs, state.surfaceProbes]);

  // Clean up finished probe flight animations periodically
  useEffect(() => {
    if (probeFlights.length === 0) return;
    const t = window.setTimeout(() => {
      const cutoff = Date.now() - 2000;
      setProbeFlights((prev) => prev.filter((p) => p.startedAt > cutoff));
    }, 2000);
    return () => window.clearTimeout(t);
  }, [probeFlights]);

  const bodyDss = state.bodyDss[body.id] || EMPTY_DSS;
  const dssCoverage = useMemo(
    () => computeBodyDssCoverage(body, sites, bodyDss),
    [body, sites, bodyDss]
  );
  const orbitalProfile = useMemo(
    () => getOrbitalDssProfile(body, state.orbitRegime, state.orbital, gravMap, state.crew, bodyDss),
    [body, state.orbitRegime, state.orbital, gravMap, state.crew, bodyDss]
  );
  const deploySpecs = useMemo(
    () => getDroneDeploySpecs(body, state.orbitRegime, state.syntheticAllocation.DRONES),
    [body, state.orbitRegime, state.syntheticAllocation.DRONES]
  );

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) || sites[0],
    [sites, selectedSiteId]
  );
  const selectedSiteState = selectedSite
    ? state.siteStates[selectedSite.id] || EMPTY_SITE_STATE
    : null;

  const selectedEstimates = useMemo(() => {
    if (!selectedSite || !selectedSiteState?.probed) return null;
    return getProvinceEstimates(selectedSite, orbitalProfile, selectedSiteState.scanProgressPct);
  }, [selectedSite, selectedSiteState?.probed, selectedSiteState?.scanProgressPct, orbitalProfile]);

  const selectedGiantConditions = useMemo(() => {
    if (!selectedSite || !isGiant) return null;
    return getGiantBandLiveConditions(selectedSite, body, state.systemDay);
  }, [selectedSite, isGiant, body, state.systemDay]);

  const exp = state.bodyExploration[body.id] || {
    orbitalScanPct: 0,
    deepScanPct: 0,
    certified: false,
    transmittedToEarth: false,
    iceMined: 0,
    oreMined: 0,
    rareMined: 0,
    isoMined: 0,
  };

  const crewBonus = getCrewBonuses(state.crew);
  const synBonus = getSyntheticBonuses(state.syntheticAllocation);
  const stationBonus = getStationSystemBonuses(state);
  const caps = getTankCapacities(state.modules.tanks);
  const dockedAtEarth = isDockedAtEarthStation(state);
  const landmark = currentStar.landmark;
  const landmarkDocumented = landmark ? Boolean(state.documentedLandmarks[currentStar.id]) : false;

  const inTransit = Boolean(
    state.orbital &&
      (state.orbital.autopilot?.kind === 'INTERPLANETARY' || state.orbital.parentId !== state.currentBodyId)
  );
  const busy = Boolean(state.interstellarFlight) || Boolean(state.intraTransfer) || inTransit;

  // Deployed drones on this body & free drones in hangar
  const deployedDrillsTotal = useMemo(
    () => sites.reduce((acc, s) => acc + (state.siteStates[s.id]?.deployedDrills ?? 0), 0),
    [sites, state.siteStates]
  );
  const deployedSkimmersTotal = useMemo(
    () => sites.reduce((acc, s) => acc + (state.siteStates[s.id]?.deployedSkimmers ?? 0), 0),
    [sites, state.siteStates]
  );
  const freeDrills = Math.max(0, state.drillDrones - deployedDrillsTotal);
  const freeSkimmers = Math.max(0, state.skimmerDrones - deployedSkimmersTotal);
  const totalDeployedHere = deployedDrillsTotal + deployedSkimmersTotal;

  // Keep requested deploy count within free drones
  const freeForKind = isGiant ? freeSkimmers : freeDrills;
  useEffect(() => {
    setDeployCountInput((prev) => {
      if (freeForKind <= 0) return 0;
      return Math.max(1, Math.min(freeForKind, prev || 1));
    });
  }, [freeForKind, body.id]);

  // Estimate live extraction rate per day using activePad vein luck, well-deepening efficiency & migrating jet streams
  const dailyRates = useMemo(() => {
    let ice = 0;
    let ore = 0;
    let rare = 0;
    let iso = 0;
    let ion = 0;
    let shuttleLox = 0;

    for (const s of sites) {
      const st = state.siteStates[s.id];
      const isLandedHere = state.orbitRegime === 'SURFACE' && state.landedSiteId === s.id;
      const altMult = getOrbitYieldMultiplier(state.orbitRegime, isLandedHere);

      if (isGiant) {
        const sk = st?.deployedSkimmers ?? 0;
        if (sk > 0) {
          const padMult = st?.activePad?.veinRichnessMult ?? s.richnessMult;
          const jet = getGiantBandLiveConditions(s, body, state.systemDay);
          ion += sk * (s.ionRichness * 0.14) * (padMult / Math.max(0.5, s.richnessMult)) * jet.ionMult * altMult * synBonus.droneYieldMult;
        }
      } else if (!isStar) {
        const dr = st?.deployedDrills ?? 0;
        const shipDirect = isLandedHere ? 1.8 : 0;
        const effectiveUnits = dr + shipDirect;
        if (effectiveUnits > 0) {
          const pad = st?.activePad;
          const veinMult = pad ? pad.veinRichnessMult : s.richnessMult;
          const wellEff = pad ? getWellEfficiency(pad.wellWearDays) : 1.0;
          const basePerDay = effectiveUnits * 2.5 * veinMult * wellEff * altMult * synBonus.droneYieldMult;

          if (pad) {
            ice += basePerDay * pad.iceShare;
            ore += basePerDay * pad.oreShare;
            rare += basePerDay * pad.rareShare;
            iso += basePerDay * pad.isoShare;
          } else {
            const wSum = s.iceWeight + s.oreWeight + s.rareWeight + s.isoWeight || 1;
            ice += basePerDay * (s.iceWeight / wSum);
            ore += basePerDay * (s.oreWeight / wSum);
            rare += basePerDay * (s.rareWeight / wSum);
            iso += basePerDay * (s.isoWeight / wSum);
          }

          if (!isLandedHere && dr > 0 && body.gravityG > 0.15) {
            const orbFactor = state.orbitRegime === 'LOW_ORBIT' ? 0.55 : 1.0;
            shuttleLox += dr * body.gravityG * 0.28 * orbFactor;
          }
        }
      }
    }
    return { ice, ore, rare, iso, ion, shuttleLox };
  }, [
    sites,
    state.siteStates,
    state.orbitRegime,
    state.landedSiteId,
    state.systemDay,
    isGiant,
    isStar,
    synBonus.droneYieldMult,
    body,
  ]);

  const canFireDss = !busy && !isStar && state.surfaceProbes > 0 && clipAmmo > 0 && reloadEndTs === null;

  const handleFireProbeAt = (latDeg: number, lonDeg: number, gravBend: boolean) => {
    if (!canFireDss) return;
    setProbeFlights((prev) => [
      ...prev.slice(-6),
      {
        id: Date.now() + Math.random(),
        startLat: 0,
        startLon: 0,
        targetLat: latDeg,
        targetLon: lonDeg,
        gravBend,
        radiusDeg: orbitalProfile.probeRadiusDeg,
        startedAt: Date.now(),
      },
    ]);

    const nextClip = clipAmmo - 1;
    const remainingAfter = state.surfaceProbes - 1;
    setClipAmmo(Math.max(0, nextClip));
    if (nextClip <= 0 && remainingAfter > 0) {
      setReloadEndTs(Date.now() + RELOAD_MS);
    }

    onFireDssProbe(latDeg, lonDeg, gravBend);
  };

  const handleManualReload = () => {
    if (reloadEndTs !== null || clipAmmo >= CLIP_SIZE || state.surfaceProbes <= clipAmmo) return;
    setReloadEndTs(Date.now() + RELOAD_MS);
  };

  const handleRadarClick = () => {
    setRadarAnimAt(Date.now());
    onOrbitalRadarSweep();
  };

  const probedCount = sites.filter((s) => state.siteStates[s.id]?.probed).length;
  const canCertify =
    isScannablePlanet &&
    body.id !== 'sol-earth' &&
    exp.orbitalScanPct >= 100 &&
    exp.deepScanPct >= 100 &&
    body.trueEsi >= 0.78 &&
    !exp.certified;

  const isSelectedLanded =
    selectedSite != null && state.orbitRegime === 'SURFACE' && state.landedSiteId === selectedSite.id;

  const filterButtons: { key: ResourceFilterKey; label: string }[] = isGiant
    ? [
        { key: 'COVERAGE', label: 'Покрытие DSS' },
        { key: 'ION', label: 'Плотность ION' },
        { key: 'TURB', label: 'Турбулентность' },
      ]
    : [
        { key: 'COVERAGE', label: 'Покрытие DSS' },
        { key: 'ICE', label: 'Лёд (H2O)' },
        { key: 'ORE', label: 'Руда' },
        { key: 'RARE', label: 'Редкие' },
        { key: 'ISO', label: 'Изотопы' },
      ];

  return (
    <div className="flex flex-col gap-3 p-4 max-w-[1440px] mx-auto w-full">
      {/* Top Bar: Body Header, Hangar Telemetry & Orbit/Landing Controls */}
      <div className="bg-[#0b1018] border border-[#1c273a] p-3.5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-[#7c8ea6]">
              ОРБИТАЛЬНОЕ ЗОНДИРОВАНИЕ DSS И ДОБЫЧА · СИСТЕМА {currentStar.name.toUpperCase()} · {body.orbitAu} А.Е.
            </div>
            <div className="flex flex-wrap items-baseline gap-2.5 mt-0.5">
              <h2 className="text-base font-semibold text-[#f1f5f9]">{body.name}</h2>
              <span className="text-xs text-[#8ba0bc] font-mono tabular-nums">
                {body.gravityG.toFixed(2)} g · {body.tempK} K · {body.atmosphere}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
            <div className="bg-[#06090f] border border-[#182233] px-2.5 py-1.5">
              <span className="text-[#64748b]">ЗОНДЫ DSS: </span>
              <span className={state.surfaceProbes === 0 ? 'text-[#f87171] font-semibold' : 'text-[#38bdf8] font-semibold'}>
                {state.surfaceProbes}
              </span>
            </div>
            <div className="bg-[#06090f] border border-[#182233] px-2.5 py-1.5">
              <span className="text-[#64748b]">БУРОВЫЕ: </span>
              <span className="text-[#e2ecfa] font-semibold">
                {freeDrills} своб. / {state.drillDrones}
              </span>
            </div>
            <div className="bg-[#06090f] border border-[#182233] px-2.5 py-1.5">
              <span className="text-[#64748b]">СКИММЕРЫ: </span>
              <span className="text-[#38bdf8] font-semibold">
                {freeSkimmers} своб. / {state.skimmerDrones}
              </span>
            </div>
            <button
              onClick={() => onNavigate('engineering')}
              className="px-2.5 py-1.5 bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:border-[#f59e0b] cursor-pointer whitespace-nowrap"
            >
              Сборка дронов/зондов
            </button>
            <button
              onClick={() => onNavigate('system')}
              className="px-2.5 py-1.5 bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:border-[#38bdf8] cursor-pointer whitespace-nowrap"
            >
              Орбитальная баллистика →
            </button>
          </div>
        </div>

        {/* Altitude & Landing Regime Selector */}
        <div className="border-t border-[#1c273a] pt-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#7c8ea6] mr-1">ЭШЕЛОН КОРАБЛЯ:</span>

            <button
              onClick={() => onChangeOrbitRegime('HIGH_ORBIT')}
              disabled={
                busy ||
                Boolean(orbitTask) ||
                state.orbitRegime === 'HIGH_ORBIT' ||
                (state.orbitRegime === 'SURFACE' && state.resources.lh2Lox < eligibility.liftoffBurnLox)
              }
              className={`px-2.5 py-1.5 border inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:cursor-not-allowed ${
                state.orbitRegime === 'HIGH_ORBIT'
                  ? 'bg-[#0e263d] border-[#38bdf8] text-white font-semibold'
                  : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8] hover:border-[#38bdf8] disabled:opacity-40'
              }`}
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" />
              Высокая орбита
              {state.orbitRegime === 'SURFACE'
                ? ` (-${eligibility.liftoffBurnLox}т LOX · ${formatDurationDays(durs.liftoffDays)})`
                : state.orbitRegime === 'LOW_ORBIT'
                  ? ` (${formatDurationDays(durs.orbitLowHighDays)})`
                  : ''}
            </button>

            <button
              onClick={() => onChangeOrbitRegime('LOW_ORBIT')}
              disabled={
                busy ||
                Boolean(orbitTask) ||
                state.orbitRegime === 'LOW_ORBIT' ||
                (state.orbitRegime === 'HIGH_ORBIT' && state.resources.lh2Lox < eligibility.lowOrbitBurnLox) ||
                (state.orbitRegime === 'SURFACE' && state.resources.lh2Lox < eligibility.liftoffBurnLox)
              }
              className={`px-2.5 py-1.5 border inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:cursor-not-allowed ${
                state.orbitRegime === 'LOW_ORBIT'
                  ? 'bg-[#09291f] border-[#34d399] text-[#a7f3d0] font-semibold'
                  : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8] hover:border-[#34d399] disabled:opacity-40'
              }`}
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Низкая орбита (×1.45 добыча · +охват DSS)
              {state.orbitRegime === 'HIGH_ORBIT' &&
                ` (-${eligibility.lowOrbitBurnLox}т LOX · ${formatDurationDays(durs.orbitLowHighDays)})`}
              {state.orbitRegime === 'SURFACE' &&
                ` (-${eligibility.liftoffBurnLox}т LOX · ${formatDurationDays(durs.liftoffDays)})`}
            </button>

            {eligibility.canLand ? (
              <button
                onClick={() => selectedSite && onChangeOrbitRegime('SURFACE', selectedSite.id)}
                disabled={
                  busy ||
                  Boolean(orbitTask) ||
                  !selectedSite ||
                  !selectedSiteState?.probed ||
                  isSelectedLanded ||
                  state.resources.lh2Lox < eligibility.landingBurnLox
                }
                className={`px-2.5 py-1.5 border inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:cursor-not-allowed ${
                  state.orbitRegime === 'SURFACE'
                    ? 'bg-[#0d3b2c] border-[#34d399] text-white font-semibold'
                    : 'bg-[#1c1306] border-[#f59e0b]/70 text-[#fde68a] hover:bg-[#2a1c08] disabled:opacity-40'
                }`}
              >
                <Compass className="w-3.5 h-3.5" />
                {isSelectedLanded
                  ? 'Посадка выполнена (×2.25)'
                  : !selectedSiteState?.probed
                    ? 'Посадка (нужен скан DSS)'
                    : `${isBelt ? 'Якорение' : 'Посадка'} (-${eligibility.landingBurnLox}т LOX · ${formatDurationDays(durs.landingDays)})`}
              </button>
            ) : (
              <span className="text-[11px] text-[#7c8ea6] px-2 py-1 bg-[#06090f] border border-[#182233]">
                Посадка недоступна ({body.gravityG > MAX_LANDING_GRAVITY_G ? `>${MAX_LANDING_GRAVITY_G} g` : 'нет твёрдой коры'})
              </span>
            )}
          </div>

          <span className="text-[11px] text-[#64748b] font-sans-tech">
            {eligibility.reason} (масса ×{mass.massFactor.toFixed(2)})
          </span>
        </div>

        {orbitTask && (
          <div className="bg-[#091a2c] border border-[#38bdf8] px-3 py-2 flex items-center justify-between gap-3 text-xs">
            <span className="text-[#bae6fd] font-semibold">{orbitTask.title}</span>
            <div className="flex items-center gap-2">
              <div className="w-32 h-1.5 bg-[#04060a] border border-[#1c273a]">
                <div
                  className="h-full bg-[#38bdf8]"
                  style={{ width: `${Math.min(100, (orbitTask.progressDays / Math.max(0.001, orbitTask.durationDays)) * 100)}%` }}
                />
              </div>
              <span className="text-[#7dd3fc] whitespace-nowrap font-mono tabular-nums">
                ост. {formatDurationDays(Math.max(0, orbitTask.durationDays - orbitTask.progressDays))}
              </span>
            </div>
          </div>
        )}
      </div>

      {busy && (
        <div className="bg-[#231507] border border-[#f59e0b]/60 p-3 text-xs text-[#fde68a] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[#f59e0b]" />
          Корабль находится в пути. Выход к глобусу DSS и развёртывание дронов станут доступны после выхода на орбиту цели.
        </div>
      )}

      {/* Main Split Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 7 columns: DSS Telemetry + Interactive Heatmap Globe + Live Extraction */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          <div className="bg-[#0b1018] border border-[#1c273a] overflow-hidden">
            {/* DSS Telemetry & Magazine Header */}
            <div className="px-3.5 py-2.5 border-b border-[#1c273a] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                <span className="font-semibold text-[#e2ecfa]">
                  {isBelt ? 'КАРТА СЕКТОРОВ ПОЯСА' : 'КАРТОГРАФИЯ DSS'} ({probedCount}/{sites.length} пров.)
                </span>
                <span className="text-[#38bdf8] font-semibold">
                  Покрытие: {dssCoverage.coveragePct}%
                </span>
                <span
                  className={
                    bodyDss.efficiencyBonusAwarded
                      ? 'text-[#34d399] font-semibold'
                      : bodyDss.probesUsed <= orbitalProfile.efficiencyTarget
                        ? 'text-[#cbd5e1]'
                        : 'text-[#94a3b8]'
                  }
                  title="Достижение 90% покрытия за меньшее или равное число зондов даёт +25% Data и сужает разброс"
                >
                  Норма: {bodyDss.probesUsed}/{orbitalProfile.efficiencyTarget}
                  {bodyDss.efficiencyBonusAwarded ? ' (+25% DATA)' : ''}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* 3-Shot Clip & Reload Readout */}
                {!isStar && (
                  <div className="flex items-center gap-1.5 bg-[#06090f] border border-[#182233] px-2 py-1 font-mono tabular-nums text-[11px]">
                    <span className="text-[#7c8ea6]">ОБОЙМА:</span>
                    {reloadEndTs ? (
                      <div className="flex items-center gap-1.5">
                        <div className="w-16 h-1.5 bg-[#04060a] border border-[#1c273a]">
                          <div className="h-full bg-[#38bdf8]" style={{ width: `${reloadPct}%` }} />
                        </div>
                        <span className="text-[#7dd3fc]">перезарядка</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-1">
                          {[0, 1, 2].map((slot) => (
                            <span
                              key={slot}
                              className={`w-2.5 h-2.5 inline-block border ${
                                slot < clipAmmo
                                  ? 'bg-[#38bdf8] border-[#7dd3fc]'
                                  : 'bg-[#04060a] border-[#24344d]'
                              }`}
                            />
                          ))}
                        </div>
                        <span className="text-[#e2ecfa]">{clipAmmo}/3</span>
                        {clipAmmo < CLIP_SIZE && state.surfaceProbes > clipAmmo && (
                          <button
                            onClick={handleManualReload}
                            className="ml-1 text-[#7dd3fc] hover:text-white cursor-pointer"
                            title="Перезарядить обойму (2 сек)"
                          >
                            <RefreshCw className="w-3 h-3" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Free Passive Orbital Radar (Anti-softlock when 0 probes) */}
                <button
                  onClick={handleRadarClick}
                  disabled={busy || Boolean(scannerTask) || isStar}
                  className={`px-2.5 py-1 text-xs border inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                    state.surfaceProbes === 0
                      ? 'bg-[#1c1306] border-[#f59e0b] text-[#fde68a] hover:bg-[#2a1c08]'
                      : 'bg-[#0e263d] border-[#38bdf8] text-[#bae6fd] hover:bg-[#153554]'
                  }`}
                  title="Бесплатный пассивный радар: медленно сканирует поверхность без расхода зондов (ускоряется на низкой полярной орбите)"
                >
                  <Radar className="w-3.5 h-3.5" />
                  Радар (+{orbitalProfile.passiveRadarGainPct}% · {formatDurationDays(durs.radarSweepDays)})
                </button>
              </div>
            </div>

            {/* Orbital Physics Link Strip + Heatmap Filters + Aim Mode Toggle */}
            {!isStar && (
              <div className="px-3.5 py-2 bg-[#06090f] border-b border-[#182233] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                {/* Resource Heatmap Filter Bar */}
                <div className="flex flex-wrap items-center gap-1">
                  <Layers className="w-3.5 h-3.5 text-[#64748b] mr-1" />
                  {filterButtons.map((fb) => (
                    <button
                      key={fb.key}
                      onClick={() => setActiveFilter(fb.key)}
                      className={`px-2 py-0.5 border cursor-pointer transition-colors ${
                        activeFilter === fb.key
                          ? 'bg-[#0e263d] border-[#38bdf8] text-white font-semibold'
                          : 'bg-[#0b1018] border-[#1c273a] text-[#8ba0bc] hover:text-white'
                      }`}
                    >
                      {fb.label}
                    </button>
                  ))}
                </div>

                {/* Aiming Mode Toggle + Confidence Telemetry */}
                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  <span className="text-[#7c8ea6]">
                    Точность: <strong className="text-[#e2ecfa]">{orbitalProfile.confidenceLabel}</strong>
                    {orbitalProfile.isPolarOrbit && (
                      <span className="text-[#34d399] ml-1.5">· Полярная ({orbitalProfile.incDeg.toFixed(0)}°)</span>
                    )}
                  </span>

                  <div className="flex border border-[#1c273a] bg-[#04060a]">
                    <button
                      onClick={() => setAimMode('DSS')}
                      className={`px-2 py-0.5 inline-flex items-center gap-1 cursor-pointer ${
                        aimMode === 'DSS'
                          ? 'bg-[#0e263d] text-[#7dd3fc] font-semibold'
                          : 'text-[#7c8ea6] hover:text-white'
                      }`}
                    >
                      <Crosshair className="w-3 h-3" />
                      Прицел DSS
                    </button>
                    <button
                      onClick={() => setAimMode('INSPECT')}
                      className={`px-2 py-0.5 inline-flex items-center gap-1 border-l border-[#1c273a] cursor-pointer ${
                        aimMode === 'INSPECT'
                          ? 'bg-[#0e263d] text-[#7dd3fc] font-semibold'
                          : 'text-[#7c8ea6] hover:text-white'
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      Выбор провинции
                    </button>
                  </div>
                </div>
              </div>
            )}

            <PlanetaryGlobe
              body={body}
              sites={sites}
              siteStates={state.siteStates}
              dssState={bodyDss}
              orbitalProfile={orbitalProfile}
              systemDay={state.systemDay}
              selectedSiteId={selectedSite?.id ?? null}
              orbitRegime={state.orbitRegime}
              landedSiteId={state.landedSiteId}
              activeFilter={activeFilter}
              aimMode={aimMode}
              canFireDss={canFireDss}
              probeFlights={probeFlights}
              radarAnimAt={radarAnimAt}
              onSelectSite={setSelectedSiteId}
              onFireProbeAt={handleFireProbeAt}
            />

            {/* Geological Provinces / Belt Sectors / Giant Bands List */}
            <div className="p-2.5 border-t border-[#1c273a] bg-[#06090f] grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {sites.map((s) => {
                const st = state.siteStates[s.id];
                const isSel = s.id === selectedSite?.id;
                const drones = (st?.deployedDrills ?? 0) + (st?.deployedSkimmers ?? 0);
                const isLanded = state.orbitRegime === 'SURFACE' && state.landedSiteId === s.id;
                const pad = st?.activePad;
                return (
                  <button
                    key={s.id}
                    onClick={() => setSelectedSiteId(s.id)}
                    className={`text-left px-2.5 py-1.5 border text-[11px] transition-colors cursor-pointer ${
                      isSel
                        ? 'bg-[#0e263d] border-[#38bdf8] text-white'
                        : isLanded
                          ? 'bg-[#09291f] border-[#34d399] text-[#a7f3d0]'
                          : 'bg-[#0b1018] border-[#182233] text-[#94a3b8] hover:border-[#2b3b56]'
                    }`}
                  >
                    <div className="truncate font-medium">{s.name}</div>
                    <div className="flex items-center justify-between text-[10px] mt-0.5 font-mono tabular-nums">
                      <span className={st?.probed ? 'text-[#34d399]' : 'text-[#64748b]'}>
                        {st?.probed
                          ? pad
                            ? `Площ.#${pad.padIndex} · ×${pad.veinRichnessMult}`
                            : `DSS ${st.scanProgressPct}% · ${FOCUS_SHORT[s.focus]}`
                          : st?.radarRevealed
                            ? `Радар ${st.scanProgressPct}%`
                            : 'Не сканировано'}
                      </span>
                      {drones > 0 && <span className="text-[#38bdf8] font-semibold">×{drones}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Real-Time Extraction Control Bar */}
          <div className="bg-[#0b1018] border border-[#1c273a] p-3.5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[#e2ecfa]">
                  НЕПРЕРЫВНАЯ ДОБЫЧА В РЕАЛЬНОМ ВРЕМЕНИ ({totalDeployedHere} дронов
                  {state.orbitRegime === 'SURFACE' ? ' + буры корпуса' : ''})
                </div>
                <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                  Месторождения неистощимы: буровые площадки углубляют скважину до стабильного минимума 40% КПД, а у гигантов дрейфуют струйные течения.
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center border border-[#1c273a] bg-[#04060a]">
                  {TIME_SPEED_PRESETS.map((preset) => {
                    const active = Math.abs(state.systemTimeSpeed - preset.daysPerSec) < 1e-6;
                    return (
                      <button
                        key={preset.id}
                        onClick={() => onSetTimeSpeed(preset.daysPerSec)}
                        className={`px-2 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                          active
                            ? preset.daysPerSec === 0
                              ? 'bg-[#3b1c0a] text-[#fde68a] font-semibold'
                              : 'bg-[#17304d] text-[#7dd3fc] font-semibold'
                            : 'text-[#7c8ea6] hover:text-white'
                        }`}
                      >
                        {preset.daysPerSec === 0 ? (
                          <Pause className="w-3 h-3" />
                        ) : preset.id === '1h' ? (
                          <Play className="w-3 h-3" />
                        ) : null}
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {totalDeployedHere > 0 && (
                  <button
                    onClick={onRecallAllBodyDrones}
                    disabled={busy}
                    className="px-2.5 py-1 text-xs bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:border-[#f59e0b] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Вернуть дроны
                  </button>
                )}
              </div>
            </div>

            <div className="bg-[#06090f] border border-[#182233] p-2.5 grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono tabular-nums">
              {isGiant ? (
                <div className="col-span-2 sm:col-span-3">
                  <div className="text-[10px] text-[#64748b]">СБОР ION В СУТКИ</div>
                  <div className="text-[#38bdf8] font-semibold">
                    +{dailyRates.ion.toFixed(1)} т/д{' '}
                    <span className="text-[10px] text-[#64748b] font-normal">
                      (бак {state.resources.ionFuel.toFixed(0)}/{caps.ionCap} т)
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <div className="text-[10px] text-[#64748b]">ЛЁД (H2O)</div>
                    <div className="text-[#7dd3fc] font-semibold">+{dailyRates.ice.toFixed(1)} т/д</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748b]">РУДА</div>
                    <div className="text-[#cbd5e1] font-semibold">+{dailyRates.ore.toFixed(1)} т/д</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748b]">РЕДКИЕ</div>
                    <div className="text-[#f59e0b] font-semibold">+{dailyRates.rare.toFixed(1)} т/д</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748b]">ИЗОТОПЫ</div>
                    <div className="text-[#c084fc] font-semibold">+{dailyRates.iso.toFixed(2)} т/д</div>
                  </div>
                </>
              )}
              <div>
                <div className="text-[10px] text-[#64748b]">РАСХОД ЧЕЛНОКОВ</div>
                <div className={dailyRates.shuttleLox > 0 ? 'text-[#f59e0b] font-semibold' : 'text-[#34d399]'}>
                  {dailyRates.shuttleLox > 0 ? `-${dailyRates.shuttleLox.toFixed(2)} т/д LOX` : '0 т/д'}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 columns */}
        <div className="lg:col-span-5 flex flex-col gap-3">
          {/* Cosmic Landmark Expedition Goal Card */}
          {landmark && (
            <div className="bg-[#110c21] border border-[#a855f7] p-4 flex flex-col gap-2.5">
              <div className="flex items-start justify-between gap-2 border-b border-[#2e1d54] pb-2">
                <div>
                  <div className="text-[10.5px] text-[#c084fc] font-semibold inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    ЦЕЛЬ ЭКСПЕДИЦИИ: ДОСТОПРИМЕЧАТЕЛЬНОСТЬ
                  </div>
                  <h3 className="text-sm font-semibold text-white mt-0.5">{landmark.subtitle}</h3>
                </div>
                <span className="text-xs font-semibold text-[#e9d5ff] shrink-0 font-mono tabular-nums">
                  {currentStar.distFromSol.toFixed(0)} св.л
                </span>
              </div>

              <p className="text-xs text-[#d8b4fe] font-sans-tech leading-relaxed">{landmark.description}</p>
              <div className="text-[11px] bg-[#090614] border border-[#2a1b4a] p-2.5 text-[#cbd5e1] flex flex-col gap-1">
                <div>
                  <span className="text-[#a78bfa]">Научная программа: </span>
                  {landmark.scienceObjective}
                </div>
                <div className="flex justify-between pt-1 border-t border-[#1e1338] font-mono tabular-nums">
                  <span className="text-[#a78bfa]">Награда съёмки:</span>
                  <span className="text-[#34d399] font-semibold">
                    +{Math.round(landmark.scienceReward * stationBonus.landmarkDataMult * crewBonus.scienceDataMult)} Data · +{landmark.isoReward} т Iso
                  </span>
                </div>
              </div>

              {landmarkDocumented ? (
                <div className="bg-[#08221a] border border-[#34d399]/60 px-3 py-2 text-xs text-[#a7f3d0] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#34d399] shrink-0" />
                  <span>Достопримечательность задокументирована! Научный отчёт направлен к Земле.</span>
                </div>
              ) : (
                <button
                  onClick={onSurveyLandmark}
                  disabled={busy || Boolean(scannerTask)}
                  className="w-full py-2.5 px-3 text-xs font-semibold bg-[#241345] border border-[#c084fc] text-white hover:bg-[#331a63] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-4 h-4 text-[#c084fc]" />
                  Провести научную съёмку достопримечательности ({formatDurationDays(durs.landmarkSurveyDays)})
                </button>
              )}
            </div>
          )}

          {/* Earth Orbital Shipyard Quick Access Card */}
          {dockedAtEarth && (
            <div className="bg-[#081524] border border-[#38bdf8] p-3.5 flex items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-[#e0f2fe] inline-flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-[#38bdf8]" />
                  ОРБИТАЛЬНАЯ ВЕРФЬ ЗЕМЛИ · ДОК-1
                </div>
                <div className="text-[11px] text-[#94a3b8] font-sans-tech mt-0.5">
                  Постройка систем дальнего космоса, дозаправка, капремонт и скидка -25% на модули.
                </div>
              </div>
              <button
                onClick={() => onNavigate('engineering')}
                className="px-3 py-2 text-xs font-semibold bg-[#0e2b45] border border-[#38bdf8] text-white hover:bg-[#153d61] cursor-pointer whitespace-nowrap shrink-0"
              >
                Открыть верфь →
              </button>
            </div>
          )}

          {/* Zero-G Planetary Ring Manipulator Harvesting Card */}
          {adjacentRingBody && (
            <div className="bg-[#081522] border border-[#38bdf8]/75 p-4 flex flex-col gap-2.5">
              <div className="flex items-start justify-between gap-2 border-b border-[#1c2f45] pb-2">
                <div>
                  <div className="text-[10.5px] text-[#7dd3fc] font-semibold">
                    ОРБИТАЛЬНЫЙ СБОР В КОЛЬЦАХ (НЕВЕСОМОСТЬ)
                  </div>
                  <h3 className="text-sm font-semibold text-white mt-0.5">{adjacentRingBody.name}</h3>
                </div>
                <span className="text-[11px] font-mono text-[#34d399] shrink-0">
                  {adjacentRingBody.ringComposition === 'ICE'
                    ? 'ЛЁД H2O'
                    : adjacentRingBody.ringComposition === 'METALLIC'
                      ? 'RARE / ISO'
                      : 'РУДА / RARE'}
                </span>
              </div>
              <p className="text-xs text-[#94a3b8] font-sans-tech leading-relaxed">
                {adjacentRingBody.ringComposition === 'ICE'
                  ? 'Ледяные кольца позволяют захватывать глыбы чистого льда бортовыми манипуляторами без посадки буровых дронов в гравитационный колодец.'
                  : 'Кольца обломков богаты силикатной рудой, редкими металлами и изотопами прямо на орбите — без затрат топлива на взлёт.'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  onClick={() => onRingHarvest(adjacentRingBody.id, 'SAFE')}
                  disabled={busy || Boolean(dronesTask)}
                  className="py-2 px-2.5 text-xs font-semibold bg-[#0e263d] border border-[#38bdf8] text-[#bae6fd] hover:bg-[#153554] disabled:opacity-40 cursor-pointer text-left"
                >
                  <div>Кромка кольца (безопасно)</div>
                  <div className="text-[10px] font-mono text-[#7dd3fc] font-normal mt-0.5">
                    0% риск · {formatDurationDays(durs.ringHarvestDays)}
                  </div>
                </button>
                <button
                  onClick={() => onRingHarvest(adjacentRingBody.id, 'DEEP')}
                  disabled={busy || Boolean(dronesTask)}
                  className="py-2 px-2.5 text-xs font-semibold bg-[#231507] border border-[#f59e0b]/80 text-[#fde68a] hover:bg-[#311d09] disabled:opacity-40 cursor-pointer text-left"
                >
                  <div>Глубокий заход (×1.7 добычи)</div>
                  <div className="text-[10px] font-mono text-[#f59e0b] font-normal mt-0.5">
                    Риск микроударов 2–5% · {formatDurationDays(durs.ringHarvestDays)}
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* Selected Geological Province / Giant Band Inspector */}
          {selectedSite && selectedSiteState && (
            <div className="bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2 border-b border-[#1c273a] pb-2.5">
                <div>
                  <div className="text-[11px] text-[#7c8ea6] font-mono tabular-nums">
                    {selectedSite.biome} · {Math.abs(selectedSite.latDeg)}°{selectedSite.latDeg >= 0 ? 'N' : 'S'}{' '}
                    {Math.abs(selectedSite.lonDeg)}°{selectedSite.lonDeg >= 0 ? 'E' : 'W'}
                  </div>
                  <h3 className="text-sm font-semibold text-white mt-0.5">{selectedSite.name}</h3>
                </div>
                <span
                  className={`text-xs font-semibold font-mono tabular-nums ${
                    selectedSiteState.probed ? 'text-[#34d399]' : 'text-[#f59e0b]'
                  }`}
                >
                  {selectedSiteState.probed
                    ? `DSS ${selectedSiteState.scanProgressPct}%`
                    : `СКАН ${selectedSiteState.scanProgressPct}%`}
                </span>
              </div>

              {scannerTask && (
                <div className="bg-[#091a2c] border border-[#38bdf8] px-3 py-2 flex flex-col gap-1 text-xs">
                  <div className="flex justify-between text-[#bae6fd]">
                    <span className="font-semibold">{scannerTask.title}</span>
                    <span className="font-mono tabular-nums">
                      ост. {formatDurationDays(Math.max(0, scannerTask.durationDays - scannerTask.progressDays))}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
                    <div
                      className="h-full bg-[#38bdf8]"
                      style={{
                        width: `${Math.min(100, (scannerTask.progressDays / Math.max(0.001, scannerTask.durationDays)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {dronesTask && (
                <div className="bg-[#1b1407] border border-[#f59e0b] px-3 py-2 flex flex-col gap-1 text-xs">
                  <div className="flex justify-between text-[#fde68a]">
                    <span className="font-semibold">{dronesTask.title}</span>
                    <span className="font-mono tabular-nums">
                      ост. {formatDurationDays(Math.max(0, dronesTask.durationDays - dronesTask.progressDays))}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
                    <div
                      className="h-full bg-[#f59e0b]"
                      style={{
                        width: `${Math.min(100, (dronesTask.progressDays / Math.max(0.001, dronesTask.durationDays)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {isStar ? (
                <div className="flex flex-col gap-3">
                  <p className="text-xs text-[#8ba0bc] font-sans-tech leading-relaxed">
                    Корональная орбита звезды позволяет запустить аварийный магнитный сборщик Буссарда для восполнения запасов ионного топлива.
                  </p>
                  <button
                    onClick={onBussardCollect}
                    disabled={busy || Boolean(scannerTask) || state.resources.ionFuel >= caps.ionCap}
                    className="w-full py-2.5 px-3 text-xs font-semibold bg-[#1c1306] border border-[#f59e0b] text-[#fde68a] hover:bg-[#2a1c08] disabled:opacity-40 cursor-pointer inline-flex items-center justify-center gap-2"
                  >
                    <Sun className="w-4 h-4 text-[#f59e0b]" />
                    Активировать сборщик Буссарда (+24 т ION · {formatDurationDays(durs.bussardDays)})
                  </button>
                </div>
              ) : !selectedSiteState.probed ? (
                <div className="flex flex-col gap-3">
                  <div className="bg-[#06090f] border border-[#182233] p-3 text-xs flex flex-col gap-1.5">
                    <div className="flex justify-between">
                      <span className="text-[#7c8ea6]">Статус геологии:</span>
                      <span className="text-[#cbd5e1]">
                        {selectedSiteState.radarRevealed
                          ? `Следы сигнала (${FOCUS_SHORT[selectedSite.focus]})`
                          : 'Не просканировано DSS'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#7c8ea6]">Покрытие провинции:</span>
                      <span className="text-[#f59e0b] font-mono tabular-nums">
                        {selectedSiteState.scanProgressPct}% / 25% нужно
                      </span>
                    </div>
                    <p className="text-[11px] text-[#8ba0bc] font-sans-tech pt-1 border-t border-[#141d2c]">
                      Кликните по глобусу (включая грави-изгиб вокруг лимба) для залпа зондом DSS. При 0 зондов используйте бесплатный пассивный радар над картой.
                    </p>
                  </div>

                  <button
                    onClick={() => handleFireProbeAt(selectedSite.latDeg, selectedSite.lonDeg, false)}
                    disabled={!canFireDss}
                    className="w-full py-2.5 px-3 text-xs font-semibold bg-[#0e263d] border border-[#38bdf8] text-[#bae6fd] hover:bg-[#153554] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center gap-2"
                  >
                    <Crosshair className="w-4 h-4 text-[#38bdf8]" />
                    {state.surfaceProbes <= 0
                      ? 'Нет зондов DSS (используйте Радар или [6] Инженерию)'
                      : reloadEndTs
                        ? `Перезарядка обоймы (${reloadPct}%)...`
                        : `Залп DSS в центр провинции (-1 зонд · обойма ${clipAmmo}/3)`}
                  </button>
                </div>
              ) : (
                /* Probed Province: Coarse Probabilistic Ranges + Pad Scouting & Well Deepening */
                <div className="flex flex-col gap-3">
                  {/* Coarse Orbital Geology Header */}
                  <div className="grid grid-cols-3 gap-2 text-xs bg-[#06090f] border border-[#182233] p-2.5 font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-[#64748b]">ОЦЕНКА БОГАТСТВА</div>
                      <div className="text-[#34d399] font-semibold">
                        ×{selectedEstimates?.richnessMin}–{selectedEstimates?.richnessMax}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#64748b]">ТОЧНОСТЬ DSS</div>
                      <div className="text-[#e2ecfa] font-medium">
                        {selectedEstimates?.confidenceLabel}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#64748b]">
                        {isGiant ? 'ТУРБУЛЕНТНОСТЬ' : 'ОПАСНОСТЬ'}
                      </div>
                      <div
                        className={
                          (selectedGiantConditions?.liveHazardPct ?? selectedSite.hazardPct) > 22
                            ? 'text-[#f59e0b] font-semibold'
                            : 'text-[#cbd5e1]'
                        }
                      >
                        {isSelectedLanded
                          ? '0% (посадка)'
                          : isGiant && selectedEstimates
                            ? `${selectedEstimates.turbulence.minPct}–${selectedEstimates.turbulence.maxPct}%`
                            : `${selectedSite.hazardPct}%`}
                      </div>
                    </div>
                  </div>

                  {/* Coarse Probability Bounds (Never Exact Values!) */}
                  {isGiant && selectedEstimates && selectedGiantConditions ? (
                    <div className="bg-[#06090f] border border-[#182233] p-3 flex flex-col gap-2 text-xs font-mono tabular-nums">
                      <div className="flex justify-between items-center">
                        <span className="text-[#8ba0bc]">Орбит. прогноз ION:</span>
                        <span className={`font-semibold ${probColorClass(selectedEstimates.ion.label)}`}>
                          {selectedEstimates.ion.label} ({selectedEstimates.ion.minPct}–{selectedEstimates.ion.maxPct}%)
                        </span>
                      </div>
                      <div className="flex justify-between items-center pt-1.5 border-t border-[#141d2c]">
                        <span className="text-[#8ba0bc]">Струйные течения сейчас:</span>
                        <span className={selectedGiantConditions.activeJet ? 'text-[#34d399] font-semibold' : 'text-[#64748b]'}>
                          {selectedGiantConditions.activeJet
                            ? `Активный поток ×${selectedGiantConditions.ionMult} · турб. ${selectedGiantConditions.liveHazardPct}%`
                            : `Спокойно (×1.00 · турб. ${selectedGiantConditions.liveHazardPct}%)`}
                        </span>
                      </div>
                    </div>
                  ) : (
                    selectedEstimates && (
                      <div className="bg-[#06090f] border border-[#182233] p-3 flex flex-col gap-2 text-xs">
                        {(
                          [
                            ['Водный лёд (H2O)', selectedEstimates.ice, 'bg-[#38bdf8]'],
                            ['Силикатная руда', selectedEstimates.ore, 'bg-[#94a3b8]'],
                            ['Редкие металлы', selectedEstimates.rare, 'bg-[#f59e0b]'],
                            ['Экзот. изотопы (Iso)', selectedEstimates.iso, 'bg-[#c084fc]'],
                          ] as const
                        ).map(([lbl, pr, barCol]) => {
                          const mid = (pr.minPct + pr.maxPct) / 2;
                          return (
                            <div key={lbl}>
                              <div className="flex justify-between text-[11px] mb-0.5 font-mono tabular-nums">
                                <span className="text-[#8ba0bc]">{lbl}</span>
                                <span className={probColorClass(pr.label)}>
                                  {pr.label} ({pr.minPct}–{pr.maxPct}%)
                                </span>
                              </div>
                              <div className="h-1 bg-[#04060a] relative">
                                <div className={`h-full ${barCol} opacity-80`} style={{ width: `${mid}%` }} />
                              </div>
                            </div>
                          );
                        })}
                        <div className="text-[10.5px] text-[#64748b] pt-1 border-t border-[#141d2c] font-sans-tech">
                          Точная богатая жила и состав открываются только при высадке буровой площадки. Пробуждение геологов, астрофизиков и низкая полярная орбита сужают разброс.
                        </div>
                      </div>
                    )
                  )}

                  {/* Active Landing Pad & Well Deepening Card */}
                  {selectedSiteState.activePad ? (
                    <div className="bg-[#081320] border border-[#243852] p-3 flex flex-col gap-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[10.5px] text-[#34d399] font-semibold font-mono tabular-nums">
                            ПЛОЩАДКА #{selectedSiteState.activePad.padIndex} ·{' '}
                            {Math.abs(selectedSiteState.activePad.latDeg)}°
                            {selectedSiteState.activePad.latDeg >= 0 ? 'N' : 'S'}{' '}
                            {Math.abs(selectedSiteState.activePad.lonDeg)}°
                            {selectedSiteState.activePad.lonDeg >= 0 ? 'E' : 'W'}
                          </div>
                          <div className="text-sm font-semibold text-white mt-0.5">
                            {selectedSiteState.activePad.veinLabel}{' '}
                            <span className="text-[#34d399] font-mono tabular-nums">
                              (×{selectedSiteState.activePad.veinRichnessMult})
                            </span>
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-[10px] text-[#64748b]">КПД СКВАЖИНЫ</div>
                          <div className="text-xs font-semibold text-[#7dd3fc]">
                            {Math.round(getWellEfficiency(selectedSiteState.activePad.wellWearDays) * 100)}% (мин. 40%)
                          </div>
                        </div>
                      </div>

                      {!isGiant && (
                        <div className="grid grid-cols-4 gap-1.5 text-[10.5px] bg-[#04060a] border border-[#182233] p-2 font-mono tabular-nums">
                          <div>
                            <span className="text-[#64748b]">Лёд: </span>
                            <span className="text-[#7dd3fc]">
                              {Math.round(selectedSiteState.activePad.iceShare * 100)}%
                            </span>
                          </div>
                          <div>
                            <span className="text-[#64748b]">Руда: </span>
                            <span className="text-[#cbd5e1]">
                              {Math.round(selectedSiteState.activePad.oreShare * 100)}%
                            </span>
                          </div>
                          <div>
                            <span className="text-[#64748b]">Редк: </span>
                            <span className="text-[#fde68a]">
                              {Math.round(selectedSiteState.activePad.rareShare * 100)}%
                            </span>
                          </div>
                          <div>
                            <span className="text-[#64748b]">Iso: </span>
                            <span className="text-[#e9d5ff]">
                              {Math.round(selectedSiteState.activePad.isoShare * 100)}%
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Drone Stepper on Active Pad */}
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => onAssignSiteDrone(selectedSite.id, isGiant ? 'SKIMMER' : 'DRILL', -1)}
                            disabled={
                              busy ||
                              (isGiant ? selectedSiteState.deployedSkimmers <= 0 : selectedSiteState.deployedDrills <= 0)
                            }
                            className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#cbd5e1] hover:border-[#38bdf8] disabled:opacity-30 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-10 text-center text-sm font-bold text-white font-mono tabular-nums">
                            {isGiant ? selectedSiteState.deployedSkimmers : selectedSiteState.deployedDrills}
                          </span>
                          <button
                            onClick={() => onAssignSiteDrone(selectedSite.id, isGiant ? 'SKIMMER' : 'DRILL', 1)}
                            disabled={busy || freeForKind <= 0}
                            className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#cbd5e1] hover:border-[#38bdf8] disabled:opacity-30 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-[11px] text-[#7c8ea6] ml-1">
                            {isGiant ? 'скимм.' : 'буров.'} (своб. {freeForKind})
                          </span>
                        </div>

                        <button
                          onClick={() =>
                            onScoutDeployPad(
                              selectedSite.id,
                              isGiant ? 'SKIMMER' : 'DRILL',
                              Math.max(
                                1,
                                (isGiant ? selectedSiteState.deployedSkimmers : selectedSiteState.deployedDrills) ||
                                  deployCountInput
                              )
                            )
                          }
                          disabled={
                            busy ||
                            Boolean(dronesTask) ||
                            state.resources.lh2Lox < deploySpecs.lh2Cost ||
                            (freeForKind <= 0 &&
                              (isGiant ? selectedSiteState.deployedSkimmers : selectedSiteState.deployedDrills) <= 0 &&
                              !isSelectedLanded)
                          }
                          className="px-2.5 py-1.5 text-[11px] bg-[#1c1306] border border-[#f59e0b]/80 text-[#fde68a] hover:bg-[#2a1c08] disabled:opacity-35 cursor-pointer"
                          title="Перебросить дроны на новую точку в провинции — сбросит КПД скважины на 100% и заново определит жилу"
                        >
                          Новая площадка (-{deploySpecs.lh2Cost}т LOX · {formatDurationDays(deploySpecs.durationDays)})
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* No Active Pad Yet: Scout & Deploy Drones (6-18h + minimal LH2/LOX) */
                    <div className="bg-[#081320] border border-[#243852] p-3 flex flex-col gap-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#e2ecfa] inline-flex items-center gap-1.5">
                          {isGiant ? (
                            <Wind className="w-4 h-4 text-[#38bdf8]" />
                          ) : (
                            <Pickaxe className="w-4 h-4 text-[#f59e0b]" />
                          )}
                          {isGiant ? 'Вывод скиммеров на поток' : 'Разведка площадки и высадка буров'}
                        </span>
                        <span className="text-[11px] text-[#7c8ea6] font-mono tabular-nums">
                          Свободно: {freeForKind}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => setDeployCountInput((c) => Math.max(1, c - 1))}
                            disabled={freeForKind <= 1}
                            className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#cbd5e1] hover:border-[#38bdf8] disabled:opacity-30 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-8 text-center text-sm font-bold text-white font-mono tabular-nums">
                            {deployCountInput}
                          </span>
                          <button
                            onClick={() => setDeployCountInput((c) => Math.min(freeForKind, c + 1))}
                            disabled={deployCountInput >= freeForKind}
                            className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#cbd5e1] hover:border-[#38bdf8] disabled:opacity-30 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <button
                          onClick={() =>
                            onScoutDeployPad(
                              selectedSite.id,
                              isGiant ? 'SKIMMER' : 'DRILL',
                              deployCountInput
                            )
                          }
                          disabled={
                            busy ||
                            Boolean(dronesTask) ||
                            state.resources.lh2Lox < deploySpecs.lh2Cost ||
                            (freeForKind <= 0 && !isSelectedLanded)
                          }
                          className="flex-1 py-2 px-3 text-xs font-semibold bg-[#0e263d] border border-[#38bdf8] text-[#bae6fd] hover:bg-[#153554] disabled:opacity-35 cursor-pointer"
                        >
                          Разведать и развернуть (-{deploySpecs.lh2Cost}т LOX · {formatDurationDays(deploySpecs.durationDays)})
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Surface EVA Sampling Bonus */}
                  {isSelectedLanded && !selectedSiteState.evaSampled && (
                    <button
                      onClick={() => onEvaFieldSample(selectedSite.id)}
                      disabled={busy || Boolean(scannerTask)}
                      className="w-full py-2 px-3 text-xs font-semibold bg-[#09291f] border border-[#34d399] text-[#a7f3d0] hover:bg-[#0e3d2e] disabled:opacity-40 cursor-pointer"
                    >
                      Полевой отбор кернов EVA (+{Math.round(selectedSite.scienceBonus * crewBonus.scienceDataMult)} Data · {formatDurationDays(durs.evaSampleDays)})
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Planetary Science, ESI & Habitable Certification Card */}
          <div className="bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#e2ecfa] inline-flex items-center gap-1.5">
                <Microscope className="w-4 h-4 text-[#34d399]" />
                НАУЧНАЯ СЕРТИФИКАЦИЯ И ESI
              </h3>
              <span className="text-xs text-[#34d399] font-mono tabular-nums">
                ×{crewBonus.scienceDataMult.toFixed(1)} данные
              </span>
            </div>

            {isScannablePlanet ? (
              <>
                <div className="bg-[#06090f] border border-[#182233] p-2.5 text-[11px] flex items-center justify-between gap-2">
                  <span className="text-[#8ba0bc] inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#38bdf8]" />
                    Астрофизики: {crewBonus.astroAwake ? 'акт.' : 'стз.'} · Геологи: {crewBonus.engAwake ? 'акт.' : 'стз.'} · Ксенобиологи:{' '}
                    {crewBonus.xenoAwake ? 'акт.' : 'стз.'}
                  </span>
                  {(!crewBonus.astroAwake || !crewBonus.xenoAwake || !crewBonus.engAwake) && (
                    <button
                      onClick={() => onNavigate('crew')}
                      className="text-[#38bdf8] hover:underline cursor-pointer shrink-0"
                    >
                      Экипаж →
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#8ba0bc]">Орбитальный</span>
                      <span>{exp.orbitalScanPct}%</span>
                    </div>
                    <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
                      <div className="h-full bg-[#38bdf8]" style={{ width: `${exp.orbitalScanPct}%` }} />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#8ba0bc]">Глубинный</span>
                      <span>{exp.deepScanPct}%</span>
                    </div>
                    <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
                      <div className="h-full bg-[#34d399]" style={{ width: `${exp.deepScanPct}%` }} />
                    </div>
                  </div>
                </div>

                <div className="text-xs flex flex-col gap-1 bg-[#06090f] border border-[#182233] p-2.5 font-mono tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#7c8ea6]">Точный индекс ESI:</span>
                    <span className={exp.orbitalScanPct >= 100 && body.trueEsi >= 0.78 ? 'text-[#34d399] font-bold' : 'text-[#e2ecfa]'}>
                      {exp.orbitalScanPct >= 100 ? body.trueEsi.toFixed(2) : 'Требуется скан'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#7c8ea6]">Биосигнатуры:</span>
                    <span className="text-[#cbd5e1] text-right max-w-[62%] font-sans-tech">
                      {exp.deepScanPct >= 100 ? body.biosignature || 'Не выявлены' : 'Нужен глубинный анализ'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  {exp.orbitalScanPct < 100 && (
                    <div className="flex flex-col gap-1">
                      <button
                        onClick={() => onScanBody('ORBITAL')}
                        disabled={busy || Boolean(scannerTask)}
                        className="w-full py-2 px-3 text-xs font-semibold bg-[#0e263d] border border-[#38bdf8] text-[#bae6fd] hover:bg-[#153554] disabled:opacity-40 cursor-pointer"
                      >
                        Орбитальный скан (+{Math.round(50 * crewBonus.scanSpeedMult * (orbitalProfile.isPolarOrbit ? 1.45 : 1))}% · {formatDurationDays(durs.orbitalScanDays)})
                      </button>
                      <div className={`text-[10px] ${orbitalProfile.isPolarOrbit ? 'text-[#34d399]' : 'text-[#64748b]'}`}>
                        {orbitalProfile.isPolarOrbit
                          ? `Полярная орбита (${orbitalProfile.incDeg.toFixed(0)}°): +45% к скорости орб. скана и шире полоса DSS`
                          : `Наклонение ${orbitalProfile.incDeg.toFixed(0)}° (увеличьте до ≥55° в [3] Системе для +45% скана)`}
                      </div>
                    </div>
                  )}

                  {exp.orbitalScanPct >= 100 && exp.deepScanPct < 100 && (
                    <button
                      onClick={() => onScanBody('DEEP')}
                      disabled={busy || Boolean(scannerTask)}
                      className="w-full py-2 px-3 text-xs font-semibold bg-[#09291f] border border-[#34d399] text-[#a7f3d0] hover:bg-[#0d3b2c] disabled:opacity-40 cursor-pointer"
                    >
                      Глубинный анализ (+{Math.round(45 * crewBonus.scanSpeedMult)}% · {formatDurationDays(durs.deepScanDays)})
                    </button>
                  )}

                  {canCertify && (
                    <button
                      onClick={onCertifyAndTransmit}
                      disabled={busy || !crewBonus.xenoAwake}
                      className="w-full py-2 px-3 text-xs font-semibold bg-[#0a3326] border border-[#34d399] text-white hover:bg-[#0e4735] disabled:opacity-45 cursor-pointer inline-flex items-center justify-center gap-2"
                    >
                      <Radio className="w-4 h-4 text-[#34d399]" />
                      {crewBonus.xenoAwake
                        ? `Сертифицировать (Земля: ${(state.earthYear + currentStar.distFromSol).toFixed(1)})`
                        : 'Пробудите Ксенобиологов для сертификации'}
                    </button>
                  )}

                  {body.isChemosyntheticOcean &&
                    exp.deepScanPct >= 100 &&
                    !state.chemosyntheticDiscoveries[body.id] && (
                      <button
                        onClick={onCertifyChemosynthetic}
                        disabled={busy || !crewBonus.xenoAwake}
                        className="w-full py-2 px-3 text-xs font-semibold bg-[#1f0d2e] border border-[#c084fc] text-[#f3e8ff] hover:bg-[#2f1445] disabled:opacity-45 cursor-pointer inline-flex items-center justify-center gap-2"
                      >
                        <Sparkles className="w-4 h-4 text-[#c084fc]" />
                        {crewBonus.xenoAwake
                          ? `Подтвердить хемосинтетическую биосферу (+${Math.round(240 * crewBonus.scienceDataMult)} Data)`
                          : 'Пробудите Ксенобиологов для подтверждения океана'}
                      </button>
                    )}

                  {body.isChemosyntheticOcean && state.chemosyntheticDiscoveries[body.id] && (
                    <div className="bg-[#180c24] border border-[#c084fc]/60 px-3 py-2 text-xs text-[#e9d5ff] flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#c084fc] shrink-0" />
                      <span>Хемосинтетический подлёдный океан задокументирован!</span>
                    </div>
                  )}

                  {exp.certified && (
                    <div className="bg-[#08221a] border border-[#34d399]/60 px-3 py-2 text-xs text-[#a7f3d0] flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#34d399] shrink-0" />
                      <span>
                        {body.id === 'sol-earth'
                          ? 'Эталонная обитаемая планета (Земля 2950).'
                          : 'Мир сертифицирован! Радиопакет в пути к Земле.'}
                      </span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="text-xs text-[#64748b] font-sans-tech">
                Покрывайте планету или пояс зондами DSS на глобусе слева: 90% покрытия в пределах нормы эффективности приносит +25% Data и уточняет геологические карты.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
