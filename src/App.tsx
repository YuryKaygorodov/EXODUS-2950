import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RotateCcw, Volume2, VolumeX, Waves } from 'lucide-react';
import { getSectorStars, generateStarSystem, computeLongRangeScan, starDistanceLy } from './engine/galaxyGen';
import { shipAudio, type AudioPrefs } from './engine/sound';
import { computeHybridFlightPlan, evaluateHybridShipAt } from './engine/relativity';
import {
  DAY_SEC,
  PROGRADE_ECL_NORMAL,
  buildSystemGravityMap,
  computeSasDirection,
  createInitialOrbitalState,
  getBodyHelioStateSI,
  getShipHelioStateSI,
  stateToKeplerElements,
  stepOrbitalSimulation,
  vCross,
  vNorm,
  vNormalize,
  vRotateAroundAxis,
  vScale,
  type InterplanetaryPlan,
  type OrbitAdjustPlan,
} from './engine/orbitalPhysics';
import { getParkingOrbitKm } from './engine/trueScale';
import {
  computeBodyDssCoverage,
  evaluateOrbitAndLanding,
  getBodySurfaceSites,
  getDroneDeploySpecs,
  getGiantBandLiveConditions,
  getOrbitYieldMultiplier,
  getOrbitalDssProfile,
  getWellEfficiency,
  rollPadVein,
} from './engine/surfaceGen';
import {
  createInterstellarIncident,
  createSkimmerIncident,
  createSolarFlareIncident,
} from './engine/incidents';
import {
  MODULE_DEFINITIONS,
  STATION_SYSTEM_DEFINITIONS,
  TIME_SPEED_PRESETS,
  createInitialGameState,
  formatDurationDays,
  formatSystemClock,
  getCrewBonuses,
  getDailyLoxConsumption,
  getDriveSpecs,
  getDroneLimits,
  getEffectiveInterferometerRange,
  getEffectiveUpgradeCostMult,
  getOperationDurations,
  getShipMassBreakdown,
  getStationSystemBonuses,
  getSyntheticBonuses,
  getTankCapacities,
  isDockedAtEarthStation,
  loadGameState,
  normalizeAllocation,
  pushLog,
  saveGameState,
} from './state/gameState';
import { StarMap } from './components/StarMap';
import { RelativisticViewport } from './components/RelativisticViewport';
import { SystemOrrery } from './components/SystemOrrery';
import { OperationsPanel } from './components/OperationsPanel';
import { CrewAndStasis } from './components/CrewAndStasis';
import { ShipEngineering } from './components/ShipEngineering';
import { ArchiveLog } from './components/ArchiveLog';
import { IncidentModal } from './components/IncidentModal';
import type {
  ActiveIncident,
  ActiveInterstellarFlight,
  BodyDssState,
  BodyExplorationState,
  CelestialBody,
  CrewSpecialty,
  DeepIrScanCone,
  EngineMode,
  GameState,
  ModuleKey,
  OrbitRegime,
  OrbitalControlMode,
  SasMode,
  ScreenId,
  ShipTask,
  SiteRuntimeState,
  StarNode,
  StationSystemKey,
  SyntheticSector,
} from './types/game';

const NAV_TABS: { id: ScreenId; keyNum: string; label: string }[] = [
  { id: 'starmap', keyNum: '1', label: 'КАРТА СЕКТОРА' },
  { id: 'flight', keyNum: '2', label: 'ПЕРЕЛЁТ' },
  { id: 'system', keyNum: '3', label: 'СИСТЕМА' },
  { id: 'operations', keyNum: '4', label: 'ОПЕРАЦИИ' },
  { id: 'crew', keyNum: '5', label: 'ЭКИПАЖ И СТАЗИС' },
  { id: 'engineering', keyNum: '6', label: 'ИНЖЕНЕРИЯ' },
  { id: 'archive', keyNum: '7', label: 'АРХИВ' },
];

const SLOT_SHORT_LABELS: Record<ShipTask['slot'], string> = {
  ORBIT: 'ОРБИТА',
  SCANNER: 'СКАНЕР',
  DRONES: 'ДРОНЫ',
  INTERFEROMETER: 'ИНТЕРФ.',
  FACTORY: 'ЗАВОД',
  REPAIR: 'РЕМОНТ',
  UPGRADE: 'МОДУЛЬ',
  CREW: 'СТАЗИС',
};

function defaultSiteState(): SiteRuntimeState {
  return {
    probed: false,
    scanProgressPct: 0,
    radarRevealed: false,
    iceMined: 0,
    oreMined: 0,
    rareMined: 0,
    isoMined: 0,
    deployedDrills: 0,
    deployedSkimmers: 0,
    activePad: null,
  };
}

function defaultBodyDss(): BodyDssState {
  return {
    coveragePct: 0,
    probesUsed: 0,
    efficiencyBonusAwarded: false,
    impacts: [],
    passiveRadarPct: 0,
  };
}

/**
 * Applies continuous resource extraction across all active sites on the current body.
 * Hazard probabilities scale continuously with deltaDays using Poisson survival math.
 */
function applyBodyExtractionTick(
  prev: GameState,
  body: CelestialBody,
  deltaDays: number,
  checkHazards: boolean
): {
  nextSiteStates: Record<string, SiteRuntimeState>;
  dIce: number;
  dOre: number;
  dRare: number;
  dIso: number;
  dIon: number;
  shuttleLoxSpent: number;
  lostSkimmers: number;
  lostDrills: number;
  triggerSkimmerIncident: boolean;
} {
  const sites = getBodySurfaceSites(body);
  const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
  const isGiant = body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT';
  const isStar = body.kind === 'STAR';

  let dIce = 0;
  let dOre = 0;
  let dRare = 0;
  let dIso = 0;
  let dIon = 0;
  let shuttleLoxSpent = 0;
  let lostSkimmers = 0;
  let lostDrills = 0;
  let triggerSkimmerIncident = false;

  // Continuous-time hazard scaling (~12 days = 1 full risk window)
  const hazardWindow = 1 - Math.exp(-deltaDays / 14);

  let changed = false;
  const nextSiteStates: Record<string, SiteRuntimeState> = { ...prev.siteStates };

  for (const s of sites) {
    const st = nextSiteStates[s.id];
    const isLandedHere = prev.orbitRegime === 'SURFACE' && prev.landedSiteId === s.id;
    const altMult = getOrbitYieldMultiplier(prev.orbitRegime, isLandedHere);

    if (isGiant) {
      const sk = st?.deployedSkimmers ?? 0;
      if (sk <= 0) continue;
      changed = true;
      const jet = getGiantBandLiveConditions(s, body, prev.systemDay);
      dIon += sk * (s.ionRichness * 0.14) * jet.ionMult * altMult * synBonus.droneYieldMult * deltaDays;

      if (checkHazards && hazardWindow > 0) {
        const riskFactor = prev.orbitRegime === 'LOW_ORBIT' ? 0.65 : 1.0;
        const safety = 1 - synBonus.droneSafetyPct / 100;
        const pLoss = (jet.liveHazardPct / 100) * 0.28 * riskFactor * safety * hazardWindow;
        if (Math.random() < pLoss * 0.35 && !prev.activeIncident && !triggerSkimmerIncident) {
          triggerSkimmerIncident = true;
        } else if (Math.random() < pLoss && sk > 0) {
          lostSkimmers += 1;
          nextSiteStates[s.id] = { ...st, deployedSkimmers: Math.max(0, sk - 1) };
        }
      }
    } else if (!isStar) {
      const dr = st?.deployedDrills ?? 0;
      const shipDirect = isLandedHere ? 1.8 : 0;
      const effectiveUnits = dr + shipDirect;
      if (effectiveUnits <= 0) continue;

      const curSt = st || defaultSiteState();
      const pad = curSt.activePad ?? rollPadVein(s, body, 1);

      let fuelScale = 1.0;
      if (!isLandedHere && dr > 0 && body.gravityG > 0.15) {
        const orbFactor = prev.orbitRegime === 'LOW_ORBIT' ? 0.55 : 1.0;
        const reqLox = dr * body.gravityG * 0.28 * orbFactor * deltaDays;
        const availLox = Math.max(0, prev.resources.lh2Lox - shuttleLoxSpent);
        if (availLox < reqLox) {
          fuelScale = reqLox > 0 ? availLox / reqLox : 0;
        }
        shuttleLoxSpent += reqLox * fuelScale;
      }

      if (fuelScale <= 0.001) continue;

      changed = true;
      const wellEff = getWellEfficiency(pad.wellWearDays);
      const gross =
        effectiveUnits *
        2.5 *
        pad.veinRichnessMult *
        wellEff *
        altMult *
        synBonus.droneYieldMult *
        deltaDays *
        fuelScale;

      const takeIce = gross * pad.iceShare;
      const takeOre = gross * pad.oreShare;
      const takeRare = gross * pad.rareShare;
      const takeIso = gross * pad.isoShare;

      dIce += takeIce;
      dOre += takeOre;
      dRare += takeRare;
      dIso += takeIso;

      let nextDr = dr;
      if (checkHazards && !isLandedHere && dr > 0 && hazardWindow > 0) {
        const riskFactor = prev.orbitRegime === 'LOW_ORBIT' ? 0.6 : 1.0;
        const safety = 1 - synBonus.droneSafetyPct / 100;
        const pLoss = (s.hazardPct / 100) * 0.18 * riskFactor * safety * hazardWindow;
        if (Math.random() < pLoss) {
          lostDrills += 1;
          nextDr = Math.max(0, dr - 1);
        }
      }

      const wearDelta = deltaDays * (0.65 + 0.12 * effectiveUnits);
      nextSiteStates[s.id] = {
        ...curSt,
        iceMined: curSt.iceMined + takeIce,
        oreMined: curSt.oreMined + takeOre,
        rareMined: curSt.rareMined + takeRare,
        isoMined: curSt.isoMined + takeIso,
        deployedDrills: nextDr,
        activePad: {
          ...pad,
          wellWearDays: pad.wellWearDays + wearDelta,
        },
      };
    }
  }

  return {
    nextSiteStates: changed ? nextSiteStates : prev.siteStates,
    dIce,
    dOre,
    dRare,
    dIso,
    dIon,
    shuttleLoxSpent,
    lostSkimmers,
    lostDrills,
    triggerSkimmerIncident,
  };
}

/**
 * Recalls all drones deployed on any site of a given body (used when departing orbit).
 */
function clearBodyDeployedDrones(
  siteStates: Record<string, SiteRuntimeState>,
  body: CelestialBody
): Record<string, SiteRuntimeState> {
  const sites = getBodySurfaceSites(body);
  let changed = false;
  const next = { ...siteStates };
  for (const s of sites) {
    const st = next[s.id];
    if (st && (st.deployedDrills > 0 || st.deployedSkimmers > 0)) {
      changed = true;
      next[s.id] = { ...st, deployedDrills: 0, deployedSkimmers: 0 };
    }
  }
  return changed ? next : siteStates;
}

/**
 * Executes the final outcome of a timed ShipTask once progressDays >= durationDays.
 */
function completeShipTask(prev: GameState, task: ShipTask, stars: StarNode[]): GameState {
  const caps = getTankCapacities(prev.modules.tanks);
  const p = task.payload;

  switch (task.kind) {
    case 'CHANGE_ORBIT': {
      const nextRegime = p.nextRegime as OrbitRegime;
      const siteId = typeof p.siteId === 'string' && p.siteId ? p.siteId : null;
      const bodyName = String(p.bodyName || '');
      const siteName = String(p.siteName || '');
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
      let nextOrbital = prev.orbital;
      if (body) {
        const gravMap = buildSystemGravityMap(star, sys);
        const info = gravMap.get(body.id);
        if (nextRegime === 'SURFACE') {
          nextOrbital = prev.orbital
            ? { ...prev.orbital, throttle: 0, autopilot: null, controlMode: 'MANUAL' }
            : null;
        } else if (!prev.orbital || prev.orbital.parentId !== body.id || prev.orbitRegime === 'SURFACE' || !info) {
          nextOrbital = createInitialOrbitalState(star, sys, body.id, nextRegime, prev.systemDay);
        } else {
          const rParkKm = getParkingOrbitKm(body, info.radiusM / 1000, nextRegime);
          const rParkM = Math.min(info.rSoi * 0.55, rParkKm * 1000);
          const rHat = vNormalize(prev.orbital.r);
          const hHat = vNormalize(vCross(prev.orbital.r, prev.orbital.v), PROGRADE_ECL_NORMAL);
          const tHat = vNormalize(vCross(hHat, rHat));
          const vCirc = Math.sqrt(info.mu / Math.max(1000, rParkM));
          nextOrbital = {
            ...prev.orbital,
            r: vScale(rHat, rParkM),
            v: vScale(tHat, vCirc),
            attitude: tHat,
            throttle: 0,
            autopilot: null,
          };
        }
      }

      const logMsg =
        nextRegime === 'SURFACE'
          ? `Посадка EXODUS-1 завершена: участок «${siteName}» (${bodyName}). Буры корпуса активны (×2.25).`
          : nextRegime === 'LOW_ORBIT'
            ? `Корабль вышел на низкую орбиту ${bodyName} (скорость дронов ×1.45).`
            : `Корабль вышел на высокую орбиту ${bodyName}.`;

      return {
        ...prev,
        orbitRegime: nextRegime,
        landedSiteId: nextRegime === 'SURFACE' ? siteId : null,
        orbital: nextOrbital,
        log: pushLog(prev, 'NAV', logMsg),
      };
    }

    case 'RADAR_SWEEP': {
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === String(p.bodyId));
      if (!body) return prev;
      const sites = getBodySurfaceSites(body);
      const gravMap = buildSystemGravityMap(star, sys);
      const curDss = prev.bodyDss[body.id] || defaultBodyDss();
      const profile = getOrbitalDssProfile(body, prev.orbitRegime, prev.orbital, gravMap, prev.crew, curDss);
      const nextPassive = Math.min(100, curDss.passiveRadarPct + profile.passiveRadarGainPct);
      const nextDss: BodyDssState = {
        ...curDss,
        passiveRadarPct: nextPassive,
      };
      const summary = computeBodyDssCoverage(body, sites, nextDss);
      nextDss.coveragePct = summary.coveragePct;

      const nextSiteStates = { ...prev.siteStates };
      let newlyRevealed = 0;
      for (const s of sites) {
        const cur = nextSiteStates[s.id] || defaultSiteState();
        const cov = Math.max(cur.scanProgressPct, summary.provinceCoverage[s.id] ?? 0);
        const nowProbed = cur.probed || cov >= 25;
        if (!cur.probed && nowProbed) newlyRevealed += 1;
        nextSiteStates[s.id] = {
          ...cur,
          scanProgressPct: cov,
          probed: nowProbed,
          radarRevealed: cur.radarRevealed || cov >= 12,
        };
      }

      const exp: BodyExplorationState = prev.bodyExploration[body.id] || {
        orbitalScanPct: 0,
        deepScanPct: 0,
        certified: false,
        transmittedToEarth: false,
        iceMined: 0,
        oreMined: 0,
        rareMined: 0,
        isoMined: 0,
      };
      const nextOrbPct = Math.max(exp.orbitalScanPct, Math.min(100, Math.round(summary.coveragePct / 0.9)));
      const newlyScanned = exp.orbitalScanPct < 100 && nextOrbPct >= 100;
      const crewBonus = getCrewBonuses(prev.crew);
      const dataGain = Math.round((4 + newlyRevealed * 3) * crewBonus.scienceDataMult);

      return {
        ...prev,
        bodyDss: {
          ...prev.bodyDss,
          [body.id]: nextDss,
        },
        siteStates: nextSiteStates,
        bodyExploration: {
          ...prev.bodyExploration,
          [body.id]: {
            ...exp,
            orbitalScanPct: nextOrbPct,
            discoveredEarthYear: exp.discoveredEarthYear ?? prev.earthYear,
            discoveredTau: exp.discoveredTau ?? prev.shipTau,
          },
        },
        stats: {
          ...prev.stats,
          worldsScanned: prev.stats.worldsScanned + (newlyScanned ? 1 : 0),
        },
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData + dataGain,
        },
        log: pushLog(
          prev,
          'SCI',
          `Пассивный радарный скан ${body.name}: покрытие поверхности ${summary.coveragePct}% (+${dataGain} Data).`
        ),
      };
    }

    case 'LAUNCH_PROBE': {
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === String(p.bodyId));
      const siteId = String(p.siteId);
      if (!body) return prev;
      const site = getBodySurfaceSites(body).find((s) => s.id === siteId);
      if (!site) return prev;
      const cur = prev.siteStates[siteId] || defaultSiteState();
      const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
      const crewBonus = getCrewBonuses(prev.crew);
      const sciGain = Math.round(
        site.scienceBonus * 0.65 * synBonus.sciencePassiveMult * (crewBonus.astroAwake ? 1.4 : 1.0)
      );

      return {
        ...prev,
        siteStates: {
          ...prev.siteStates,
          [siteId]: {
            ...cur,
            probed: true,
            scanProgressPct: 100,
            radarRevealed: true,
          },
        },
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData + sciGain,
        },
        log: pushLog(
          prev,
          'OPS',
          `Зонд DSS картировал регион «${site.name}» (${body.name}), +${sciGain} Data.`
        ),
      };
    }

    case 'SCOUT_DEPLOY_DRONE': {
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === String(p.bodyId));
      const siteId = String(p.siteId);
      const kind = (p.kind as 'DRILL' | 'SKIMMER') || 'DRILL';
      const requestedCount = Math.max(0, Number(p.count) || 0);
      if (!body) return prev;
      const sites = getBodySurfaceSites(body);
      const site = sites.find((s) => s.id === siteId);
      if (!site) return prev;

      const cur = prev.siteStates[siteId] || defaultSiteState();
      const nextPadIndex = (cur.activePad?.padIndex ?? 0) + 1;
      const newPad = rollPadVein(site, body, nextPadIndex);

      if (kind === 'SKIMMER') {
        const deployedElsewhere = sites.reduce(
          (acc, s) => acc + (s.id === siteId ? 0 : (prev.siteStates[s.id]?.deployedSkimmers ?? 0)),
          0
        );
        const free = Math.max(0, prev.skimmerDrones - deployedElsewhere);
        const assigned = Math.min(free, requestedCount);
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          siteStates: {
            ...prev.siteStates,
            [siteId]: {
              ...cur,
              deployedSkimmers: assigned,
              activePad: newPad,
            },
          },
          log: pushLog(
            prev,
            'OPS',
            `Скиммеры (${assigned} ед.) выведены в пояс «${site.name}» (${body.name}). Добыча ION запущена.`
          ),
        };
      }

      const deployedElsewhere = sites.reduce(
        (acc, s) => acc + (s.id === siteId ? 0 : (prev.siteStates[s.id]?.deployedDrills ?? 0)),
        0
      );
      const free = Math.max(0, prev.drillDrones - deployedElsewhere);
      const assigned = Math.min(free, requestedCount);
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        siteStates: {
          ...prev.siteStates,
          [siteId]: {
            ...cur,
            deployedDrills: assigned,
            activePad: newPad,
          },
        },
        log: pushLog(
          prev,
          'OPS',
          `Разведка участка #${newPad.padIndex} в регионе «${site.name}» (${body.name}) завершена: обнаружена ${newPad.veinLabel.toLowerCase()} (×${newPad.veinRichnessMult.toFixed(2)})! Развёрнуто буровых: ${assigned}.`
        ),
      };
    }

    case 'SCAN_BODY': {
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === String(p.bodyId));
      const mode = p.mode as 'ORBITAL' | 'DEEP';
      if (!body) return prev;

      if (Math.random() < 0.08 && !prev.activeIncident && star.id !== 'sol') {
        const inc = createSolarFlareIncident(star.name, prev);
        return {
          ...prev,
          activeIncident: inc,
          log: pushLog(prev, 'ALERT', `Корональная вспышка ${star.name} прервала завершение сканирования.`),
        };
      }

      const exp: BodyExplorationState = prev.bodyExploration[body.id] || {
        orbitalScanPct: 0,
        deepScanPct: 0,
        certified: false,
        transmittedToEarth: false,
        iceMined: 0,
        oreMined: 0,
        rareMined: 0,
        isoMined: 0,
      };
      const crewBonus = getCrewBonuses(prev.crew);
      const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
      const altBonus = prev.orbitRegime === 'SURFACE' ? 1.35 : prev.orbitRegime === 'LOW_ORBIT' ? 1.2 : 1.0;

      let polarBonus = 1.0;
      if (mode === 'ORBITAL' && prev.orbital && prev.orbital.parentId === body.id && prev.orbitRegime !== 'SURFACE') {
        const gravMap = buildSystemGravityMap(star, sys);
        const info = gravMap.get(body.id);
        if (info) {
          const el = stateToKeplerElements(prev.orbital.r, prev.orbital.v, info.mu, info.radiusM);
          const incDeg = (el.iRad * 180) / Math.PI;
          if (incDeg >= 55) polarBonus = 1.45;
        }
      }

      let nextOrb = exp.orbitalScanPct;
      let nextDeep = exp.deepScanPct;
      let dataGain = 0;

      if (mode === 'ORBITAL') {
        nextOrb = Math.min(100, exp.orbitalScanPct + Math.round(50 * crewBonus.scanSpeedMult * altBonus * polarBonus));
        dataGain = Math.round(14 * crewBonus.scienceDataMult * synBonus.sciencePassiveMult);
      } else {
        nextDeep = Math.min(100, exp.deepScanPct + Math.round(45 * crewBonus.scanSpeedMult * altBonus));
        dataGain = Math.round(24 * crewBonus.scienceDataMult * synBonus.sciencePassiveMult);
      }
      const newlyScanned = exp.orbitalScanPct < 100 && nextOrb >= 100;

      return {
        ...prev,
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData + dataGain,
        },
        bodyExploration: {
          ...prev.bodyExploration,
          [body.id]: {
            ...exp,
            orbitalScanPct: nextOrb,
            deepScanPct: nextDeep,
            discoveredEarthYear: exp.discoveredEarthYear ?? prev.earthYear,
            discoveredTau: exp.discoveredTau ?? prev.shipTau,
          },
        },
        stats: {
          ...prev.stats,
          worldsScanned: prev.stats.worldsScanned + (newlyScanned ? 1 : 0),
        },
        log: pushLog(
          prev,
          'SCI',
          `${mode === 'ORBITAL' ? 'Орбитальный скан' : 'Глубинный анализ'} ${body.name} завершён: ${mode === 'ORBITAL' ? nextOrb : nextDeep}% (+${dataGain} Data${polarBonus > 1 ? ', полярная орбита ×1.45' : ''}).`
        ),
      };
    }

    case 'EVA_SAMPLE': {
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === String(p.bodyId));
      const siteId = String(p.siteId);
      if (!body) return prev;
      const site = getBodySurfaceSites(body).find((s) => s.id === siteId);
      const st = prev.siteStates[siteId];
      if (!site || !st) return prev;
      const crewBonus = getCrewBonuses(prev.crew);
      const dataGain = Math.round(site.scienceBonus * crewBonus.scienceDataMult);
      const isoBonus = Math.max(2, Math.round(site.richnessMult * 3));

      return {
        ...prev,
        siteStates: {
          ...prev.siteStates,
          [siteId]: { ...st, evaSampled: true },
        },
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData + dataGain,
          iso: prev.resources.iso + isoBonus,
        },
        log: pushLog(
          prev,
          'SCI',
          `Полевой выход EVA в районе «${site.name}» завершён: +${dataGain} Data, +${isoBonus} т Iso.`
        ),
      };
    }

    case 'BUSSARD_COLLECT': {
      return {
        ...prev,
        shieldPct: Math.max(10, prev.shieldPct - 4),
        resources: {
          ...prev.resources,
          ionFuel: Math.min(caps.ionCap, prev.resources.ionFuel + 24),
        },
        log: pushLog(prev, 'OPS', 'Цикл буссардовского сборщика завершён: +24 т ION (износ щита -4%).'),
      };
    }

    case 'LONG_RANGE_SCAN': {
      const starId = String(p.starId);
      const target = stars.find((s) => s.id === starId);
      const origin = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      if (!target) return prev;
      const stationBonus = getStationSystemBonuses(prev);
      const result = computeLongRangeScan(
        target,
        origin,
        prev.modules.interferometer,
        stationBonus.extraScanRangeLy
      );
      const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
      const dataGain = Math.round(2 * synBonus.sciencePassiveMult);

      return {
        ...prev,
        longRangeScans: {
          ...prev.longRangeScans,
          [starId]: result,
        },
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData + dataGain,
        },
        checklist: {
          ...prev.checklist,
          scannedStar: true,
        },
        log: pushLog(
          prev,
          'SCI',
          `Дальний скан ${target.name} завершён (точность ${result.confidencePct}%): гиганты ${result.estimatedGasGiants}, HZ ${result.hzSignature}.`
        ),
      };
    }

    case 'DEEP_IR_SCAN': {
      const originX = Number(p.originX) || 0;
      const originY = Number(p.originY) || 0;
      const angleRad = Number(p.angleRad) || 0;
      const halfWidthRad = Number(p.halfWidthRad) || (13 * Math.PI) / 180;
      const rangeLy = Number(p.rangeLy) || 24;

      const newlyFound: StarNode[] = [];
      for (const s of stars) {
        if (!s.isRogue) continue;
        if (prev.discoveredRogueIds.includes(s.id)) continue;
        const dx = s.x - originX;
        const dy = s.y - originY;
        const dist2d = Math.hypot(dx, dy);
        if (dist2d > rangeLy || dist2d < 0.05) continue;
        const bearing = Math.atan2(dy, dx);
        const diff = Math.abs(Math.atan2(Math.sin(bearing - angleRad), Math.cos(bearing - angleRad)));
        if (diff <= halfWidthRad) {
          newlyFound.push(s);
        }
      }

      const cone: DeepIrScanCone = {
        id: `ir-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        originX,
        originY,
        angleRad,
        halfWidthRad,
        rangeLy,
        earthYear: Number(prev.earthYear.toFixed(2)),
        foundIds: newlyFound.map((s) => s.id),
      };

      const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
      const dataGain = Math.round((newlyFound.length > 0 ? newlyFound.length * 6 : 2) * synBonus.sciencePassiveMult);
      const nextDiscovered =
        newlyFound.length > 0
          ? [...prev.discoveredRogueIds, ...newlyFound.map((s) => s.id)]
          : prev.discoveredRogueIds;

      const azDeg = Math.round(((angleRad * 180) / Math.PI + 360) % 360);
      const msg =
        newlyFound.length > 0
          ? `ИК-обзор (азимут ${azDeg}°, ${rangeLy} св.л) выявил ${newlyFound.length} тёмн. объект(а): ${newlyFound.map((s) => s.name).join(', ')}! Нанесены на карту сектора (+${dataGain} Data).`
          : `ИК-обзор сектора (азимут ${azDeg}°, ${rangeLy} св.л): гравитационных микролинз и блуждающих тел не обнаружено (+${dataGain} Data за калибровку).`;

      return {
        ...prev,
        discoveredRogueIds: nextDiscovered,
        irScanCones: [...prev.irScanCones.slice(-47), cone],
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData + dataGain,
        },
        checklist: {
          ...prev.checklist,
          scannedStar: true,
        },
        log: pushLog(prev, 'SCI', msg),
      };
    }

    case 'RING_HARVEST': {
      const ringBodyId = String(p.ringBodyId || '');
      const intensity = p.intensity === 'DEEP' ? 'DEEP' : 'SAFE';
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const ringBody = sys.bodies.find((b) => b.id === ringBodyId);
      if (!ringBody) return prev;

      const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
      const mult = synBonus.droneYieldMult * (intensity === 'DEEP' ? 1.7 : 1.0);
      const comp = ringBody.ringComposition || 'ICE';

      let iceGain = 0;
      let oreGain = 0;
      let rareGain = 0;
      let isoGain = 0;

      if (comp === 'ICE') {
        iceGain = Number(((26 + Math.random() * 12) * mult).toFixed(1));
        oreGain = Number(((2 + Math.random() * 2) * mult).toFixed(1));
      } else if (comp === 'METALLIC') {
        oreGain = Number(((13 + Math.random() * 6) * mult).toFixed(1));
        rareGain = Number(((9 + Math.random() * 5) * mult).toFixed(1));
        isoGain = Number(((1.8 + Math.random() * 1.4) * mult).toFixed(2));
      } else {
        oreGain = Number(((22 + Math.random() * 10) * mult).toFixed(1));
        rareGain = Number(((6 + Math.random() * 4) * mult).toFixed(1));
        isoGain = Number(((0.6 + Math.random() * 0.6) * mult).toFixed(2));
      }

      let hullLoss = 0;
      if (intensity === 'DEEP') {
        const shieldMit = 1 + (prev.modules.ismShield - 1) * 0.35 + synBonus.shieldMaintPct * 0.012;
        hullLoss = Number(Math.max(0.5, (2.2 + Math.random() * 2.8) / shieldMit).toFixed(1));
      }

      const parts: string[] = [];
      if (iceGain > 0) parts.push(`+${iceGain} т льда`);
      if (oreGain > 0) parts.push(`+${oreGain} т руды`);
      if (rareGain > 0) parts.push(`+${rareGain} т редких`);
      if (isoGain > 0) parts.push(`+${isoGain} т изотопов`);

      const msg =
        intensity === 'DEEP'
          ? `Глубокий заход в ${ringBody.name}: манипуляторы собрали ${parts.join(', ')}. Микроудары обломков: корпус -${hullLoss}%.`
          : `Сбор на кромке ${ringBody.name} в невесомости завершён: ${parts.join(', ')}.`;

      return {
        ...prev,
        hullPct: Math.max(15, Number((prev.hullPct - hullLoss).toFixed(1))),
        resources: {
          ...prev.resources,
          ice: prev.resources.ice + iceGain,
          ore: prev.resources.ore + oreGain,
          rare: prev.resources.rare + rareGain,
          iso: prev.resources.iso + isoGain,
        },
        checklist: {
          ...prev.checklist,
          gatheredResource: true,
        },
        log: pushLog(prev, hullLoss > 0 ? 'ALERT' : 'OPS', msg),
      };
    }

    case 'ELECTROLYZE_ICE': {
      const gainedLox = Number(p.gainedLox) || 0;
      const usedIce = Number(p.usedIce) || 0;
      return {
        ...prev,
        resources: {
          ...prev.resources,
          lh2Lox: Math.min(caps.lh2Cap, prev.resources.lh2Lox + gainedLox),
        },
        log: pushLog(
          prev,
          'ENG',
          `Электролиз ${usedIce.toFixed(1)} т льда завершён → +${gainedLox.toFixed(1)} т LH2/LOX.`
        ),
      };
    }

    case 'SMELT_ORE': {
      const alloysGain = Number(p.alloysGain) || 0;
      const loxGain = Number(p.loxGain) || 0;
      const usedOre = Number(p.usedOre) || 0;
      return {
        ...prev,
        resources: {
          ...prev.resources,
          alloys: prev.resources.alloys + alloysGain,
          lh2Lox: Math.min(caps.lh2Cap, prev.resources.lh2Lox + loxGain),
        },
        log: pushLog(
          prev,
          'ENG',
          `Выплавка ${usedOre.toFixed(0)} т реголита завершена → +${alloysGain.toFixed(1)} сплавов, +${loxGain.toFixed(1)} т LOX.`
        ),
      };
    }

    case 'REFINE_RARE': {
      const elecGain = Number(p.elecGain) || 0;
      const usedRare = Number(p.usedRare) || 0;
      return {
        ...prev,
        resources: {
          ...prev.resources,
          electronics: prev.resources.electronics + elecGain,
        },
        log: pushLog(
          prev,
          'ENG',
          `Рафинирование ${usedRare.toFixed(0)} т редких металлов завершено → +${elecGain.toFixed(1)} электроники.`
        ),
      };
    }

    case 'REPAIR_HULL': {
      return {
        ...prev,
        hullPct: Math.min(100, prev.hullPct + 25),
        log: pushLog(prev, 'ENG', 'Ремонт обшивки корпуса завершён (+25%).'),
      };
    }

    case 'REPAIR_SHIELD': {
      return {
        ...prev,
        shieldPct: Math.min(100, prev.shieldPct + 35),
        log: pushLog(prev, 'ENG', 'Восстановление абляционного слоя щита ISM завершено (+35%).'),
      };
    }

    case 'REPAIR_SYNTHETICS': {
      const count = Number(p.count) || 1;
      return {
        ...prev,
        syntheticsWorking: Math.min(prev.syntheticsTotal, prev.syntheticsWorking + count),
        log: pushLog(prev, 'ENG', `Ремонт синтетиков завершён: +${count} ед. возвращены в строй.`),
      };
    }

    case 'BUILD_DRONE': {
      const kind = p.kind as 'SKIMMER' | 'DRILL';
      if (kind === 'SKIMMER') {
        return {
          ...prev,
          skimmerDrones: prev.skimmerDrones + 1,
          log: pushLog(prev, 'ENG', 'Сборка в ангаре завершена: +1 дрон-скиммер.'),
        };
      }
      return {
        ...prev,
        drillDrones: prev.drillDrones + 1,
        log: pushLog(prev, 'ENG', 'Сборка в ангаре завершена: +1 буровой дрон.'),
      };
    }

    case 'BUILD_PROBE': {
      const count = Number(p.count) || 1;
      const limits = getDroneLimits(prev.modules.droneFactory);
      return {
        ...prev,
        surfaceProbes: Math.min(limits.maxProbes, prev.surfaceProbes + count),
        log: pushLog(prev, 'ENG', `Сборка картографических зондов DSS завершена: +${count} шт.`),
      };
    }

    case 'UPGRADE_MODULE': {
      const key = p.key as ModuleKey;
      const targetTier = Number(p.targetTier) || prev.modules[key] + 1;
      const def = MODULE_DEFINITIONS.find((m) => m.key === key);
      return {
        ...prev,
        modules: {
          ...prev.modules,
          [key]: Math.min(5, Math.max(prev.modules[key], targetTier)),
        },
        log: pushLog(
          prev,
          'ENG',
          `Модернизация завершена: «${def?.name ?? key}» повышен до Tier ${targetTier}.`
        ),
      };
    }

    case 'CREW_STASIS_TOGGLE': {
      const groupId = p.groupId as CrewSpecialty;
      const targetInStasis = Boolean(p.targetInStasis);
      const nextCrew = prev.crew.map((g) =>
        g.id === groupId ? { ...g, inStasis: targetInStasis } : g
      );
      const target = nextCrew.find((g) => g.id === groupId);
      return {
        ...prev,
        crew: nextCrew,
        log: pushLog(
          prev,
          'CREW',
          `Цикл криокапсул завершён: «${target?.title ?? groupId}» ${targetInStasis ? 'погружены в стазис' : 'выведены из стазиса'}.`
        ),
      };
    }

    case 'CREW_ALL_STASIS': {
      const inStasis = Boolean(p.inStasis);
      return {
        ...prev,
        crew: prev.crew.map((g) => ({ ...g, inStasis })),
        log: pushLog(
          prev,
          'CREW',
          inStasis
            ? 'Цикл стазиса завершён: все 20 специалистов погружены в криосон.'
            : 'Цикл пробуждения завершён: весь экипаж (20 чел.) активен.'
        ),
      };
    }

    case 'MEDICAL_CHECKUP': {
      return {
        ...prev,
        crew: prev.crew.map((g) => ({
          ...g,
          stasisFatiguePct: Math.max(0, g.stasisFatiguePct - 40),
          healthPct: Math.min(100, g.healthPct + 18),
        })),
        log: pushLog(
          prev,
          'CREW',
          'Цикл медосмотра и криореабилитации завершён: усталость капсул -40%, здоровье +18%.'
        ),
      };
    }

    case 'SURVEY_LANDMARK': {
      const starId = String(p.starId);
      const target = stars.find((s) => s.id === starId);
      const lm = target?.landmark;
      if (!target || !lm || prev.documentedLandmarks[starId]) return prev;
      const crewBonus = getCrewBonuses(prev.crew);
      const stationBonus = getStationSystemBonuses(prev);
      const dataGain = Math.round(lm.scienceReward * stationBonus.landmarkDataMult * crewBonus.scienceDataMult);
      const arrivalYear = Number((prev.earthYear + target.distFromSol).toFixed(2));
      const packet = {
        id: `pkt-lm-${Date.now()}`,
        kind: 'LANDMARK' as const,
        starId: target.id,
        starName: target.name,
        bodyId: `${target.id}-star`,
        bodyName: lm.subtitle,
        esi: 0,
        sentEarthYear: Number(prev.earthYear.toFixed(2)),
        distanceLy: target.distFromSol,
        arrivalEarthYear: arrivalYear,
        biosignature: lm.scienceObjective,
      };
      return {
        ...prev,
        documentedLandmarks: {
          ...prev.documentedLandmarks,
          [starId]: {
            earthYear: Number(prev.earthYear.toFixed(2)),
            shipTau: Number(prev.shipTau.toFixed(2)),
            dataEarned: dataGain,
          },
        },
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData + dataGain,
          iso: prev.resources.iso + lm.isoReward,
        },
        radioPackets: [packet, ...prev.radioPackets],
        stats: {
          ...prev.stats,
          landmarksDocumented: prev.stats.landmarksDocumented + 1,
        },
        log: pushLog(
          prev,
          'SCI',
          `ДОСТОПРИМЕЧАТЕЛЬНОСТЬ ЗАДОКУМЕНТИРОВАНА: ${target.name} (${lm.subtitle}). +${dataGain} Data, +${lm.isoReward} т Iso. Отчёт направлен к Земле (приём в ${arrivalYear.toFixed(1)} г.).`
        ),
      };
    }

    case 'BUILD_STATION_SYSTEM': {
      const key = p.key as StationSystemKey;
      const targetLevel = Number(p.targetLevel) || (prev.stationSystems[key] ?? 0) + 1;
      const def = STATION_SYSTEM_DEFINITIONS.find((s) => s.key === key);
      return {
        ...prev,
        stationSystems: {
          ...prev.stationSystems,
          [key]: Math.min(3, Math.max(prev.stationSystems[key] ?? 0, targetLevel)),
        },
        log: pushLog(
          prev,
          'ENG',
          `Верфь Земли завершила монтаж: «${def?.name ?? key}» (Уровень ${targetLevel}/3).`
        ),
      };
    }

    case 'STATION_REFUEL': {
      const nextLh2 = Math.min(caps.lh2Cap, prev.resources.lh2Lox + 450);
      const nextIon = Math.min(caps.ionCap, prev.resources.ionFuel + 550);
      return {
        ...prev,
        resources: {
          ...prev.resources,
          lh2Lox: nextLh2,
          ionFuel: nextIon,
        },
        log: pushLog(
          prev,
          'OPS',
          `Дозаправка на орбитальной верфи Земли завершена (LH2/LOX: ${nextLh2.toFixed(0)}т, ION: ${nextIon.toFixed(0)}т).`
        ),
      };
    }

    case 'STATION_OVERHAUL': {
      return {
        ...prev,
        hullPct: 100,
        shieldPct: 100,
        syntheticsWorking: prev.syntheticsTotal,
        log: pushLog(
          prev,
          'ENG',
          `Капитальный ремонт в Доке-1 Земли завершён: корпус 100%, щит ISM 100%, все ${prev.syntheticsTotal} синтетиков в строю.`
        ),
      };
    }

    case 'STATION_SUPPLY': {
      const limits = getDroneLimits(prev.modules.droneFactory);
      return {
        ...prev,
        surfaceProbes: Math.min(limits.maxProbes, prev.surfaceProbes + 6),
        resources: {
          ...prev.resources,
          alloys: prev.resources.alloys + 140,
          electronics: prev.resources.electronics + 75,
          iso: prev.resources.iso + 25,
        },
        log: pushLog(
          prev,
          'OPS',
          'Поставка по гранту Академии Наук Земли принята: +140 спл., +75 эл., +25 т Iso, +6 пробников.'
        ),
      };
    }

    default:
      return prev;
  }
}

export default function App() {
  const [state, setState] = useState<GameState>(() => loadGameState());
  const [notice, setNotice] = useState<string | null>(null);
  const [audioPrefs, setAudioPrefs] = useState<AudioPrefs>(() => shipAudio.getPrefs());
  const [showResetModal, setShowResetModal] = useState<boolean>(false);
  const [expeditionRunId, setExpeditionRunId] = useState<number>(0);

  const stars = useMemo(() => getSectorStars(), []);
  const currentStar = useMemo(
    () => stars.find((s) => s.id === state.currentStarId) || stars[0],
    [stars, state.currentStarId]
  );

  // Unlock Web Audio API on first user pointer or keyboard interaction
  useEffect(() => {
    const unlock = () => shipAudio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const handleToggleMute = useCallback(() => {
    setAudioPrefs((prev) => shipAudio.setMuted(!prev.muted));
  }, []);

  const handleToggleAmbient = useCallback(() => {
    setAudioPrefs((prev) => shipAudio.setAmbient(!prev.ambient));
  }, []);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    saveGameState(state);
  }, [state]);

  // Keyboard shortcuts 1..7 for instant terminal tab switching (+ Escape to close reset modal)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showResetModal) {
        if (e.key === 'Escape') {
          setShowResetModal(false);
        }
        return;
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const tab = NAV_TABS.find((t) => t.keyNum === e.key);
      if (tab) {
        shipAudio.play('tab');
        setState((prev) => ({ ...prev, activeScreen: tab.id }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showResetModal]);

  // System orbital clock: drives 3D patched-conics physics, autopilot burns, LIVE drone extraction & TIMED SHIP TASKS
  useEffect(() => {
    if (state.interstellarFlight || state.activeIncident || showResetModal || state.systemTimeSpeed <= 0) return;

    const intervalMs = 40;
    const id = window.setInterval(() => {
      setState((prev) => {
        if (prev.interstellarFlight || prev.activeIncident || prev.systemTimeSpeed <= 0) return prev;
        const deltaDays = (intervalMs / 1000) * prev.systemTimeSpeed;
        const deltaYears = deltaDays / 365.25;

        const dailyLox = getDailyLoxConsumption(prev.crew, prev.modules.stasisSystem);
        const loxUsed = dailyLox * deltaDays;
        let nextLh2Lox = Math.max(0, prev.resources.lh2Lox - loxUsed);

        let nextSiteStates = prev.siteStates;
        let nextResources = { ...prev.resources, lh2Lox: nextLh2Lox };
        let nextSkimmers = prev.skimmerDrones;
        let nextDrills = prev.drillDrones;
        let nextIncident: ActiveIncident | null = prev.activeIncident;
        let gatheredAny = false;
        let nextLog = prev.log;

        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const gravMap = buildSystemGravityMap(star, sys);

        const inTransit =
          Boolean(prev.intraTransfer) ||
          Boolean(
            prev.orbital &&
              (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)
          );

        // Live extraction tick while parked on/around a body
        if (!inTransit) {
          const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
          if (body) {
            const caps = getTankCapacities(prev.modules.tanks);
            const ex = applyBodyExtractionTick(
              { ...prev, resources: nextResources },
              body,
              deltaDays,
              true
            );
            nextSiteStates = ex.nextSiteStates;

            if (ex.triggerSkimmerIncident && !nextIncident) {
              nextIncident = createSkimmerIncident(body.name, prev);
              shipAudio.play('alert');
              nextLog = pushLog(
                { ...prev, log: nextLog },
                'ALERT',
                `Сдвиг ветра при скимминге атмосферы ${body.name}.`
              );
            }
            if (ex.lostSkimmers > 0) {
              nextSkimmers = Math.max(0, nextSkimmers - ex.lostSkimmers);
              shipAudio.play('alert');
              nextLog = pushLog(
                { ...prev, log: nextLog },
                'ALERT',
                `Потерян дрон-скиммер в атмосфере ${body.name} (-${ex.lostSkimmers}).`
              );
            }
            if (ex.lostDrills > 0) {
              nextDrills = Math.max(0, nextDrills - ex.lostDrills);
              shipAudio.play('alert');
              nextLog = pushLog(
                { ...prev, log: nextLog },
                'ALERT',
                `Потерян буровой дрон при работе на ${body.name} (-${ex.lostDrills}).`
              );
            }

            if (ex.dIce + ex.dOre + ex.dRare + ex.dIso + ex.dIon > 0.0001) {
              gatheredAny = true;
              nextLh2Lox = Math.max(0, nextLh2Lox - ex.shuttleLoxSpent);
              nextResources = {
                ...nextResources,
                lh2Lox: nextLh2Lox,
                ionFuel: Math.min(caps.ionCap, nextResources.ionFuel + ex.dIon),
                ice: nextResources.ice + ex.dIce,
                ore: nextResources.ore + ex.dOre,
                rare: nextResources.rare + ex.dRare,
                iso: nextResources.iso + ex.dIso,
              };
            }
          }
        }

        const nextIntra = prev.intraTransfer;
        let nextBodyId = prev.currentBodyId;
        let nextOrbitRegime = prev.orbitRegime;
        const nextLandedSiteId = prev.landedSiteId;
        let nextOrbital = prev.orbital;
        let nextSystemTimeSpeed = prev.systemTimeSpeed;

        // Advance 3D patched-conics orbital physics when off surface
        if (prev.orbitRegime !== 'SURFACE') {
          const driveSpecs = getDriveSpecs(prev);
          const mass = getShipMassBreakdown({ ...prev, resources: nextResources });
          const orbRes = stepOrbitalSimulation(
            { ...prev, resources: nextResources },
            deltaDays,
            star,
            sys,
            gravMap,
            driveSpecs,
            mass
          );
          nextOrbital = orbRes.orbital;
          nextLh2Lox = Math.max(0, nextResources.lh2Lox - orbRes.lh2SpentT);
          nextResources = {
            ...nextResources,
            lh2Lox: nextLh2Lox,
            ionFuel: Math.max(0, nextResources.ionFuel - orbRes.ionSpentT),
          };
          if (orbRes.newBodyId) {
            nextBodyId = orbRes.newBodyId;
            nextOrbitRegime = orbRes.newOrbitRegime ?? nextOrbitRegime;
          }
          if (orbRes.recommendedTimeSpeed !== null && nextOrbital.autopilot?.autoWarp) {
            nextSystemTimeSpeed = orbRes.recommendedTimeSpeed;
          }
          if (orbRes.arrivedAtBodyName) {
            shipAudio.play('arrive');
          }
          if (orbRes.burnedOutFuel) {
            shipAudio.play('alert');
          }
          for (const lm of orbRes.logMessages) {
            nextLog = pushLog({ ...prev, log: nextLog }, lm.category, lm.message);
          }
        }

        // Age awake crew slowly; if LOX runs dry, emergency stasis
        let emergencyStasis = false;
        const nextCrew = prev.crew.map((g) => {
          if (g.inStasis) return g;
          if (nextLh2Lox <= 0.05) {
            emergencyStasis = true;
            return { ...g, inStasis: true, stasisFatiguePct: Math.min(100, g.stasisFatiguePct + 8) };
          }
          return {
            ...g,
            bioAgeYears: g.bioAgeYears + deltaYears,
            stasisFatiguePct: Math.max(0, g.stasisFatiguePct - deltaDays * 0.08),
          };
        });

        if (emergencyStasis) {
          shipAudio.play('alert');
          nextLog = pushLog(
            { ...prev, log: nextLog },
            'ALERT',
            'Критический остаток LOX: бортовой ИИ экстренно перевёл бодрствующий экипаж в криостазис.'
          );
        }

        // Assemble stepped state before advancing active timed tasks
        let stepped: GameState = {
          ...prev,
          systemDay: prev.systemDay + deltaDays,
          systemTimeSpeed: nextSystemTimeSpeed,
          earthYear: prev.earthYear + deltaYears,
          shipTau: prev.shipTau + deltaYears,
          resources: nextResources,
          siteStates: nextSiteStates,
          skimmerDrones: nextSkimmers,
          drillDrones: nextDrills,
          activeIncident: nextIncident,
          crew: nextCrew,
          intraTransfer: nextIntra,
          orbital: nextOrbital,
          currentBodyId: nextBodyId,
          orbitRegime: nextOrbitRegime,
          landedSiteId: nextLandedSiteId,
          checklist: gatheredAny ? { ...prev.checklist, gatheredResource: true } : prev.checklist,
          log: nextLog,
        };

        // Advance all active ship tasks and resolve completed ones
        if (stepped.activeTasks.length > 0) {
          const stillActive: ShipTask[] = [];
          const completed: ShipTask[] = [];
          for (const task of stepped.activeTasks) {
            const nextProg = task.progressDays + deltaDays;
            if (nextProg >= task.durationDays) {
              completed.push({ ...task, progressDays: task.durationDays });
            } else {
              stillActive.push({ ...task, progressDays: nextProg });
            }
          }
          stepped = { ...stepped, activeTasks: stillActive };
          for (const doneTask of completed) {
            stepped = completeShipTask(stepped, doneTask, stars);
            if (doneTask.kind === 'CHANGE_ORBIT') shipAudio.play('arrive');
            else if (
              doneTask.kind === 'UPGRADE_MODULE' ||
              doneTask.kind === 'BUILD_STATION_SYSTEM' ||
              doneTask.kind === 'SURVEY_LANDMARK'
            ) {
              shipAudio.play('certify');
            } else {
              shipAudio.play('taskComplete');
            }
          }
        }

        return stepped;
      });
    }, intervalMs);

    return () => window.clearInterval(id);
  }, [state.interstellarFlight, state.activeIncident, showResetModal, state.systemTimeSpeed, stars]);

  // --- Screen [1] StarMap Handlers ---
  const handleScanStar = useCallback(
    (starId: string) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'INTERFEROMETER')) return prev;
        const target = stars.find((s) => s.id === starId);
        const origin = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        if (!target) return prev;

        const dist = starDistanceLy(origin, target);
        if (dist > getEffectiveInterferometerRange(prev)) return prev;
        const dur = getOperationDurations(prev).longRangeScanDays(dist);
        const task: ShipTask = {
          id: `task-scan-star-${Date.now()}`,
          slot: 'INTERFEROMETER',
          kind: 'LONG_RANGE_SCAN',
          title: `Интерферометр: ${target.name}`,
          durationDays: dur,
          progressDays: 0,
          payload: { starId },
        };
        startedMsg = `Начато дальнее сканирование ${target.name} (${formatDurationDays(dur)}).`;
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('radar');
        flashNotice(startedMsg);
      }
    },
    [stars, flashNotice]
  );

  const handleStartDeepIrScan = useCallback(
    (angleRad: number, rangeLy: number, halfWidthRad: number) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'INTERFEROMETER')) return prev;
        if (prev.resources.lh2Lox < 3) return prev;
        const origin = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const dur = getOperationDurations(prev).deepIrScanDays;
        const azDeg = Math.round(((angleRad * 180) / Math.PI + 360) % 360);
        const task: ShipTask = {
          id: `task-deep-ir-${Date.now()}`,
          slot: 'INTERFEROMETER',
          kind: 'DEEP_IR_SCAN',
          title: `ИК-обзор сектора ${azDeg}° (${rangeLy} св.л)`,
          durationDays: dur,
          progressDays: 0,
          payload: {
            originX: origin.x,
            originY: origin.y,
            angleRad,
            rangeLy,
            halfWidthRad,
          },
        };
        startedMsg = `Запущен глубокий ИК-обзор / микролинзирование по азимуту ${azDeg}° (${formatDurationDays(dur)}).`;
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            lh2Lox: Math.max(0, prev.resources.lh2Lox - 3),
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('radar');
        flashNotice(startedMsg);
      }
    },
    [stars, flashNotice]
  );

  const handlePutAllInStasis = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      if (prev.interstellarFlight) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'CREW')) return prev;
      const dur = getOperationDurations(prev).stasisAllDays;
      const task: ShipTask = {
        id: `task-stasis-all-${Date.now()}`,
        slot: 'CREW',
        kind: 'CREW_ALL_STASIS',
        title: 'Погружение всех (20 чел.) в криостазис',
        durationDays: dur,
        progressDays: 0,
        payload: { inStasis: true },
      };
      startedMsg = `Запущен цикл погружения экипажа в криостазис (${formatDurationDays(dur)}).`;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('taskStart');
      flashNotice(startedMsg);
    }
  }, [flashNotice]);

  const handleLaunchFlight = useCallback(
    (targetStarId: string, betaLiq: number, betaMax: number) => {
      if (state.orbitRegime === 'SURFACE') {
        flashNotice('Корабль находится на поверхности! Сначала поднимитесь на орбиту в [4] ОПЕРАЦИИ.');
        return;
      }
      if (state.activeTasks.some((t) => t.slot === 'ORBIT')) {
        flashNotice('Дождитесь завершения текущего орбитального манёвра.');
        return;
      }

      if (
        state.orbital &&
        (state.orbital.autopilot?.kind === 'INTERPLANETARY' || state.orbital.parentId !== state.currentBodyId)
      ) {
        flashNotice('Завершите орбитальный перелёт перед межзвёздным стартом.');
        return;
      }

      setState((prev) => {
        if (
          prev.interstellarFlight ||
          prev.intraTransfer ||
          (prev.orbital &&
            (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)) ||
          prev.orbitRegime === 'SURFACE' ||
          prev.activeTasks.some((t) => t.slot === 'ORBIT')
        ) {
          return prev;
        }
        const fromStar = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const toStar = stars.find((s) => s.id === targetStarId);
        if (!toStar || toStar.id === fromStar.id) return prev;

        const dist = starDistanceLy(fromStar, toStar);
        const specs = getDriveSpecs(prev);
        const plan = computeHybridFlightPlan(dist, betaLiq, betaMax, specs);
        const needLiq = plan.fuelLiqT + plan.awakeLoxT;
        if (prev.resources.lh2Lox < needLiq || prev.resources.ionFuel < plan.fuelIonT) {
          return prev;
        }

        // Auto-recall deployed drones and abort body-local scanner tasks (refunding unlanded probe)
        const curSys = generateStarSystem(fromStar);
        const curBody = curSys.bodies.find((b) => b.id === prev.currentBodyId);
        const cleanedSiteStates = curBody
          ? clearBodyDeployedDrones(prev.siteStates, curBody)
          : prev.siteStates;
        const refundedProbes = prev.activeTasks.filter((t) => t.kind === 'LAUNCH_PROBE').length;
        const keptTasks = prev.activeTasks.filter(
          (t) => t.slot !== 'SCANNER' && t.slot !== 'ORBIT' && t.slot !== 'INTERFEROMETER'
        );

        const triggerIncident = dist > 3.0 && Math.random() < 0.34;
        const nextIncidentTau = triggerIncident
          ? plan.tauEnd * (0.28 + Math.random() * 0.44)
          : null;

        const avgFatigue = prev.crew.reduce((a, c) => a + c.stasisFatiguePct, 0) / prev.crew.length;

        const flight: ActiveInterstellarFlight = {
          fromStarId: fromStar.id,
          toStarId: toStar.id,
          targetName: toStar.name,
          targetTempK: toStar.tempK,
          targetRadiusSolar: toStar.radiusSolar,
          plan,
          tau: 0,
          startEarthYear: prev.earthYear,
          startShipTau: prev.shipTau,
          startLh2Lox: prev.resources.lh2Lox,
          startIonFuel: prev.resources.ionFuel,
          startShieldPct: prev.shieldPct,
          startStasisFatigueAvg: avgFatigue,
          speedMult: 1,
          paused: false,
          incidentsTriggered: 0,
          nextIncidentTau,
        };

        shipAudio.play('burn');
        return {
          ...prev,
          activeScreen: 'flight',
          orbitRegime: 'HIGH_ORBIT',
          landedSiteId: null,
          siteStates: cleanedSiteStates,
          surfaceProbes: prev.surfaceProbes + refundedProbes,
          activeTasks: keptTasks,
          interstellarFlight: flight,
          log: pushLog(
            prev,
            'NAV',
            `Старт релятивистского перелёта к ${toStar.name} (${dist.toFixed(2)} св.л). Пик β = ${plan.betaPeak.toFixed(4)}, расчётное τ = ${plan.tauEnd.toFixed(2)} л.`
          ),
        };
      });
    },
    [stars, state.orbitRegime, state.activeTasks, flashNotice]
  );

  // --- Screen [2] RelativisticViewport Handlers ---
  const handleUpdateFlight = useCallback(
    (updater: (flight: ActiveInterstellarFlight) => ActiveInterstellarFlight) => {
      setState((prev) => {
        if (!prev.interstellarFlight) return prev;
        return {
          ...prev,
          interstellarFlight: updater(prev.interstellarFlight),
        };
      });
    },
    []
  );

  const handleTriggerFlightIncident = useCallback((beta: number, tau: number) => {
    setState((prev) => {
      if (prev.activeIncident) return prev;
      shipAudio.play('alert');
      const inc = createInterstellarIncident(prev, beta, tau);
      return {
        ...prev,
        activeIncident: inc,
        log: pushLog(prev, 'ALERT', `Инцидент в пути: ${inc.title}.`),
      };
    });
  }, []);

  const handleEnRouteRogueCheck = useCallback(
    (progressFrac: number, currentTau: number) => {
      let alertMsg: string | null = null;
      setState((prev) => {
        const flight = prev.interstellarFlight;
        if (!flight) return prev;
        const fromStar = stars.find((s) => s.id === flight.fromStarId);
        const toStar = stars.find((s) => s.id === flight.toStarId);
        if (!fromStar || !toStar) return prev;

        const f = Math.max(0, Math.min(1, progressFrac));
        const shipX = fromStar.x + (toStar.x - fromStar.x) * f;
        const shipY = fromStar.y + (toStar.y - fromStar.y) * f;
        const shipZ = fromStar.z + (toStar.z - fromStar.z) * f;

        const dirX = toStar.x - fromStar.x;
        const dirY = toStar.y - fromStar.y;
        const dirZ = toStar.z - fromStar.z;
        const dirLen = Math.hypot(dirX, dirY, dirZ) || 1;

        let nearestRogue: StarNode | null = null;
        let nearestDist = 2.4; // 2.4 ly gravitational / IR detection envelope
        for (const s of stars) {
          if (!s.isRogue) continue;
          if (s.id === flight.toStarId || s.id === flight.fromStarId) continue;
          if (prev.discoveredRogueIds.includes(s.id)) continue;
          const d = Math.hypot(s.x - shipX, s.y - shipY, s.z - shipZ);
          if (d <= nearestDist) {
            nearestDist = d;
            nearestRogue = s;
          }
        }

        if (!nearestRogue) return prev;

        const rx = nearestRogue.x - shipX;
        const ry = nearestRogue.y - shipY;
        const rz = nearestRogue.z - shipZ;
        const forwardDot = (rx * dirX + ry * dirY + rz * dirZ) / (dirLen * Math.max(0.001, nearestDist));
        const canIntercept = forwardDot > -0.15 && f < 0.88 && nearestDist >= 0.15;

        alertMsg = `ГРАВИ-ПЕЛЕНГ В ПУТИ: обнаружен блуждающий объект ${nearestRogue.name} в ${nearestDist.toFixed(2)} св.л!`;
        return {
          ...prev,
          discoveredRogueIds: [...prev.discoveredRogueIds, nearestRogue.id],
          enRouteRogueAlert: {
            rogueId: nearestRogue.id,
            rogueName: nearestRogue.name,
            rogueKind: nearestRogue.rogueKind || 'FFP_GIANT',
            distanceLy: Number(nearestDist.toFixed(2)),
            remainingToRogueLy: Number(nearestDist.toFixed(2)),
            canIntercept,
            detectedAtTau: Number(currentTau.toFixed(2)),
          },
          log: pushLog(
            prev,
            'SCI',
            `Грави-пеленг в межзвёздном перелёте: обнаружен тёмный объект ${nearestRogue.name} (${nearestDist.toFixed(2)} св.л от курса). Нанесён на карту сектора.`
          ),
        };
      });
      if (alertMsg) {
        shipAudio.play('radar');
        flashNotice(alertMsg);
      }
    },
    [stars, flashNotice]
  );

  const handleRedirectToRogue = useCallback(
    (rogueStarId: string) => {
      let msg: string | null = null;
      setState((prev) => {
        const flight = prev.interstellarFlight;
        if (!flight) return prev;
        const fromStar = stars.find((s) => s.id === flight.fromStarId);
        const toStar = stars.find((s) => s.id === flight.toStarId);
        const rogueStar = stars.find((s) => s.id === rogueStarId);
        if (!fromStar || !toStar || !rogueStar) return prev;

        const live = evaluateHybridShipAt(flight.plan, flight.tau);
        const prog = flight.plan.S > 0 ? Math.min(1, live.z / flight.plan.S) : 0;
        const shipX = fromStar.x + (toStar.x - fromStar.x) * prog;
        const shipY = fromStar.y + (toStar.y - fromStar.y) * prog;
        const shipZ = fromStar.z + (toStar.z - fromStar.z) * prog;
        const distToRogue = Math.max(0.25, Math.hypot(rogueStar.x - shipX, rogueStar.y - shipY, rogueStar.z - shipZ));

        const spentLiq = flight.plan.fuelLiqT * live.liqFuelSpentFrac + flight.plan.awakeLoxT * prog;
        const spentIon = flight.plan.fuelIonT * live.ionFuelSpentFrac;
        const remLiq = Math.max(0, flight.startLh2Lox - spentLiq);
        const remIon = Math.max(0, flight.startIonFuel - spentIon);

        const specs = getDriveSpecs({
          ...prev,
          resources: { ...prev.resources, lh2Lox: remLiq, ionFuel: remIon },
        });

        // Pick a safe speed profile that fits remaining fuel for the short intercept leg
        let chosenBetaLiq = Math.min(0.03, specs.maxBetaLiq);
        let chosenBetaMax = Math.min(0.18, specs.maxBetaIon);
        let newPlan = computeHybridFlightPlan(distToRogue, chosenBetaLiq, Math.max(chosenBetaLiq, chosenBetaMax), specs);
        for (let attempt = 0; attempt < 6; attempt++) {
          if (newPlan.fuelLiqT + newPlan.awakeLoxT <= remLiq && newPlan.fuelIonT <= remIon) break;
          chosenBetaLiq *= 0.55;
          chosenBetaMax = Math.max(0.04, chosenBetaMax * 0.68);
          newPlan = computeHybridFlightPlan(distToRogue, chosenBetaLiq, Math.max(chosenBetaLiq, chosenBetaMax), specs);
        }

        const newEarthYear = flight.startEarthYear + live.t;
        const newShipTau = flight.startShipTau + live.tau;

        const redirectedFlight: ActiveInterstellarFlight = {
          ...flight,
          toStarId: rogueStar.id,
          targetName: rogueStar.name,
          targetTempK: rogueStar.tempK,
          targetRadiusSolar: rogueStar.radiusSolar,
          plan: newPlan,
          tau: 0,
          startEarthYear: newEarthYear,
          startShipTau: newShipTau,
          startLh2Lox: remLiq,
          startIonFuel: remIon,
          paused: false,
          nextIncidentTau: null,
        };

        msg = `Курс перестроен на перехват тёмного объекта ${rogueStar.name} (${distToRogue.toFixed(2)} св.л).`;
        return {
          ...prev,
          earthYear: newEarthYear,
          shipTau: newShipTau,
          resources: {
            ...prev.resources,
            lh2Lox: remLiq,
            ionFuel: remIon,
          },
          interstellarFlight: redirectedFlight,
          enRouteRogueAlert: null,
          log: pushLog(
            prev,
            'NAV',
            `Коррекция межзвёздного курса: корабль перенаправлен к блуждающему объекту ${rogueStar.name} (${distToRogue.toFixed(2)} св.л, расчётное Δτ = ${newPlan.tauEnd.toFixed(2)} л).`
          ),
        };
      });
      if (msg) {
        shipAudio.play('burn');
        flashNotice(msg);
      }
    },
    [stars, flashNotice]
  );

  const handleDismissRogueAlert = useCallback(() => {
    setState((prev) => ({ ...prev, enRouteRogueAlert: null }));
  }, []);

  const handleFlightArrive = useCallback(() => {
    setState((prev) => {
      const flight = prev.interstellarFlight;
      if (!flight) return prev;

      const targetStar = stars.find((s) => s.id === flight.toStarId) || stars[0];
      const sys = generateStarSystem(targetStar);
      const arrivalBody = sys.bodies.find((b) => b.kind !== 'STAR') || sys.bodies[0];

      const newEarthYear = flight.startEarthYear + flight.plan.tEnd;
      const newShipTau = flight.startShipTau + flight.plan.tauEnd;

      const newLh2Lox = Math.max(0, flight.startLh2Lox - flight.plan.fuelLiqT - flight.plan.awakeLoxT);
      const newIon = Math.max(0, flight.startIonFuel - flight.plan.fuelIonT);
      const newShield = Math.max(5, prev.shieldPct - flight.plan.ismShieldLoadPct);
      const newHull =
        newShield < 15 ? Math.max(25, prev.hullPct - (15 - newShield) * 0.8) : prev.hullPct;

      const newWorkingSynths = Math.max(10, prev.syntheticsWorking - flight.plan.synthWearCount);
      const newAlloc = normalizeAllocation(prev.syntheticAllocation, newWorkingSynths);

      const newCrew = prev.crew.map((g) => {
        if (!g.inStasis) {
          return {
            ...g,
            bioAgeYears: g.bioAgeYears + flight.plan.tauEnd,
            healthPct: Math.max(40, g.healthPct - flight.plan.tauEnd * 1.4),
          };
        }
        const nextFatigue = Math.min(100, g.stasisFatiguePct + flight.plan.stasisStressPct);
        const healthLoss = nextFatigue > 75 ? (nextFatigue - 75) * 0.35 : 0;
        return {
          ...g,
          stasisFatiguePct: nextFatigue,
          healthPct: Math.max(35, g.healthPct - healthLoss),
        };
      });

      const visited = prev.visitedStarIds.includes(targetStar.id)
        ? prev.visitedStarIds
        : [...prev.visitedStarIds, targetStar.id];

      const discoveredRogues =
        targetStar.isRogue && !prev.discoveredRogueIds.includes(targetStar.id)
          ? [...prev.discoveredRogueIds, targetStar.id]
          : prev.discoveredRogueIds;

      const arrivedState: GameState = {
        ...prev,
        activeScreen: 'system',
        earthYear: newEarthYear,
        shipTau: newShipTau,
        systemDay: 0,
        currentStarId: targetStar.id,
        currentBodyId: arrivalBody.id,
        orbitRegime: 'HIGH_ORBIT',
        landedSiteId: null,
        orbital: createInitialOrbitalState(targetStar, sys, arrivalBody.id, 'HIGH_ORBIT', 0),
        visitedStarIds: visited,
        discoveredRogueIds: discoveredRogues,
        enRouteRogueAlert: null,
        resources: {
          ...prev.resources,
          lh2Lox: newLh2Lox,
          ionFuel: newIon,
          scienceData: prev.resources.scienceData + (targetStar.isRogue ? 22 : 12),
        },
        hullPct: newHull,
        shieldPct: newShield,
        syntheticsWorking: newWorkingSynths,
        syntheticAllocation: newAlloc,
        crew: newCrew,
        interstellarFlight: null,
        checklist: {
          ...prev.checklist,
          completedFirstJump: true,
        },
        stats: {
          ...prev.stats,
          totalDistanceLy: prev.stats.totalDistanceLy + flight.plan.L,
          jumpsCompleted: prev.stats.jumpsCompleted + 1,
        },
      };

      return {
        ...arrivedState,
        log: pushLog(
          arrivedState,
          'NAV',
          targetStar.isRogue
            ? `Прибытие к блуждающему объекту ${targetStar.name} в тёмном космосе (Год Земли ${newEarthYear.toFixed(1)}, Δτ = ${flight.plan.tauEnd.toFixed(2)} л). +22 Data. Рекомендуется ИК-визор.`
            : `Прибытие в систему ${targetStar.name} (Год Земли ${newEarthYear.toFixed(1)}, Δτ = ${flight.plan.tauEnd.toFixed(2)} л). +12 научных данных.`
        ),
      };
    });
    shipAudio.play('arrive');
    flashNotice('Межзвёздный перелёт успешно завершён! Выполнен выход в систему.');
  }, [stars, flashNotice]);

  // --- Screen [3] Patched-Conics Autopilot & Manual Flight Handlers ---
  const handleExecuteOrbitAdjust = useCallback(
    (plan: OrbitAdjustPlan, autoWarp: boolean) => {
      if (state.orbitRegime === 'SURFACE') {
        flashNotice('Корабль стоит на поверхности! Сначала поднимитесь на орбиту в [4] ОПЕРАЦИИ.');
        return;
      }
      if (!plan.valid) {
        flashNotice(plan.reason || 'Недопустимые параметры орбитального манёвра.');
        return;
      }
      let startedMsg: string | null = null;
      setState((prev) => {
        if (
          prev.interstellarFlight ||
          prev.intraTransfer ||
          prev.orbitRegime === 'SURFACE' ||
          prev.activeTasks.some((t) => t.slot === 'ORBIT') ||
          !prev.orbital ||
          prev.orbital.autopilot?.kind === 'INTERPLANETARY' ||
          prev.orbital.parentId !== prev.currentBodyId
        ) {
          return prev;
        }
        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const parentName = sys.bodies.find((b) => b.id === prev.orbital?.parentId)?.name ?? 'тело';
        const nodeTimeSec = Math.max(0, plan.nodeTimeSec);
        const phase = nodeTimeSec > 2 ? 'WAIT_NODE' : 'BURN_1';
        startedMsg = `Автопилот настройки орбиты вокруг ${parentName} запущен (Δv ≈ ${Math.round(plan.totalDvMps)} м/с).`;

        return {
          ...prev,
          systemTimeSpeed:
            prev.systemTimeSpeed === 0
              ? phase === 'WAIT_NODE'
                ? 1 / 24
                : 1 / 86400
              : phase === 'BURN_1'
                ? 1 / 86400
                : prev.systemTimeSpeed,
          orbital: {
            ...prev.orbital,
            controlMode: 'AUTOPILOT',
            engineMode: plan.engineMode,
            throttle: 0,
            autopilot: {
              kind: 'ORBIT_ADJUST',
              phase,
              engineMode: plan.engineMode,
              targetBodyId: prev.orbital.parentId,
              targetBodyName: parentName,
              targetPeKm: plan.targetPeKm,
              targetApKm: plan.targetApKm,
              targetIncDeg: plan.targetIncDeg,
              aggressiveness: 0,
              nextBurnDay: prev.systemDay + nodeTimeSec / DAY_SEC,
              arrivalDay: prev.systemDay,
              plannedDvVec: plan.dv1Vec,
              remainingDvMps: plan.totalDvMps,
              totalDvMps: plan.totalDvMps,
              departureParentId: prev.orbital.parentId,
              autoWarp,
              statusLabel: phase === 'WAIT_NODE' ? 'Ожидание маневрового узла' : 'Импульс 1: формирование орбиты',
            },
          },
          log: pushLog(
            prev,
            'NAV',
            `Запуск автопилота орбиты (${parentName}): Pe ${Math.round(plan.targetPeKm)} км · Ap ${Math.round(plan.targetApKm)} км · Inc ${plan.targetIncDeg.toFixed(0)}° (Δv ≈ ${Math.round(plan.totalDvMps)} м/с).`
          ),
        };
      });
      if (startedMsg) {
        shipAudio.play('taskStart');
        flashNotice(startedMsg);
      }
    },
    [stars, state.orbitRegime, flashNotice]
  );

  const handleExecuteInterplanetary = useCallback(
    (plan: InterplanetaryPlan, autoWarp: boolean) => {
      if (state.orbitRegime === 'SURFACE') {
        flashNotice('Корабль стоит на поверхности! Сначала поднимитесь на орбиту в [4] ОПЕРАЦИИ.');
        return;
      }
      if (!plan.valid) {
        flashNotice(plan.reason || 'Не удалось рассчитать траекторию перелёта.');
        return;
      }
      let startedMsg: string | null = null;
      setState((prev) => {
        if (
          prev.interstellarFlight ||
          prev.intraTransfer ||
          prev.orbitRegime === 'SURFACE' ||
          prev.activeTasks.some((t) => t.slot === 'ORBIT') ||
          !prev.orbital
        ) {
          return prev;
        }
        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const fromBody = sys.bodies.find((b) => b.id === prev.currentBodyId);
        const cleanedSiteStates = fromBody ? clearBodyDeployedDrones(prev.siteStates, fromBody) : prev.siteStates;
        const refundedProbes = prev.activeTasks.filter((t) => t.kind === 'LAUNCH_PROBE').length;
        const keptTasks = prev.activeTasks.filter((t) => t.slot !== 'SCANNER');

        const waitSec = Math.max(0, plan.waitDays * DAY_SEC);
        const phase = waitSec > 5 ? 'WAIT_WINDOW' : 'EJECTION_BURN';
        startedMsg = `Автопилот межпланетного перелёта к ${plan.targetBodyName} активирован (полёт ${plan.tofDays.toFixed(1)} дн.).`;

        return {
          ...prev,
          orbitRegime: 'HIGH_ORBIT',
          landedSiteId: null,
          siteStates: cleanedSiteStates,
          surfaceProbes: prev.surfaceProbes + refundedProbes,
          activeTasks: keptTasks,
          systemTimeSpeed:
            prev.systemTimeSpeed === 0
              ? phase === 'WAIT_WINDOW'
                ? 1
                : 1 / 86400
              : phase === 'EJECTION_BURN'
                ? 1 / 86400
                : prev.systemTimeSpeed,
          orbital: {
            ...prev.orbital,
            controlMode: 'AUTOPILOT',
            engineMode: plan.engineMode,
            throttle: 0,
            targetBodyId: plan.targetBodyId,
            autopilot: {
              kind: 'INTERPLANETARY',
              phase,
              engineMode: plan.engineMode,
              targetBodyId: plan.targetBodyId,
              targetBodyName: plan.targetBodyName,
              targetPeKm: plan.capturePeKm,
              targetApKm: plan.capturePeKm,
              targetIncDeg: plan.captureIncDeg,
              aggressiveness: plan.aggressiveness,
              nextBurnDay: plan.departDay,
              arrivalDay: plan.arriveDay,
              plannedDvVec: plan.departDvVec,
              remainingDvMps: plan.totalDvMps,
              totalDvMps: plan.totalDvMps,
              departureParentId: prev.orbital.parentId,
              autoWarp,
              statusLabel: phase === 'WAIT_WINDOW' ? 'Ожидание стартового окна' : `Разгонный импульс → ${plan.targetBodyName}`,
            },
          },
          log: pushLog(
            prev,
            'NAV',
            `Дроны возвращены в ангар. Автопилот Ламберта → ${plan.targetBodyName} (${plan.engineMode === 'LIQUID' ? 'ЖРД' : 'ИОН'}, Δv ≈ ${(plan.totalDvMps / 1000).toFixed(2)} км/с, время в пути ${plan.tofDays.toFixed(1)} дн.).`
          ),
        };
      });
      if (startedMsg) {
        shipAudio.play('burn');
        flashNotice(startedMsg);
      }
    },
    [stars, state.orbitRegime, flashNotice]
  );

  const handleCancelAutopilot = useCallback(() => {
    setState((prev) => {
      if (!prev.orbital) return prev;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed > 1 ? 1 / 24 : prev.systemTimeSpeed,
        orbital: {
          ...prev.orbital,
          controlMode: 'MANUAL',
          throttle: 0,
          autopilot: null,
        },
        log: pushLog(prev, 'NAV', 'Автопилот отключён: управление передано на ручной контур.'),
      };
    });
    flashNotice('Автопилот отключён. Включено ручное управление.');
  }, [flashNotice]);

  const handleToggleAutoWarp = useCallback((autoWarp: boolean) => {
    setState((prev) => {
      if (!prev.orbital?.autopilot) return prev;
      return {
        ...prev,
        orbital: {
          ...prev.orbital,
          autopilot: {
            ...prev.orbital.autopilot,
            autoWarp,
          },
        },
      };
    });
  }, []);

  const handleSetControlMode = useCallback((mode: OrbitalControlMode) => {
    setState((prev) => {
      if (!prev.orbital) return prev;
      return {
        ...prev,
        orbital: {
          ...prev.orbital,
          controlMode: mode,
          throttle: mode === 'MANUAL' ? 0 : prev.orbital.throttle,
          autopilot: mode === 'MANUAL' ? null : prev.orbital.autopilot,
        },
      };
    });
  }, []);

  const handleSetSasMode = useCallback(
    (sas: SasMode) => {
      setState((prev) => {
        if (!prev.orbital) return prev;
        let nextAttitude = prev.orbital.attitude;
        if (sas !== 'FREE') {
          const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
          const sys = generateStarSystem(star);
          const gravMap = buildSystemGravityMap(star, sys);
          const tgtHelio = prev.orbital.targetBodyId
            ? getBodyHelioStateSI(prev.orbital.targetBodyId, prev.systemDay, star, gravMap).r
            : null;
          const shipHelio = getShipHelioStateSI(prev.orbital, prev.systemDay, star, gravMap).r;
          const dir = computeSasDirection(sas, prev.orbital, tgtHelio, shipHelio);
          if (dir) nextAttitude = dir;
        }
        return {
          ...prev,
          orbital: {
            ...prev.orbital,
            controlMode: 'MANUAL',
            autopilot: null,
            sasMode: sas,
            attitude: nextAttitude,
          },
        };
      });
    },
    [stars]
  );

  const handleSetEngineMode = useCallback((engine: EngineMode) => {
    setState((prev) => {
      if (!prev.orbital) return prev;
      return {
        ...prev,
        orbital: {
          ...prev.orbital,
          engineMode: engine,
        },
      };
    });
  }, []);

  const handleSetThrottle = useCallback((throttle: number) => {
    const clamped = Math.max(0, Math.min(1, throttle));
    setState((prev) => {
      if (!prev.orbital || prev.orbitRegime === 'SURFACE') return prev;
      const autoStart =
        clamped > 0.001 && prev.systemTimeSpeed === 0 ? 1 / 86400 : prev.systemTimeSpeed;
      return {
        ...prev,
        systemTimeSpeed: autoStart,
        orbital: {
          ...prev.orbital,
          controlMode: 'MANUAL',
          autopilot: null,
          throttle: clamped,
        },
      };
    });
  }, []);

  const handleManualAttitude = useCallback((dPitchRad: number, dYawRad: number) => {
    setState((prev) => {
      if (!prev.orbital || prev.orbitRegime === 'SURFACE') return prev;
      const fwd = vNormalize(prev.orbital.attitude);
      const right = vNormalize(vCross(fwd, { x: 0, y: 1, z: 0 }), { x: -1, y: 0, z: 0 });
      const upLocal = vNormalize(vCross(right, fwd), { x: 0, y: 1, z: 0 });
      let nextFwd = fwd;
      if (Math.abs(dPitchRad) > 1e-6) {
        nextFwd = vRotateAroundAxis(nextFwd, right, dPitchRad);
      }
      if (Math.abs(dYawRad) > 1e-6) {
        nextFwd = vRotateAroundAxis(nextFwd, upLocal, -dYawRad);
      }
      nextFwd = vNormalize(nextFwd);
      return {
        ...prev,
        orbital: {
          ...prev.orbital,
          controlMode: 'MANUAL',
          autopilot: null,
          sasMode: 'FREE',
          attitude: nextFwd,
        },
      };
    });
  }, []);

  // --- Screen [4] Planetary Globe, Probes, Landing & Live Mining Handlers ---
  const handleChangeOrbitRegime = useCallback(
    (nextRegime: OrbitRegime, siteId?: string) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        const inOrbTransit = Boolean(
          prev.orbital &&
            (prev.orbital.autopilot || prev.orbital.parentId !== prev.currentBodyId)
        );
        if (prev.interstellarFlight || prev.intraTransfer || inOrbTransit) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'ORBIT')) return prev;

        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
        if (!body) return prev;

        const mass = getShipMassBreakdown(prev);
        const elig = evaluateOrbitAndLanding(body, mass.massFactor);
        const durs = getOperationDurations(prev);
        let loxCost = 0;
        let durDays = durs.orbitLowHighDays;
        let title = '';
        let siteName = '';

        if (nextRegime === 'SURFACE') {
          if (!elig.canLand || !siteId) return prev;
          const st = prev.siteStates[siteId];
          if (!st?.probed) return prev;
          loxCost = elig.landingBurnLox;
          if (prev.resources.lh2Lox < loxCost) return prev;
          const site = getBodySurfaceSites(body).find((s) => s.id === siteId);
          siteName = site?.name ?? siteId;
          durDays = durs.landingDays;
          title = `Посадка: ${siteName}`;
        } else if (nextRegime === 'LOW_ORBIT') {
          if (prev.orbitRegime === 'HIGH_ORBIT') {
            loxCost = elig.lowOrbitBurnLox;
            durDays = durs.orbitLowHighDays;
            title = `Спуск на низкую орбиту ${body.name}`;
          } else if (prev.orbitRegime === 'SURFACE') {
            loxCost = elig.liftoffBurnLox;
            durDays = durs.liftoffDays;
            title = `Взлёт на низкую орбиту ${body.name}`;
          }
          if (prev.resources.lh2Lox < loxCost) return prev;
        } else {
          if (prev.orbitRegime === 'SURFACE') {
            loxCost = elig.liftoffBurnLox;
            if (prev.resources.lh2Lox < loxCost) return prev;
            durDays = durs.liftoffDays;
            title = `Взлёт на высокую орбиту ${body.name}`;
          } else {
            durDays = durs.orbitLowHighDays;
            title = `Подъём на высокую орбиту ${body.name}`;
          }
        }

        const task: ShipTask = {
          id: `task-orbit-${Date.now()}`,
          slot: 'ORBIT',
          kind: 'CHANGE_ORBIT',
          title,
          durationDays: durDays,
          progressDays: 0,
          payload: {
            nextRegime,
            siteId: siteId ?? '',
            bodyName: body.name,
            siteName,
          },
        };
        startedMsg = `${title} (${formatDurationDays(durDays)}).`;

        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            lh2Lox: Math.max(0, prev.resources.lh2Lox - loxCost),
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('burn');
        flashNotice(startedMsg);
      }
    },
    [stars, flashNotice]
  );

  const handleOrbitalRadarSweep = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      const inOrbTransit = Boolean(
        prev.orbital &&
          (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)
      );
      if (prev.interstellarFlight || prev.intraTransfer || inOrbTransit) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'SCANNER')) return prev;
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
      if (!body) return prev;

      const dur = getOperationDurations(prev).radarSweepDays;
      const task: ShipTask = {
        id: `task-radar-${Date.now()}`,
        slot: 'SCANNER',
        kind: 'RADAR_SWEEP',
        title: `Пассивный радар: ${body.name}`,
        durationDays: dur,
        progressDays: 0,
        payload: { bodyId: body.id },
      };
      startedMsg = `Запущен бесплатный пассивный радарный скан ${body.name} (${formatDurationDays(dur)}).`;

      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('radar');
      flashNotice(startedMsg);
    }
  }, [stars, flashNotice]);

  const handleFireDssProbe = useCallback(
    (latDeg: number, lonDeg: number, gravBend: boolean) => {
      let noticeMsg: string | null = null;
      let hitEfficiency = false;
      setState((prev) => {
        const inOrbTransit = Boolean(
          prev.orbital &&
            (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)
        );
        if (prev.interstellarFlight || prev.intraTransfer || inOrbTransit || prev.surfaceProbes <= 0) {
          return prev;
        }
        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
        if (!body || body.kind === 'STAR') return prev;

        const sites = getBodySurfaceSites(body);
        const gravMap = buildSystemGravityMap(star, sys);
        const curDss = prev.bodyDss[body.id] || defaultBodyDss();
        const profile = getOrbitalDssProfile(body, prev.orbitRegime, prev.orbital, gravMap, prev.crew, curDss);

        const nextDss: BodyDssState = {
          ...curDss,
          probesUsed: curDss.probesUsed + 1,
          impacts: [
            ...curDss.impacts,
            {
              latDeg: Number(latDeg.toFixed(1)),
              lonDeg: Number(lonDeg.toFixed(1)),
              radiusDeg: profile.probeRadiusDeg,
              gravBend,
            },
          ],
        };

        const summary = computeBodyDssCoverage(body, sites, nextDss);
        nextDss.coveragePct = summary.coveragePct;

        const nextSiteStates = { ...prev.siteStates };
        let newlyRevealed = 0;
        for (const s of sites) {
          const cur = nextSiteStates[s.id] || defaultSiteState();
          const cov = Math.max(cur.scanProgressPct, summary.provinceCoverage[s.id] ?? 0);
          const nowProbed = cur.probed || cov >= 25;
          if (!cur.probed && nowProbed) newlyRevealed += 1;
          nextSiteStates[s.id] = {
            ...cur,
            scanProgressPct: cov,
            probed: nowProbed,
            radarRevealed: cur.radarRevealed || cov >= 12,
          };
        }

        const exp: BodyExplorationState = prev.bodyExploration[body.id] || {
          orbitalScanPct: 0,
          deepScanPct: 0,
          certified: false,
          transmittedToEarth: false,
          iceMined: 0,
          oreMined: 0,
          rareMined: 0,
          isoMined: 0,
        };
        const nextOrbPct = Math.max(exp.orbitalScanPct, Math.min(100, Math.round(summary.coveragePct / 0.9)));
        const newlyScanned = exp.orbitalScanPct < 100 && nextOrbPct >= 100;

        const crewBonus = getCrewBonuses(prev.crew);
        const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
        let dataGain = newlyRevealed * Math.round(4 * crewBonus.scienceDataMult);
        let nextLog = prev.log;

        if (summary.coveragePct >= 90 && !curDss.efficiencyBonusAwarded && curDss.coveragePct < 90) {
          const metTarget = nextDss.probesUsed <= profile.efficiencyTarget;
          const baseComp = 22 * crewBonus.scienceDataMult * synBonus.sciencePassiveMult;
          if (metTarget) {
            nextDss.efficiencyBonusAwarded = true;
            hitEfficiency = true;
            const bonusAmt = Math.round(baseComp * 1.25);
            dataGain += bonusAmt;
            noticeMsg = `Картография ${body.name} завершена в пределах нормы (${nextDss.probesUsed}/${profile.efficiencyTarget} зондов)! +25% Data (+${dataGain}).`;
            nextLog = pushLog(
              prev,
              'SCI',
              `DSS ${body.name}: покрытие ${summary.coveragePct}% за ${nextDss.probesUsed}/${profile.efficiencyTarget} зондов (Норма эффективности!). Точность карты повышена, +${dataGain} Data.`
            );
          } else {
            dataGain += Math.round(baseComp);
            noticeMsg = `Картография ${body.name} достигла ${summary.coveragePct}% (+${dataGain} Data).`;
            nextLog = pushLog(
              prev,
              'SCI',
              `DSS ${body.name}: покрытие достигло ${summary.coveragePct}% (+${dataGain} Data).`
            );
          }
        } else if (newlyRevealed > 0) {
          noticeMsg = `Зонд DSS раскрыл регионов: ${newlyRevealed} · покрытие ${summary.coveragePct}%.`;
          nextLog = pushLog(
            prev,
            'OPS',
            `Зонд DSS (${body.name}${gravBend ? ', грави-изгиб' : ''}): покрытие ${summary.coveragePct}%, открыто регионов: +${newlyRevealed}.`
          );
        }

        return {
          ...prev,
          surfaceProbes: prev.surfaceProbes - 1,
          bodyDss: {
            ...prev.bodyDss,
            [body.id]: nextDss,
          },
          siteStates: nextSiteStates,
          bodyExploration: {
            ...prev.bodyExploration,
            [body.id]: {
              ...exp,
              orbitalScanPct: nextOrbPct,
              discoveredEarthYear: exp.discoveredEarthYear ?? prev.earthYear,
              discoveredTau: exp.discoveredTau ?? prev.shipTau,
            },
          },
          stats: {
            ...prev.stats,
            worldsScanned: prev.stats.worldsScanned + (newlyScanned ? 1 : 0),
          },
          resources: {
            ...prev.resources,
            scienceData: prev.resources.scienceData + dataGain,
          },
          log: nextLog,
        };
      });
      shipAudio.play(hitEfficiency ? 'certify' : 'probe');
      if (noticeMsg) flashNotice(noticeMsg);
    },
    [stars, flashNotice]
  );

  const handleScoutDeployPad = useCallback(
    (siteId: string, kind: 'DRILL' | 'SKIMMER', requestedCount: number) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        const inOrbTransit = Boolean(
          prev.orbital &&
            (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)
        );
        if (prev.interstellarFlight || prev.intraTransfer || inOrbTransit) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'DRONES')) return prev;

        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
        if (!body) return prev;

        const sites = getBodySurfaceSites(body);
        const site = sites.find((s) => s.id === siteId);
        const cur = prev.siteStates[siteId];
        if (!site || !cur?.probed) return prev;

        const { durationDays, lh2Cost } = getDroneDeploySpecs(
          body,
          prev.orbitRegime,
          prev.syntheticAllocation.DRONES
        );
        if (prev.resources.lh2Lox < lh2Cost) return prev;

        // Recall drones already working on THIS site first so they can be relocated cleanly
        const deployedElsewhere = sites.reduce(
          (acc, s) =>
            acc +
            (s.id === siteId
              ? 0
              : kind === 'SKIMMER'
                ? (prev.siteStates[s.id]?.deployedSkimmers ?? 0)
                : (prev.siteStates[s.id]?.deployedDrills ?? 0)),
          0
        );
        const totalOwned = kind === 'SKIMMER' ? prev.skimmerDrones : prev.drillDrones;
        const maxAvail = Math.max(0, totalOwned - deployedElsewhere);
        const isLandedHere = prev.orbitRegime === 'SURFACE' && prev.landedSiteId === siteId;
        const count = Math.min(maxAvail, Math.max(isLandedHere ? 0 : 1, requestedCount));
        if (!isLandedHere && count <= 0) return prev;

        const task: ShipTask = {
          id: `task-scout-${Date.now()}`,
          slot: 'DRONES',
          kind: 'SCOUT_DEPLOY_DRONE',
          title:
            kind === 'SKIMMER'
              ? `Вывод скиммеров: ${site.name}`
              : `Разведка площадки: ${site.name}`,
          durationDays,
          progressDays: 0,
          payload: {
            bodyId: body.id,
            siteId,
            kind,
            count,
          },
        };
        startedMsg = `Дроны направлены на разведку площадки в регионе «${site.name}» (-${lh2Cost} т LH2/LOX · ${formatDurationDays(durationDays)}).`;

        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            lh2Lox: Math.max(0, prev.resources.lh2Lox - lh2Cost),
          },
          siteStates: {
            ...prev.siteStates,
            [siteId]: {
              ...cur,
              deployedDrills: kind === 'DRILL' ? 0 : cur.deployedDrills,
              deployedSkimmers: kind === 'SKIMMER' ? 0 : cur.deployedSkimmers,
            },
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('taskStart');
        flashNotice(startedMsg);
      }
    },
    [stars, flashNotice]
  );

  const handleAssignSiteDrone = useCallback(
    (siteId: string, kind: 'DRILL' | 'SKIMMER', delta: number) => {
      setState((prev) => {
        const inOrbTransit = Boolean(
          prev.orbital &&
            (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)
        );
        if (prev.interstellarFlight || prev.intraTransfer || inOrbTransit) return prev;
        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
        if (!body) return prev;

        const sites = getBodySurfaceSites(body);
        const cur = prev.siteStates[siteId];
        if (!cur?.probed || !cur.activePad) return prev;

        if (kind === 'DRILL') {
          const totalDeployed = sites.reduce((a, s) => a + (prev.siteStates[s.id]?.deployedDrills ?? 0), 0);
          const free = Math.max(0, prev.drillDrones - totalDeployed);
          const nextCount =
            delta > 0 ? cur.deployedDrills + Math.min(delta, free) : Math.max(0, cur.deployedDrills + delta);
          if (nextCount === cur.deployedDrills) return prev;
          shipAudio.play('click');
          return {
            ...prev,
            systemTimeSpeed:
              delta > 0 && prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
            siteStates: {
              ...prev.siteStates,
              [siteId]: { ...cur, deployedDrills: nextCount },
            },
          };
        } else {
          const totalDeployed = sites.reduce((a, s) => a + (prev.siteStates[s.id]?.deployedSkimmers ?? 0), 0);
          const free = Math.max(0, prev.skimmerDrones - totalDeployed);
          const nextCount =
            delta > 0 ? cur.deployedSkimmers + Math.min(delta, free) : Math.max(0, cur.deployedSkimmers + delta);
          if (nextCount === cur.deployedSkimmers) return prev;
          shipAudio.play('click');
          return {
            ...prev,
            systemTimeSpeed:
              delta > 0 && prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
            siteStates: {
              ...prev.siteStates,
              [siteId]: { ...cur, deployedSkimmers: nextCount },
            },
          };
        }
      });
    },
    [stars]
  );

  const handleRecallAllBodyDrones = useCallback(() => {
    shipAudio.play('click');
    setState((prev) => {
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
      if (!body) return prev;
      return {
        ...prev,
        siteStates: clearBodyDeployedDrones(prev.siteStates, body),
        log: pushLog(prev, 'OPS', `Все дроны на теле ${body.name} возвращены в ангар корабля.`),
      };
    });
    flashNotice('Все дроны возвращены в ангар.');
  }, [stars, flashNotice]);

  const handleEvaFieldSample = useCallback(
    (siteId: string) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.orbitRegime !== 'SURFACE' || prev.landedSiteId !== siteId) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'SCANNER')) return prev;
        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
        if (!body) return prev;
        const site = getBodySurfaceSites(body).find((s) => s.id === siteId);
        const st = prev.siteStates[siteId];
        if (!site || !st || st.evaSampled) return prev;

        const dur = getOperationDurations(prev).evaSampleDays;
        const task: ShipTask = {
          id: `task-eva-${Date.now()}`,
          slot: 'SCANNER',
          kind: 'EVA_SAMPLE',
          title: `Отбор кернов EVA: ${site.name}`,
          durationDays: dur,
          progressDays: 0,
          payload: { bodyId: body.id, siteId },
        };
        startedMsg = `Начат полевой выход EVA в районе «${site.name}» (${formatDurationDays(dur)}).`;

        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('taskStart');
        flashNotice(startedMsg);
      }
    },
    [stars, flashNotice]
  );

  const handleScanBody = useCallback(
    (mode: 'ORBITAL' | 'DEEP') => {
      let startedMsg: string | null = null;
      setState((prev) => {
        const inOrbTransit = Boolean(
          prev.orbital &&
            (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)
        );
        if (prev.interstellarFlight || prev.intraTransfer || inOrbTransit) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'SCANNER')) return prev;
        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
        if (!body) return prev;

        const durs = getOperationDurations(prev);
        const dur = mode === 'ORBITAL' ? durs.orbitalScanDays : durs.deepScanDays;
        const task: ShipTask = {
          id: `task-bodyscan-${Date.now()}`,
          slot: 'SCANNER',
          kind: 'SCAN_BODY',
          title: `${mode === 'ORBITAL' ? 'Орбит. скан' : 'Глуб. анализ'}: ${body.name}`,
          durationDays: dur,
          progressDays: 0,
          payload: { bodyId: body.id, mode },
        };
        startedMsg = `Запущен ${mode === 'ORBITAL' ? 'орбитальный скан' : 'глубинный анализ'} ${body.name} (${formatDurationDays(dur)}).`;

        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('radar');
        flashNotice(startedMsg);
      }
    },
    [stars, flashNotice]
  );

  const handleCertifyAndTransmit = useCallback(() => {
    shipAudio.play('certify');
    setState((prev) => {
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
      if (!body || body.trueEsi < 0.78) return prev;
      const crewBonus = getCrewBonuses(prev.crew);
      if (!crewBonus.xenoAwake) return prev;

      const exp = prev.bodyExploration[body.id];
      if (!exp || exp.certified) return prev;

      const arrivalYear = Number((prev.earthYear + star.distFromSol).toFixed(2));
      const packet = {
        id: `pkt-${Date.now()}`,
        starId: star.id,
        starName: star.name,
        bodyId: body.id,
        bodyName: body.name,
        esi: body.trueEsi,
        sentEarthYear: Number(prev.earthYear.toFixed(2)),
        distanceLy: star.distFromSol,
        arrivalEarthYear: arrivalYear,
        biosignature: body.biosignature,
      };

      return {
        ...prev,
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData + 120,
        },
        bodyExploration: {
          ...prev.bodyExploration,
          [body.id]: {
            ...exp,
            certified: true,
            transmittedToEarth: true,
          },
        },
        radioPackets: [packet, ...prev.radioPackets],
        stats: {
          ...prev.stats,
          worldsCertified: prev.stats.worldsCertified + 1,
        },
        log: pushLog(
          prev,
          'SCI',
          `СЕРТИФИКАЦИЯ МИРА: ${body.name} (ESI ${body.trueEsi.toFixed(2)}) признана пригодной для колонизации! Радиопакет отправлен к Земле (приём в ${arrivalYear.toFixed(1)} г.). +120 Data.`
        ),
      };
    });
    flashNotice('Мир сертифицирован! Радиопакет направлен к Земле (+120 Data).');
  }, [stars, flashNotice]);

  const handleCertifyChemosynthetic = useCallback(() => {
    let earnedData = 0;
    setState((prev) => {
      const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
      const sys = generateStarSystem(star);
      const body = sys.bodies.find((b) => b.id === prev.currentBodyId);
      if (!body || !body.isChemosyntheticOcean) return prev;
      if (prev.chemosyntheticDiscoveries[body.id]) return prev;
      const crewBonus = getCrewBonuses(prev.crew);
      if (!crewBonus.xenoAwake) return prev;
      const exp = prev.bodyExploration[body.id];
      if (!exp || exp.deepScanPct < 100) return prev;

      earnedData = Math.round(240 * crewBonus.scienceDataMult);
      const arrivalYear = Number((prev.earthYear + star.distFromSol).toFixed(2));
      const packet = {
        id: `pkt-chemo-${Date.now()}`,
        kind: 'CHEMOSYNTHETIC' as const,
        starId: star.id,
        starName: star.name,
        bodyId: body.id,
        bodyName: `${body.name} (хемосинтез)`,
        esi: body.trueEsi,
        sentEarthYear: Number(prev.earthYear.toFixed(2)),
        distanceLy: star.distFromSol,
        arrivalEarthYear: arrivalYear,
        biosignature: body.biosignature || 'Хемосинтетический подлёдный океан',
      };

      return {
        ...prev,
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData + earnedData,
        },
        chemosyntheticDiscoveries: {
          ...prev.chemosyntheticDiscoveries,
          [body.id]: {
            starName: star.name,
            bodyName: body.name,
            earthYear: Number(prev.earthYear.toFixed(2)),
            shipTau: Number(prev.shipTau.toFixed(2)),
            dataEarned: earnedData,
          },
        },
        radioPackets: [packet, ...prev.radioPackets],
        log: pushLog(
          prev,
          'SCI',
          `ОТКРЫТИЕ ВЕКА: на ${body.name} (${star.name}) подтверждена хемосинтетическая биосфера подлёдного океана без света звезды! Радиопакет отправлен к Земле (+${earnedData} Data).`
        ),
      };
    });
    if (earnedData > 0) {
      shipAudio.play('certify');
      flashNotice(`Подлёдная хемосинтетическая биосфера сертифицирована! +${earnedData} Data.`);
    }
  }, [stars, flashNotice]);

  const handleRingHarvest = useCallback(
    (ringBodyId: string, intensity: 'SAFE' | 'DEEP') => {
      let startedMsg: string | null = null;
      setState((prev) => {
        const inOrbTransit = Boolean(
          prev.orbital &&
            (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)
        );
        if (prev.interstellarFlight || prev.intraTransfer || inOrbTransit) return prev;
        if (prev.orbitRegime === 'SURFACE') return prev;
        if (prev.activeTasks.some((t) => t.slot === 'DRONES')) return prev;

        const star = stars.find((s) => s.id === prev.currentStarId) || stars[0];
        const sys = generateStarSystem(star);
        const ringBody = sys.bodies.find((b) => b.id === ringBodyId && b.kind === 'RING');
        if (!ringBody) return prev;

        const dur = getOperationDurations(prev).ringHarvestDays;
        const task: ShipTask = {
          id: `task-ring-${Date.now()}`,
          slot: 'DRONES',
          kind: 'RING_HARVEST',
          title:
            intensity === 'DEEP'
              ? `Глубокий сбор: ${ringBody.name}`
              : `Сбор на кромке: ${ringBody.name}`,
          durationDays: dur,
          progressDays: 0,
          payload: { ringBodyId, intensity },
        };
        startedMsg = `Манипуляторы выведены на сбор в ${ringBody.name} (${intensity === 'DEEP' ? 'глубокий заход' : 'безопасная кромка'}, ${formatDurationDays(dur)}).`;
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('taskStart');
        flashNotice(startedMsg);
      }
    },
    [stars, flashNotice]
  );

  const handleSurveyLandmark = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      const inOrbTransit = Boolean(
        prev.orbital &&
          (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)
      );
      if (prev.interstellarFlight || prev.intraTransfer || inOrbTransit) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'SCANNER')) return prev;
      const star = stars.find((s) => s.id === prev.currentStarId);
      if (!star?.landmark || prev.documentedLandmarks[star.id]) return prev;
      const dur = getOperationDurations(prev).landmarkSurveyDays;
      const task: ShipTask = {
        id: `task-lm-${Date.now()}`,
        slot: 'SCANNER',
        kind: 'SURVEY_LANDMARK',
        title: `Съёмка: ${star.name}`,
        durationDays: dur,
        progressDays: 0,
        payload: { starId: star.id },
      };
      startedMsg = `Начата научная съёмка достопримечательности ${star.name} (${formatDurationDays(dur)}).`;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('radar');
      flashNotice(startedMsg);
    }
  }, [stars, flashNotice]);

  const handleBussardCollect = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      const inOrbTransit = Boolean(
        prev.orbital &&
          (prev.orbital.autopilot?.kind === 'INTERPLANETARY' || prev.orbital.parentId !== prev.currentBodyId)
      );
      if (prev.interstellarFlight || prev.intraTransfer || inOrbTransit) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'SCANNER')) return prev;
      const dur = getOperationDurations(prev).bussardDays;
      const task: ShipTask = {
        id: `task-bussard-${Date.now()}`,
        slot: 'SCANNER',
        kind: 'BUSSARD_COLLECT',
        title: 'Сборщик Буссарда (+24 т ION)',
        durationDays: dur,
        progressDays: 0,
        payload: {},
      };
      startedMsg = `Активирован буссардовский сборщик (${formatDurationDays(dur)}).`;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 : prev.systemTimeSpeed,
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('taskStart');
      flashNotice(startedMsg);
    }
  }, [flashNotice]);

  // --- Screen [5] Crew & Synthetics Handlers ---
  const handleToggleGroupStasis = useCallback(
    (groupId: CrewSpecialty) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'CREW')) return prev;
        const target = prev.crew.find((g) => g.id === groupId);
        if (!target) return prev;
        const targetInStasis = !target.inStasis;
        const dur = getOperationDurations(prev).stasisToggleDays;
        const task: ShipTask = {
          id: `task-crew-${Date.now()}`,
          slot: 'CREW',
          kind: 'CREW_STASIS_TOGGLE',
          title: `${targetInStasis ? 'Криостазис' : 'Пробуждение'}: ${target.title}`,
          durationDays: dur,
          progressDays: 0,
          payload: { groupId, targetInStasis },
        };
        startedMsg = `Запущен цикл: ${task.title} (${formatDurationDays(dur)}).`;
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('taskStart');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  const handleSetAllStasis = useCallback(
    (inStasis: boolean) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'CREW')) return prev;
        const dur = getOperationDurations(prev).stasisAllDays;
        const task: ShipTask = {
          id: `task-crew-all-${Date.now()}`,
          slot: 'CREW',
          kind: 'CREW_ALL_STASIS',
          title: inStasis ? 'Погружение всех (20 чел.) в стазис' : 'Пробуждение всего экипажа (20 чел.)',
          durationDays: dur,
          progressDays: 0,
          payload: { inStasis },
        };
        startedMsg = `${task.title} (${formatDurationDays(dur)}).`;
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('taskStart');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  const handleRunMedicalCheckup = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      if (prev.interstellarFlight || prev.resources.lh2Lox < 4) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'CREW')) return prev;
      const dur = getOperationDurations(prev).medicalCheckupDays;
      const task: ShipTask = {
        id: `task-med-${Date.now()}`,
        slot: 'CREW',
        kind: 'MEDICAL_CHECKUP',
        title: 'Медосмотр и криореабилитация',
        durationDays: dur,
        progressDays: 0,
        payload: {},
      };
      startedMsg = `Начат цикл медосмотра экипажа (${formatDurationDays(dur)}).`;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        resources: {
          ...prev.resources,
          lh2Lox: prev.resources.lh2Lox - 4,
        },
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('taskStart');
      flashNotice(startedMsg);
    }
  }, [flashNotice]);

  const handleAdjustSynthetic = useCallback((sector: SyntheticSector, delta: number) => {
    shipAudio.play('click');
    setState((prev) => {
      const assigned = Object.values(prev.syntheticAllocation).reduce((a, v) => a + v, 0);
      const free = Math.max(0, prev.syntheticsWorking - assigned);
      const cur = prev.syntheticAllocation[sector];
      const nextVal = delta > 0 ? cur + Math.min(delta, free) : Math.max(0, cur + delta);
      if (nextVal === cur) return prev;
      return {
        ...prev,
        syntheticAllocation: {
          ...prev.syntheticAllocation,
          [sector]: nextVal,
        },
      };
    });
  }, []);

  const handleAutoBalanceSynthetics = useCallback(() => {
    shipAudio.play('click');
    setState((prev) => {
      const w = prev.syntheticsWorking;
      const base = Math.floor(w / 5);
      const rem = w - base * 5;
      return {
        ...prev,
        syntheticAllocation: {
          STASIS: base + (rem > 0 ? 1 : 0),
          SHIELD: base + (rem > 1 ? 1 : 0),
          DRONES: base + (rem > 2 ? 1 : 0),
          FACTORY: base + (rem > 3 ? 1 : 0),
          SCIENCE: base,
        },
      };
    });
  }, []);

  // --- Screen [6] Engineering Handlers (All Timed + Cargo Jettison) ---
  const handleElectrolyzeIce = useCallback(
    (amountIce: number) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'FACTORY')) return prev;
        const caps = getTankCapacities(prev.modules.tanks);
        const limits = getDroneLimits(prev.modules.droneFactory);
        const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
        const factoryMult = limits.factoryEff * synBonus.factorySpeedMult;
        const ratio = Math.min(1.35, 0.72 * Math.sqrt(factoryMult));
        const space = Math.max(0, caps.lh2Cap - prev.resources.lh2Lox);
        if (space <= 0.1) return prev;

        const maxIceForSpace = space / ratio;
        const useIce = Math.min(prev.resources.ice, amountIce, maxIceForSpace);
        if (useIce <= 0.1) return prev;
        const gainedLox = useIce * ratio;
        const dur = getOperationDurations(prev).electrolyzeDays(useIce);

        const task: ShipTask = {
          id: `task-elec-${Date.now()}`,
          slot: 'FACTORY',
          kind: 'ELECTROLYZE_ICE',
          title: `Электролиз ${useIce.toFixed(0)} т льда`,
          durationDays: dur,
          progressDays: 0,
          payload: { usedIce: Number(useIce.toFixed(2)), gainedLox: Number(gainedLox.toFixed(2)) },
        };
        startedMsg = `Запущен электролиз ${useIce.toFixed(0)} т льда (${formatDurationDays(dur)}).`;

        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            ice: Math.max(0, prev.resources.ice - useIce),
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('factory');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  const handleSmeltOre = useCallback(
    (amountOre: number) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'FACTORY')) return prev;
        const limits = getDroneLimits(prev.modules.droneFactory);
        const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
        const factoryMult = limits.factoryEff * synBonus.factorySpeedMult;
        const alloyRatio = Math.min(0.95, 0.45 * Math.sqrt(factoryMult));
        const useOre = Math.min(prev.resources.ore, amountOre);
        if (useOre <= 0.1) return prev;

        const alloysGain = useOre * alloyRatio;
        const loxGain = useOre * 0.14;
        const dur = getOperationDurations(prev).smeltDays(useOre);

        const task: ShipTask = {
          id: `task-smelt-${Date.now()}`,
          slot: 'FACTORY',
          kind: 'SMELT_ORE',
          title: `Выплавка ${useOre.toFixed(0)} т руды`,
          durationDays: dur,
          progressDays: 0,
          payload: {
            usedOre: Number(useOre.toFixed(2)),
            alloysGain: Number(alloysGain.toFixed(2)),
            loxGain: Number(loxGain.toFixed(2)),
          },
        };
        startedMsg = `Запущена выплавка ${useOre.toFixed(0)} т руды (${formatDurationDays(dur)}).`;

        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            ore: Math.max(0, prev.resources.ore - useOre),
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('factory');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  const handleRefineRare = useCallback(
    (amountRare: number) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'FACTORY')) return prev;
        const limits = getDroneLimits(prev.modules.droneFactory);
        const synBonus = getSyntheticBonuses(prev.syntheticAllocation);
        const factoryMult = limits.factoryEff * synBonus.factorySpeedMult;
        const ratio = Math.min(0.9, 0.42 * Math.sqrt(factoryMult));
        const useRare = Math.min(prev.resources.rare, amountRare);
        if (useRare <= 0.1) return prev;

        const elecGain = useRare * ratio;
        const dur = getOperationDurations(prev).refineDays(useRare);

        const task: ShipTask = {
          id: `task-refine-${Date.now()}`,
          slot: 'FACTORY',
          kind: 'REFINE_RARE',
          title: `Рафинирование ${useRare.toFixed(0)} т редких`,
          durationDays: dur,
          progressDays: 0,
          payload: {
            usedRare: Number(useRare.toFixed(2)),
            elecGain: Number(elecGain.toFixed(2)),
          },
        };
        startedMsg = `Запущено рафинирование ${useRare.toFixed(0)} т редких (${formatDurationDays(dur)}).`;

        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            rare: Math.max(0, prev.resources.rare - useRare),
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('factory');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  const handleRepairHull = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      if (prev.interstellarFlight) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'REPAIR')) return prev;
      if (prev.hullPct >= 100 || prev.resources.alloys < 18) return prev;
      const dur = getOperationDurations(prev).repairHullDays;
      const task: ShipTask = {
        id: `task-rephull-${Date.now()}`,
        slot: 'REPAIR',
        kind: 'REPAIR_HULL',
        title: 'Ремонт корпуса (+25%)',
        durationDays: dur,
        progressDays: 0,
        payload: {},
      };
      startedMsg = `Начат ремонт обшивки корпуса (${formatDurationDays(dur)}).`;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        resources: { ...prev.resources, alloys: prev.resources.alloys - 18 },
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('factory');
      flashNotice(startedMsg);
    }
  }, [flashNotice]);

  const handleRepairShield = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      if (prev.interstellarFlight) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'REPAIR')) return prev;
      if (prev.shieldPct >= 100 || prev.resources.alloys < 16 || prev.resources.electronics < 6) return prev;
      const dur = getOperationDurations(prev).repairShieldDays;
      const task: ShipTask = {
        id: `task-repshield-${Date.now()}`,
        slot: 'REPAIR',
        kind: 'REPAIR_SHIELD',
        title: 'Восстановление щита ISM (+35%)',
        durationDays: dur,
        progressDays: 0,
        payload: {},
      };
      startedMsg = `Начато восстановление щита ISM (${formatDurationDays(dur)}).`;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        resources: {
          ...prev.resources,
          alloys: prev.resources.alloys - 16,
          electronics: prev.resources.electronics - 6,
        },
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('factory');
      flashNotice(startedMsg);
    }
  }, [flashNotice]);

  const handleRepairSynthetics = useCallback(
    (count: number) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'REPAIR')) return prev;
        const damaged = prev.syntheticsTotal - prev.syntheticsWorking;
        const n = Math.min(count, damaged);
        if (n <= 0) return prev;
        const costA = 6 * n;
        const costE = 4 * n;
        if (prev.resources.alloys < costA || prev.resources.electronics < costE) return prev;
        const dur = getOperationDurations(prev).repairSynthsDays(n);
        const task: ShipTask = {
          id: `task-repsyn-${Date.now()}`,
          slot: 'REPAIR',
          kind: 'REPAIR_SYNTHETICS',
          title: `Ремонт синтетиков (+${n})`,
          durationDays: dur,
          progressDays: 0,
          payload: { count: n },
        };
        startedMsg = `Начат ремонт ${n} синтетиков (${formatDurationDays(dur)}).`;
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            alloys: prev.resources.alloys - costA,
            electronics: prev.resources.electronics - costE,
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('factory');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  const handleBuildDrone = useCallback(
    (kind: 'SKIMMER' | 'DRILL') => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'FACTORY')) return prev;
        const limits = getDroneLimits(prev.modules.droneFactory);
        const dur = getOperationDurations(prev).buildDroneDays;
        if (kind === 'SKIMMER') {
          if (prev.skimmerDrones >= limits.maxSkimmers || prev.resources.alloys < 24 || prev.resources.electronics < 10)
            return prev;
          const task: ShipTask = {
            id: `task-skimmer-${Date.now()}`,
            slot: 'FACTORY',
            kind: 'BUILD_DRONE',
            title: 'Сборка дрона-скиммера',
            durationDays: dur,
            progressDays: 0,
            payload: { kind: 'SKIMMER' },
          };
          startedMsg = `Запущена сборка дрона-скиммера (${formatDurationDays(dur)}).`;
          return {
            ...prev,
            systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
            resources: {
              ...prev.resources,
              alloys: prev.resources.alloys - 24,
              electronics: prev.resources.electronics - 10,
            },
            activeTasks: [...prev.activeTasks, task],
          };
        }
        if (prev.drillDrones >= limits.maxDrills || prev.resources.alloys < 22 || prev.resources.electronics < 8)
          return prev;
        const task: ShipTask = {
          id: `task-drill-${Date.now()}`,
          slot: 'FACTORY',
          kind: 'BUILD_DRONE',
          title: 'Сборка бурового дрона',
          durationDays: dur,
          progressDays: 0,
          payload: { kind: 'DRILL' },
        };
        startedMsg = `Запущена сборка бурового дрона (${formatDurationDays(dur)}).`;
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            alloys: prev.resources.alloys - 22,
            electronics: prev.resources.electronics - 8,
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('factory');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  const handleBuildProbe = useCallback(
    (count: number) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'FACTORY')) return prev;
        const limits = getDroneLimits(prev.modules.droneFactory);
        const room = Math.max(0, limits.maxProbes - prev.surfaceProbes);
        const n = Math.min(count, room);
        if (n <= 0) return prev;
        // Cheap lightweight DSS probe batch: 1 alloy per probe, 2 electronics per batch of 6 (min 1)
        const costA = n;
        const costE = Math.max(1, Math.ceil(n / 3));
        if (prev.resources.alloys < costA || prev.resources.electronics < costE) return prev;

        const dur = getOperationDurations(prev).buildProbeDays(n);
        const task: ShipTask = {
          id: `task-probe-build-${Date.now()}`,
          slot: 'FACTORY',
          kind: 'BUILD_PROBE',
          title: `Сборка зондов DSS (+${n})`,
          durationDays: dur,
          progressDays: 0,
          payload: { count: n },
        };
        startedMsg = `Запущена сборка ${n} лёгких зондов DSS (${formatDurationDays(dur)}).`;
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            alloys: prev.resources.alloys - costA,
            electronics: prev.resources.electronics - costE,
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('factory');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  const handleUpgradeModule = useCallback(
    (key: ModuleKey) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'UPGRADE')) return prev;
        const tier = prev.modules[key];
        if (tier >= 5) return prev;
        const def = MODULE_DEFINITIONS.find((m) => m.key === key);
        if (!def) return prev;
        const raw = def.upgradeCosts[tier - 1];
        const costMult = getEffectiveUpgradeCostMult(prev);
        const alloys = Math.ceil(raw.alloys * costMult);
        const electronics = Math.ceil(raw.electronics * costMult);
        const iso = Math.ceil(raw.iso * costMult);
        const scienceData = Math.ceil(raw.scienceData * costMult);

        if (
          prev.resources.alloys < alloys ||
          prev.resources.electronics < electronics ||
          prev.resources.iso < iso ||
          prev.resources.scienceData < scienceData
        ) {
          return prev;
        }

        const dur = getOperationDurations(prev).upgradeModuleDays(tier + 1);
        const task: ShipTask = {
          id: `task-upg-${Date.now()}`,
          slot: 'UPGRADE',
          kind: 'UPGRADE_MODULE',
          title: `${def.name} → T${tier + 1}`,
          durationDays: dur,
          progressDays: 0,
          payload: { key, targetTier: tier + 1 },
        };
        startedMsg = `Начата модернизация «${def.name}» до Tier ${tier + 1} (${formatDurationDays(dur)}).`;

        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            alloys: prev.resources.alloys - alloys,
            electronics: prev.resources.electronics - electronics,
            iso: prev.resources.iso - iso,
            scienceData: prev.resources.scienceData - scienceData,
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('taskStart');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  // --- Earth Orbital Shipyard Handlers ---
  const handleBuildStationSystem = useCallback(
    (key: StationSystemKey) => {
      let startedMsg: string | null = null;
      setState((prev) => {
        if (!isDockedAtEarthStation(prev) || prev.interstellarFlight) return prev;
        if (prev.activeTasks.some((t) => t.slot === 'UPGRADE')) return prev;
        const curLevel = prev.stationSystems[key] ?? 0;
        if (curLevel >= 3) return prev;
        const def = STATION_SYSTEM_DEFINITIONS.find((s) => s.key === key);
        if (!def) return prev;
        const raw = def.buildCosts[curLevel];
        const crewBonus = getCrewBonuses(prev.crew);
        const alloys = Math.ceil(raw.alloys * crewBonus.upgradeCostMult);
        const electronics = Math.ceil(raw.electronics * crewBonus.upgradeCostMult);
        const iso = Math.ceil(raw.iso * crewBonus.upgradeCostMult);
        const scienceData = Math.ceil(raw.scienceData * crewBonus.upgradeCostMult);

        if (
          prev.resources.alloys < alloys ||
          prev.resources.electronics < electronics ||
          prev.resources.iso < iso ||
          prev.resources.scienceData < scienceData
        ) {
          return prev;
        }

        const dur = getOperationDurations(prev).buildStationSystemDays(curLevel + 1);
        const task: ShipTask = {
          id: `task-stsys-${Date.now()}`,
          slot: 'UPGRADE',
          kind: 'BUILD_STATION_SYSTEM',
          title: `Верфь Земли: ${def.name} Ур.${curLevel + 1}`,
          durationDays: dur,
          progressDays: 0,
          payload: { key, targetLevel: curLevel + 1 },
        };
        startedMsg = `Верфь Земли начала монтаж «${def.name}» Ур.${curLevel + 1} (${formatDurationDays(dur)}).`;
        return {
          ...prev,
          systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
          resources: {
            ...prev.resources,
            alloys: prev.resources.alloys - alloys,
            electronics: prev.resources.electronics - electronics,
            iso: prev.resources.iso - iso,
            scienceData: prev.resources.scienceData - scienceData,
          },
          activeTasks: [...prev.activeTasks, task],
        };
      });
      if (startedMsg) {
        shipAudio.play('taskStart');
        flashNotice(startedMsg);
      }
    },
    [flashNotice]
  );

  const handleStationRefuel = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      if (!isDockedAtEarthStation(prev) || prev.interstellarFlight) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'FACTORY')) return prev;
      if (prev.resources.scienceData < 65) return prev;
      const caps = getTankCapacities(prev.modules.tanks);
      if (prev.resources.lh2Lox >= caps.lh2Cap - 1 && prev.resources.ionFuel >= caps.ionCap - 1) return prev;
      const dur = getOperationDurations(prev).stationRefuelDays;
      const task: ShipTask = {
        id: `task-strefuel-${Date.now()}`,
        slot: 'FACTORY',
        kind: 'STATION_REFUEL',
        title: 'Дозаправка с танкера Земли',
        durationDays: dur,
        progressDays: 0,
        payload: {},
      };
      startedMsg = `Танкер верфи Земли начал перекачку топлива (${formatDurationDays(dur)}).`;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData - 65,
        },
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('factory');
      flashNotice(startedMsg);
    }
  }, [flashNotice]);

  const handleStationOverhaul = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      if (!isDockedAtEarthStation(prev) || prev.interstellarFlight) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'REPAIR')) return prev;
      if (prev.resources.alloys < 35 || prev.resources.electronics < 18) return prev;
      if (prev.hullPct >= 100 && prev.shieldPct >= 100 && prev.syntheticsWorking >= prev.syntheticsTotal) return prev;
      const dur = getOperationDurations(prev).stationOverhaulDays;
      const task: ShipTask = {
        id: `task-stoverhaul-${Date.now()}`,
        slot: 'REPAIR',
        kind: 'STATION_OVERHAUL',
        title: 'Капремонт в Доке-1 Земли',
        durationDays: dur,
        progressDays: 0,
        payload: {},
      };
      startedMsg = `Док-1 Земли начал капитальный ремонт корабля (${formatDurationDays(dur)}).`;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        resources: {
          ...prev.resources,
          alloys: prev.resources.alloys - 35,
          electronics: prev.resources.electronics - 18,
        },
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('factory');
      flashNotice(startedMsg);
    }
  }, [flashNotice]);

  const handleStationSupply = useCallback(() => {
    let startedMsg: string | null = null;
    setState((prev) => {
      if (!isDockedAtEarthStation(prev) || prev.interstellarFlight) return prev;
      if (prev.activeTasks.some((t) => t.slot === 'FACTORY')) return prev;
      if (prev.resources.scienceData < 90) return prev;
      const dur = getOperationDurations(prev).stationSupplyDays;
      const task: ShipTask = {
        id: `task-stsupply-${Date.now()}`,
        slot: 'FACTORY',
        kind: 'STATION_SUPPLY',
        title: 'Приём груза гранта Академии',
        durationDays: dur,
        progressDays: 0,
        payload: {},
      };
      startedMsg = `Шаттл Академии Наук доставляет материалы и зонды (${formatDurationDays(dur)}).`;
      return {
        ...prev,
        systemTimeSpeed: prev.systemTimeSpeed === 0 ? 1 / 24 : prev.systemTimeSpeed,
        resources: {
          ...prev.resources,
          scienceData: prev.resources.scienceData - 90,
        },
        activeTasks: [...prev.activeTasks, task],
      };
    });
    if (startedMsg) {
      shipAudio.play('factory');
      flashNotice(startedMsg);
    }
  }, [flashNotice]);

  const handleJettisonCargo = useCallback(
    (resource: 'ice' | 'ore' | 'rare' | 'iso' | 'alloys' | 'electronics', amount: number) => {
      const names: Record<typeof resource, string> = {
        ice: 'водного льда',
        ore: 'силикатной руды',
        rare: 'редких металлов',
        iso: 'изотопов',
        alloys: 'конструкционных сплавов',
        electronics: 'электроники',
      };
      shipAudio.play('jettison');
      setState((prev) => {
        const cur = prev.resources[resource];
        const drop = Math.min(cur, amount);
        if (drop <= 0.1) return prev;
        const unit = resource === 'electronics' ? 'ед.' : 'т';
        return {
          ...prev,
          resources: {
            ...prev.resources,
            [resource]: Math.max(0, cur - drop),
          },
          log: pushLog(
            prev,
            'ENG',
            `Сброшен балласт из трюма: -${drop.toFixed(1)} ${unit} ${names[resource]} (корабль облегчён).`
          ),
        };
      });
      flashNotice('Балласт сброшен: эффективная масса корабля снижена.');
    },
    [flashNotice]
  );

  // --- Incident Resolution Handler ---
  const handleResolveIncident = useCallback(
    (optionId: string) => {
      setState((prev) => {
        const inc = prev.activeIncident;
        if (!inc) return prev;

        let next = {
          ...prev,
          activeIncident: null,
          interstellarFlight: prev.interstellarFlight
            ? { ...prev.interstellarFlight, paused: false }
            : null,
          stats: {
            ...prev.stats,
            incidentsResolved: prev.stats.incidentsResolved + 1,
          },
        };
        let msg = `Инцидент «${inc.title}» урегулирован.`;

        if (inc.kind === 'ISM_DUST') {
          if (optionId === 'boost_shield') {
            next.resources = { ...next.resources, ionFuel: Math.max(0, next.resources.ionFuel - 14) };
            next.shieldPct = Math.max(5, next.shieldPct - 3);
            if (next.interstellarFlight) {
              next.interstellarFlight = {
                ...next.interstellarFlight,
                startIonFuel: Math.max(0, next.interstellarFlight.startIonFuel - 14),
              };
            }
            msg = 'Магнитная очистка трассы от пыли ISM выполнена (-14 т ION, щит -3%).';
          } else if (optionId === 'reroute_synths') {
            const w = Math.max(10, next.syntheticsWorking - 2);
            next.syntheticsWorking = w;
            next.syntheticAllocation = normalizeAllocation(next.syntheticAllocation, w);
            next.shieldPct = Math.max(5, next.shieldPct - 8);
            msg = 'Синтетики охладили щит в пылевом облаке (-2 синтетика, щит -8%).';
          } else {
            next.shieldPct = Math.max(5, next.shieldPct - 18);
            next.hullPct = Math.max(20, next.hullPct - 8);
            msg = 'Корабль прошёл пылевое облако на бронещите (щит -18%, корпус -8%).';
          }
        } else if (inc.kind === 'STASIS_DRIFT') {
          if (optionId === 'vent_cryo') {
            next.resources = { ...next.resources, lh2Lox: Math.max(0, next.resources.lh2Lox - 16) };
            if (next.interstellarFlight) {
              next.interstellarFlight = {
                ...next.interstellarFlight,
                startLh2Lox: Math.max(0, next.interstellarFlight.startLh2Lox - 16),
              };
            }
            msg = 'Криоконтур стабилизирован за счёт резерва LH2/LOX (-16 т).';
          } else if (optionId === 'synth_repair') {
            next.resources = { ...next.resources, electronics: Math.max(0, next.resources.electronics - 4) };
            next.crew = next.crew.map((g) => ({
              ...g,
              stasisFatiguePct: Math.min(100, g.stasisFatiguePct + 4),
            }));
            msg = 'Синтетики заменили клапан криоконтура (-4 электр., усталость +4%).';
          } else {
            next.crew = next.crew.map((g) => ({
              ...g,
              stasisFatiguePct: Math.min(100, g.stasisFatiguePct + 12),
              healthPct: Math.max(30, g.healthPct - 6),
            }));
            msg = 'Отсек переведён на пассивный контур (усталость +12%, здоровье -6%).';
          }
        } else if (inc.kind === 'SKIMMER_SHEAR') {
          const caps = getTankCapacities(next.modules.tanks);
          if (optionId === 'abort_safe') {
            next.resources = { ...next.resources, ionFuel: Math.min(caps.ionCap, next.resources.ionFuel + 15) };
            msg = 'Скиммеры экстренно подняты без потерь (+15 т ION).';
          } else {
            next.skimmerDrones = Math.max(0, next.skimmerDrones - 1);
            next.resources = { ...next.resources, ionFuel: Math.min(caps.ionCap, next.resources.ionFuel + 62) };
            msg = 'Форсированный скимминг завершён (+62 т ION, -1 скиммер).';
          }
        } else if (inc.kind === 'SOLAR_FLARE') {
          if (optionId === 'shield_orient') {
            next.shieldPct = Math.max(5, next.shieldPct - 10);
            next.resources = { ...next.resources, scienceData: next.resources.scienceData + 18 };
            msg = 'Щит принял корональный выброс (-10% щита, +18 Data).';
          } else {
            const w = Math.max(10, next.syntheticsWorking - 1);
            next.syntheticsWorking = w;
            next.syntheticAllocation = normalizeAllocation(next.syntheticAllocation, w);
            next.hullPct = Math.max(20, next.hullPct - 6);
            next.resources = { ...next.resources, scienceData: next.resources.scienceData + 45 };
            msg = 'Записан полный спектр вспышки (+45 Data, корпус -6%, -1 синтетик).';
          }
        }

        next.log = pushLog(next, 'ALERT', msg);
        return next;
      });
      shipAudio.play('taskComplete');
      flashNotice('Решение принято. Симуляция продолжена.');
    },
    [flashNotice]
  );

  const handleResetExpedition = useCallback(() => {
    shipAudio.play('click');
    const fresh = createInitialGameState();
    saveGameState(fresh);
    setShowResetModal(false);
    setExpeditionRunId((n) => n + 1);
    setState(fresh);
    flashNotice('Экспедиция начата заново: орбита Земли (Sol, 2950.0).');
  }, [flashNotice]);

  const caps = getTankCapacities(state.modules.tanks);
  const mass = getShipMassBreakdown(state);
  const awakeCount = state.crew.filter((c) => !c.inStasis).reduce((a, c) => a + c.count, 0);

  const isFullScreenViewport = state.activeScreen === 'flight';

  return (
    <div
      className={`${
        isFullScreenViewport ? 'h-dvh overflow-hidden' : 'min-h-screen'
      } bg-[#04060a] text-[#dbe6f5] flex flex-col`}
    >
      {/* Top Terminal Header & Navigation */}
      <header className="sticky top-0 z-30 bg-[#070b12] border-b border-[#1c273a]">
        <div className="max-w-[1440px] mx-auto px-4 py-2 flex flex-wrap items-center justify-between gap-2.5">
          {/* Brand Title */}
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-sm font-bold tracking-wider text-white whitespace-nowrap">
              EXODUS 2950
            </span>
            <span className="hidden sm:inline text-xs text-[#586c86]">·</span>
            <span className="hidden sm:inline text-xs text-[#8ba0bc] whitespace-nowrap">
              {state.interstellarFlight
                ? `В ПУТИ → ${state.interstellarFlight.targetName}`
                : `${currentStar.name} · ${
                    state.orbitRegime === 'SURFACE'
                      ? 'ПОВЕРХНОСТЬ'
                      : state.orbitRegime === 'LOW_ORBIT'
                        ? 'НИЗК. ОРБИТА'
                        : 'ОРБИТА'
                  }`}
            </span>
          </div>

          {/* Primary Telemetry Values */}
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs">
            <span className="whitespace-nowrap">
              <span className="text-[#64748b]">ЗЕМЛЯ </span>
              <span className="text-[#e2ecfa] font-semibold">{state.earthYear.toFixed(1)}</span>
            </span>
            <span className="hidden md:inline whitespace-nowrap">
              <span className="text-[#64748b]">τ </span>
              <span className="text-[#cbd5e1]">{state.shipTau.toFixed(2)} л</span>
            </span>
            <span className="whitespace-nowrap">
              <span className="text-[#64748b]">LH2/LOX </span>
              <span
                className={
                  state.resources.lh2Lox < 30 ? 'text-[#f87171] font-semibold' : 'text-[#f59e0b] font-semibold'
                }
              >
                {state.resources.lh2Lox.toFixed(0)}/{caps.lh2Cap}т
              </span>
            </span>
            <span className="whitespace-nowrap">
              <span className="text-[#64748b]">ION </span>
              <span
                className={
                  state.resources.ionFuel < 30 ? 'text-[#f87171] font-semibold' : 'text-[#38bdf8] font-semibold'
                }
              >
                {state.resources.ionFuel.toFixed(0)}/{caps.ionCap}т
              </span>
            </span>
            <span
              className="hidden lg:inline whitespace-nowrap cursor-help"
              title={`Состав груза (${mass.cargoMassT.toFixed(1)} т): Лёд ${state.resources.ice.toFixed(0)}т · Руда ${state.resources.ore.toFixed(0)}т · Редкие ${state.resources.rare.toFixed(0)}т · Изотопы ${state.resources.iso.toFixed(0)}т · Сплавы ${state.resources.alloys.toFixed(0)}т · Электроника ${(state.resources.electronics * 0.6).toFixed(0)}т · Дроны/зонды ${(state.skimmerDrones * 2.5 + state.drillDrones * 3 + state.surfaceProbes * 0.1).toFixed(1)}т. Множитель тяги ×${mass.accelFactor.toFixed(2)}g влияет на ускорение двигателей.`}
            >
              <span className="text-[#64748b]">ГРУЗ </span>
              <span className={mass.accelFactor < 0.7 ? 'text-[#f59e0b] font-semibold' : 'text-[#cbd5e1]'}>
                {mass.cargoMassT.toFixed(0)}т (×{mass.accelFactor.toFixed(2)}g)
              </span>
            </span>
            <span className="hidden md:inline whitespace-nowrap">
              <span className="text-[#64748b]">DATA </span>
              <span className="text-[#34d399] font-semibold">{Math.floor(state.resources.scienceData)}</span>
            </span>
            <span className="hidden xl:inline whitespace-nowrap">
              <span className="text-[#64748b]">ЭКИПАЖ </span>
              <span className="text-[#cbd5e1]">
                {20 - awakeCount} стз / {awakeCount} акт
              </span>
            </span>

            {/* Audio & Restart Controls */}
            <div className="flex items-center gap-1 ml-1">
              <button
                onClick={handleToggleAmbient}
                disabled={audioPrefs.muted}
                title={audioPrefs.ambient ? 'Отключить гул реактора (эмбиент)' : 'Включить гул реактора (эмбиент)'}
                className={`px-1.5 py-0.5 border text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-35 ${
                  audioPrefs.ambient && !audioPrefs.muted
                    ? 'bg-[#0b1f33] border-[#38bdf8]/60 text-[#7dd3fc]'
                    : 'bg-[#04060a] border-[#1c273a] text-[#64748b] hover:text-white'
                }`}
              >
                <Waves className="w-3 h-3" />
                <span className="hidden sm:inline">Фон</span>
              </button>
              <button
                onClick={handleToggleMute}
                title={audioPrefs.muted ? 'Включить звук' : 'Выключить звук'}
                className={`px-1.5 py-0.5 border text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  audioPrefs.muted
                    ? 'bg-[#2a1212] border-[#f87171]/60 text-[#fca5a5]'
                    : 'bg-[#0b1f33] border-[#38bdf8]/60 text-[#7dd3fc]'
                }`}
              >
                {audioPrefs.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              <button
                onClick={() => {
                  shipAudio.play('click');
                  setShowResetModal(true);
                }}
                title="Начать экспедицию заново"
                className="px-1.5 py-0.5 border text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors bg-[#1a0d10] border-[#f87171]/45 text-[#fca5a5] hover:bg-[#2a1218] hover:border-[#f87171]/80 hover:text-white"
              >
                <RotateCcw className="w-3 h-3" />
                <span className="hidden sm:inline">Заново</span>
              </button>
            </div>
          </div>
        </div>

        {/* 7-Screen Terminal Navigation Bar + Global Ship Clock & Speed Presets */}
        <nav className="border-t border-[#141d2c] bg-[#05080e]">
          <div className="max-w-[1440px] mx-auto px-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto">
              {NAV_TABS.map((tab) => {
                const active = state.activeScreen === tab.id;
                const isFlightAlert = tab.id === 'flight' && Boolean(state.interstellarFlight);
                return (
                  <button
                    key={tab.id}
                    onClick={() => {
                      shipAudio.play('tab');
                      setState((prev) => ({ ...prev, activeScreen: tab.id }));
                    }}
                    className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'border-[#38bdf8] text-white bg-[#0b1320]'
                        : isFlightAlert
                          ? 'border-[#f59e0b]/60 text-[#fde68a] hover:text-white'
                          : 'border-transparent text-[#7c8ea6] hover:text-[#cbd5e1]'
                    }`}
                  >
                    <span className="text-[#586c86] mr-1">[{tab.keyNum}]</span>
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Global Time Speed Controls (available on all non-warp screens) */}
            {!state.interstellarFlight && (
              <div className="flex items-center gap-2 py-1 overflow-x-auto">
                <span className="text-[11px] text-[#7dd3fc] whitespace-nowrap font-semibold">
                  {formatSystemClock(state.systemDay)}
                </span>
                <div className="flex items-center border border-[#1c273a] bg-[#04060a]">
                  {TIME_SPEED_PRESETS.map((preset) => {
                    const active = Math.abs(state.systemTimeSpeed - preset.daysPerSec) < 1e-6;
                    return (
                      <button
                        key={preset.id}
                        onClick={() => {
                          shipAudio.play('click');
                          setState((prev) => ({ ...prev, systemTimeSpeed: preset.daysPerSec }));
                        }}
                        className={`px-2 py-0.5 text-[11px] cursor-pointer whitespace-nowrap transition-colors ${
                          active
                            ? preset.daysPerSec === 0
                              ? 'bg-[#3b1c0a] text-[#fde68a] font-semibold'
                              : 'bg-[#17304d] text-[#7dd3fc] font-semibold'
                            : 'text-[#7c8ea6] hover:text-white'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </nav>

        {/* Active Timed Ship Operations Strip */}
        {state.activeTasks.length > 0 && !state.interstellarFlight && (
          <div className="border-t border-[#1c273a] bg-[#08101c] px-4 py-1.5">
            <div className="max-w-[1440px] mx-auto flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
              <span className="text-[#7c8ea6] font-semibold whitespace-nowrap">
                АКТИВНЫЕ ЗАДАЧИ ({state.activeTasks.length}):
              </span>
              {state.activeTasks.map((task) => {
                const pct = Math.min(100, (task.progressDays / Math.max(0.001, task.durationDays)) * 100);
                const rem = Math.max(0, task.durationDays - task.progressDays);
                return (
                  <div
                    key={task.id}
                    className="flex items-center gap-2 bg-[#04060a] border border-[#1c273a] px-2 py-0.5"
                  >
                    <span className="text-[#38bdf8] font-semibold">{SLOT_SHORT_LABELS[task.slot]}</span>
                    <span className="text-[#e2ecfa]">{task.title}</span>
                    <div className="w-16 h-1.5 bg-[#101826] border border-[#1c273a]">
                      <div className="h-full bg-[#38bdf8]" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-[#7dd3fc] whitespace-nowrap">{formatDurationDays(rem)}</span>
                  </div>
                );
              })}
              {state.systemTimeSpeed === 0 && (
                <button
                  onClick={() => {
                    shipAudio.play('click');
                    setState((prev) => ({ ...prev, systemTimeSpeed: 1 / 24 }));
                  }}
                  className="px-2 py-0.5 bg-[#2a1707] border border-[#f59e0b] text-[#fde68a] hover:bg-[#3a200a] cursor-pointer whitespace-nowrap"
                >
                  Время на паузе — запустить (1 ч/с)
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Non-blocking Terminal Feedback Strip */}
      {notice && (
        <div className="bg-[#0a1d2e] border-b border-[#38bdf8]/60 px-4 py-1.5 text-xs text-[#bae6fd]">
          <div className="max-w-[1440px] mx-auto">{notice}</div>
        </div>
      )}

      {/* Main Active Screen */}
      <main key={expeditionRunId} className={`flex-1 flex flex-col min-h-0 ${isFullScreenViewport ? 'overflow-hidden' : ''}`}>
        {state.activeScreen === 'starmap' && (
          <StarMap
            state={state}
            onScanStar={handleScanStar}
            onStartDeepIrScan={handleStartDeepIrScan}
            onPutAllInStasis={handlePutAllInStasis}
            onLaunchFlight={handleLaunchFlight}
          />
        )}

        {state.activeScreen === 'flight' && (
          <RelativisticViewport
            state={state}
            onUpdateFlight={handleUpdateFlight}
            onArrive={handleFlightArrive}
            onTriggerIncident={handleTriggerFlightIncident}
            onEnRouteRogueCheck={handleEnRouteRogueCheck}
            onRedirectToRogue={handleRedirectToRogue}
            onDismissRogueAlert={handleDismissRogueAlert}
            onNavigate={(screen) => {
              shipAudio.play('tab');
              setState((prev) => ({ ...prev, activeScreen: screen }));
            }}
          />
        )}

        {state.activeScreen === 'system' && (
          <SystemOrrery
            state={state}
            onSetTimeSpeed={(spd) => {
              shipAudio.play('click');
              setState((prev) => ({ ...prev, systemTimeSpeed: spd }));
            }}
            onExecuteOrbitAdjust={handleExecuteOrbitAdjust}
            onExecuteInterplanetary={handleExecuteInterplanetary}
            onCancelAutopilot={handleCancelAutopilot}
            onToggleAutoWarp={handleToggleAutoWarp}
            onSetControlMode={handleSetControlMode}
            onSetSasMode={handleSetSasMode}
            onSetEngineMode={handleSetEngineMode}
            onSetThrottle={handleSetThrottle}
            onManualAttitude={handleManualAttitude}
            onDismissChecklist={() => {
              shipAudio.play('click');
              setState((prev) => ({
                ...prev,
                checklist: { ...prev.checklist, dismissed: true },
              }));
            }}
            onNavigate={(screen) => {
              shipAudio.play('tab');
              setState((prev) => ({ ...prev, activeScreen: screen }));
            }}
          />
        )}

        {state.activeScreen === 'operations' && (
          <OperationsPanel
            state={state}
            onChangeOrbitRegime={handleChangeOrbitRegime}
            onFireDssProbe={handleFireDssProbe}
            onOrbitalRadarSweep={handleOrbitalRadarSweep}
            onScoutDeployPad={handleScoutDeployPad}
            onAssignSiteDrone={handleAssignSiteDrone}
            onRecallAllBodyDrones={handleRecallAllBodyDrones}
            onEvaFieldSample={handleEvaFieldSample}
            onSetTimeSpeed={(spd) => {
              shipAudio.play('click');
              setState((prev) => ({ ...prev, systemTimeSpeed: spd }));
            }}
            onScanBody={handleScanBody}
            onCertifyAndTransmit={handleCertifyAndTransmit}
            onCertifyChemosynthetic={handleCertifyChemosynthetic}
            onRingHarvest={handleRingHarvest}
            onSurveyLandmark={handleSurveyLandmark}
            onBussardCollect={handleBussardCollect}
            onNavigate={(screen) => {
              shipAudio.play('tab');
              setState((prev) => ({ ...prev, activeScreen: screen }));
            }}
          />
        )}

        {state.activeScreen === 'crew' && (
          <CrewAndStasis
            state={state}
            onToggleGroupStasis={handleToggleGroupStasis}
            onSetAllStasis={handleSetAllStasis}
            onRunMedicalCheckup={handleRunMedicalCheckup}
            onAdjustSynthetic={handleAdjustSynthetic}
            onAutoBalanceSynthetics={handleAutoBalanceSynthetics}
            onNavigate={(screen) => {
              shipAudio.play('tab');
              setState((prev) => ({ ...prev, activeScreen: screen }));
            }}
          />
        )}

        {state.activeScreen === 'engineering' && (
          <ShipEngineering
            state={state}
            onElectrolyzeIce={handleElectrolyzeIce}
            onSmeltOre={handleSmeltOre}
            onRefineRare={handleRefineRare}
            onRepairHull={handleRepairHull}
            onRepairShield={handleRepairShield}
            onRepairSynthetics={handleRepairSynthetics}
            onBuildDrone={handleBuildDrone}
            onBuildProbe={handleBuildProbe}
            onUpgradeModule={handleUpgradeModule}
            onBuildStationSystem={handleBuildStationSystem}
            onStationRefuel={handleStationRefuel}
            onStationOverhaul={handleStationOverhaul}
            onStationSupply={handleStationSupply}
            onJettisonCargo={handleJettisonCargo}
            onNavigate={(screen) => {
              shipAudio.play('tab');
              setState((prev) => ({ ...prev, activeScreen: screen }));
            }}
          />
        )}

        {state.activeScreen === 'archive' && (
          <ArchiveLog state={state} onResetExpedition={handleResetExpedition} />
        )}
      </main>

      {/* Rare Hard-Sci-Fi Incident Modal */}
      {state.activeIncident && (
        <IncidentModal incident={state.activeIncident} onResolve={handleResolveIncident} />
      )}

      {/* Restart Expedition Confirmation Modal */}
      {showResetModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setShowResetModal(false)}
        >
          <div
            className="w-full max-w-md bg-[#0b1018] border border-[#f87171]/80 p-5 flex flex-col gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 border-b border-[#1c273a] pb-3">
              <AlertTriangle className="w-5 h-5 text-[#f87171] shrink-0 mt-0.5" />
              <div>
                <div className="text-[11px] text-[#fca5a5] font-semibold">
                  СБРОС ТЕКУЩЕЙ ЭКСПЕДИЦИИ
                </div>
                <h2 className="text-base font-semibold text-white mt-0.5">
                  Начать экспедицию заново?
                </h2>
              </div>
            </div>

            <div className="text-xs text-[#cbd5e1] font-sans-tech leading-relaxed flex flex-col gap-2.5">
              <p>
                Весь текущий прогресс и автосохранение будут удалены. Корабль <span className="text-white font-semibold">EXODUS-1</span> вернётся на опорную орбиту Земли (Sol, 2950.0) со стартовым экипажем, ресурсами и исправными системами.
              </p>
              <div className="bg-[#06090f] border border-[#182233] p-2.5 grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-[#64748b]">Год Земли: </span>
                  <span className="text-[#e2ecfa] font-semibold">{state.earthYear.toFixed(1)}</span>
                </div>
                <div>
                  <span className="text-[#64748b]">Пройдено: </span>
                  <span className="text-[#38bdf8] font-semibold">{state.stats.totalDistanceLy.toFixed(1)} св.л</span>
                </div>
                <div>
                  <span className="text-[#64748b]">Систем посещено: </span>
                  <span className="text-[#e2ecfa] font-semibold">{state.visitedStarIds.length}</span>
                </div>
                <div>
                  <span className="text-[#64748b]">Открыто миров: </span>
                  <span className="text-[#34d399] font-semibold">{state.stats.worldsCertified}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={() => {
                  shipAudio.play('click');
                  setShowResetModal(false);
                }}
                className="px-3.5 py-1.5 text-xs bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:text-white hover:border-[#475d82] cursor-pointer transition-colors"
              >
                Отмена
              </button>
              <button
                onClick={handleResetExpedition}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[#7f1d1d] border border-[#f87171] text-white hover:bg-[#991b1b] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Начать заново
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
