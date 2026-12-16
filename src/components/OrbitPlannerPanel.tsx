import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Compass,
  Flame,
  Gauge,
  Navigation,
  Orbit,
  Play,
  ShieldAlert,
  Square,
  Zap,
} from 'lucide-react';
import {
  AU_M,
  DAY_SEC,
  buildSystemGravityMap,
  getInSystemEngineSpecs,
  planInterplanetaryTransfer,
  planOrbitAdjustment,
  stateToKeplerElements,
  vNorm,
  type InterplanetaryPlan,
  type OrbitAdjustPlan,
} from '../engine/orbitalPhysics';
import { getParkingOrbitKm } from '../engine/trueScale';
import {
  formatDurationDays,
  getDriveSpecs,
  getShipMassBreakdown,
} from '../state/gameState';
import { shipAudio } from '../engine/sound';
import type {
  EngineMode,
  GameState,
  OrbitalControlMode,
  SasMode,
  StarNode,
  StarSystemData,
} from '../types/game';

export type PlannerTab = 'ORBIT' | 'TRANSFER' | 'MANUAL';

export interface OrbitPlannerPanelProps {
  state: GameState;
  star: StarNode;
  system: StarSystemData;
  selectedBodyId: string;
  activeTab: PlannerTab;
  onChangeTab: (tab: PlannerTab) => void;
  onOrbitPreviewChange?: (plan: OrbitAdjustPlan | null) => void;
  onTransferPreviewChange?: (plan: InterplanetaryPlan | null) => void;
  onExecuteOrbitAdjust: (plan: OrbitAdjustPlan, autoWarp: boolean) => void;
  onExecuteInterplanetary: (plan: InterplanetaryPlan, autoWarp: boolean) => void;
  onCancelAutopilot: () => void;
  onToggleAutoWarp: (autoWarp: boolean) => void;
  onSetControlMode: (mode: OrbitalControlMode) => void;
  onSetSasMode: (sas: SasMode) => void;
  onSetEngineMode: (engine: EngineMode) => void;
  onSetThrottle: (throttle: number) => void;
  onManualAttitude: (dPitchRad: number, dYawRad: number) => void;
}

function formatDv(dvMps: number): string {
  if (!Number.isFinite(dvMps)) return '—';
  if (dvMps >= 1000) return `${(dvMps / 1000).toFixed(2)} км/с`;
  return `${Math.round(dvMps)} м/с`;
}

function formatBurnTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0 с';
  if (sec < 90) return `${Math.max(1, Math.round(sec))} с`;
  if (sec < 3600) return `${(sec / 60).toFixed(1)} мин`;
  return `${(sec / 3600).toFixed(1)} ч`;
}

function formatFuelKg(kg: number): string {
  const t = kg / 1000;
  if (t >= 10) return `${t.toFixed(1)} т`;
  if (t >= 0.1) return `${t.toFixed(2)} т`;
  return `${Math.round(kg)} кг`;
}

function formatAltKm(km: number): string {
  if (!Number.isFinite(km)) return '∞ (гипербола)';
  if (Math.abs(km) >= 1_000_000) return `${(km / 1_000_000).toFixed(2)} млн км`;
  return `${Math.round(km).toLocaleString('ru-RU')} км`;
}

export const OrbitPlannerPanel: React.FC<OrbitPlannerPanelProps> = ({
  state,
  star,
  system,
  selectedBodyId,
  activeTab,
  onChangeTab,
  onOrbitPreviewChange,
  onTransferPreviewChange,
  onExecuteOrbitAdjust,
  onExecuteInterplanetary,
  onCancelAutopilot,
  onToggleAutoWarp,
  onSetControlMode,
  onSetSasMode,
  onSetEngineMode,
  onSetThrottle,
  onManualAttitude,
}) => {
  const gravMap = useMemo(() => buildSystemGravityMap(star, system), [star, system]);
  const driveSpecs = useMemo(() => getDriveSpecs(state), [state]);
  const mass = useMemo(() => getShipMassBreakdown(state), [state]);
  const orbital = state.orbital;
  const parentInfo = orbital ? gravMap.get(orbital.parentId) : undefined;
  const targetInfo = gravMap.get(selectedBodyId);

  const isSurface = state.orbitRegime === 'SURFACE';
  const orbitBusy = state.activeTasks.some((t) => t.slot === 'ORBIT');

  // Current orbital Keplerian elements
  const currentEl = useMemo(() => {
    if (!orbital || !parentInfo) return null;
    return stateToKeplerElements(orbital.r, orbital.v, parentInfo.mu, parentInfo.radiusM);
  }, [orbital, parentInfo]);

  // Mode A state
  const parentRadiusKm = parentInfo ? parentInfo.radiusM / 1000 : 6371;
  const minAltKm = Math.max(20, Math.round(parentRadiusKm * 0.05));
  const maxAltKm =
    parentInfo && Number.isFinite(parentInfo.rSoi)
      ? Math.max(minAltKm + 200, Math.round((parentInfo.rSoi * 0.65 - parentInfo.radiusM) / 1000))
      : Math.round((4 * AU_M) / 1000);

  const [peKm, setPeKm] = useState<number>(Math.round(parentRadiusKm * 1.4));
  const [apKm, setApKm] = useState<number>(Math.round(parentRadiusKm * 2.2));
  const [incDeg, setIncDeg] = useState<number>(0);
  const [engineModeA, setEngineModeA] = useState<EngineMode>(orbital?.engineMode ?? 'LIQUID');

  // Mode B state
  const [aggressiveness, setAggressiveness] = useState<number>(0.35);
  const [capturePeKm, setCapturePeKm] = useState<number>(1200);
  const [captureIncDeg, setCaptureIncDeg] = useState<number>(0);
  const [engineModeB, setEngineModeB] = useState<EngineMode>(orbital?.engineMode ?? 'LIQUID');
  const [autoWarp, setAutoWarp] = useState<boolean>(true);

  // Sync Mode A defaults when parent body changes
  useEffect(() => {
    if (!parentInfo) return;
    const lowKm = Math.max(
      minAltKm,
      Math.round(getParkingOrbitKm(parentInfo.body, parentRadiusKm, 'LOW_ORBIT') - parentRadiusKm)
    );
    const highKm = Math.min(
      maxAltKm,
      Math.max(lowKm, Math.round(getParkingOrbitKm(parentInfo.body, parentRadiusKm, 'HIGH_ORBIT') - parentRadiusKm))
    );
    setPeKm(highKm);
    setApKm(highKm);
    setIncDeg(currentEl ? Math.min(90, Math.round((currentEl.iRad * 180) / Math.PI)) : 0);
  }, [parentInfo?.id]);

  // Sync Mode B capture Pe default when selected target changes
  useEffect(() => {
    if (!targetInfo) return;
    const rKm = targetInfo.radiusM / 1000;
    const defParkKm = Math.max(
      40,
      Math.round(getParkingOrbitKm(targetInfo.body, rKm, 'HIGH_ORBIT') - rKm)
    );
    setCapturePeKm(defParkKm);
  }, [targetInfo?.id]);

  const planA = useMemo(() => {
    if (!orbital || isSurface) return null;
    return planOrbitAdjustment(
      orbital,
      peKm,
      Math.max(peKm, apKm),
      incDeg,
      engineModeA,
      state.systemDay,
      star,
      gravMap,
      driveSpecs,
      state.modules,
      mass,
      driveSpecs.ionFuelMult ?? 1.0
    );
  }, [
    orbital,
    isSurface,
    peKm,
    apKm,
    incDeg,
    engineModeA,
    state.systemDay,
    star,
    gravMap,
    driveSpecs,
    state.modules,
    mass,
  ]);

  const planB = useMemo(() => {
    if (!orbital || isSurface || !targetInfo || targetInfo.id === orbital.parentId) return null;
    return planInterplanetaryTransfer(
      orbital,
      targetInfo.id,
      aggressiveness,
      capturePeKm,
      captureIncDeg,
      engineModeB,
      state.systemDay,
      star,
      system,
      gravMap,
      driveSpecs,
      state.modules,
      mass,
      driveSpecs.ionFuelMult ?? 1.0
    );
  }, [
    orbital,
    isSurface,
    targetInfo,
    aggressiveness,
    capturePeKm,
    captureIncDeg,
    engineModeB,
    state.systemDay,
    star,
    system,
    gravMap,
    driveSpecs,
    state.modules,
    mass,
  ]);

  // Feed live maneuver preview back to TacticalOrbitMap
  useEffect(() => {
    onOrbitPreviewChange?.(activeTab === 'ORBIT' ? planA : null);
    onTransferPreviewChange?.(activeTab === 'TRANSFER' ? planB : null);
  }, [activeTab, planA, planB, onOrbitPreviewChange, onTransferPreviewChange]);

  const engSpecsCur = useMemo(
    () =>
      getInSystemEngineSpecs(
        orbital?.engineMode ?? 'LIQUID',
        driveSpecs,
        state.modules,
        mass,
        driveSpecs.ionFuelMult ?? 1.0
      ),
    [orbital?.engineMode, driveSpecs, state.modules, mass]
  );

  if (!orbital || !parentInfo) return null;

  const tgtRadiusKm = targetInfo ? targetInfo.radiusM / 1000 : 6371;
  const capMinKm = Math.max(30, Math.round(tgtRadiusKm * 0.08));
  const capMaxKm =
    targetInfo && Number.isFinite(targetInfo.rSoi)
      ? Math.max(capMinKm + 100, Math.round((targetInfo.rSoi * 0.6 - targetInfo.radiusM) / 1000))
      : 500_000;

  const lowAltPresetKm = Math.max(
    minAltKm,
    Math.round(getParkingOrbitKm(parentInfo.body, parentRadiusKm, 'LOW_ORBIT') - parentRadiusKm)
  );
  const highAltPresetKm = Math.min(
    maxAltKm,
    Math.max(lowAltPresetKm, Math.round(getParkingOrbitKm(parentInfo.body, parentRadiusKm, 'HIGH_ORBIT') - parentRadiusKm))
  );

  const apActive = orbital.autopilot;
  const fuelAvailA = engineModeA === 'LIQUID' ? state.resources.lh2Lox * 1000 : state.resources.ionFuel * 1000;
  const enoughFuelA = planA ? fuelAvailA >= planA.fuelKg : false;

  const fuelAvailB = engineModeB === 'LIQUID' ? state.resources.lh2Lox * 1000 : state.resources.ionFuel * 1000;
  const enoughFuelB = planB ? fuelAvailB >= planB.totalFuelKg : false;

  const altCurKm = Math.max(0, vNorm(orbital.r) - parentInfo.radiusM) / 1000;
  const velCurKms = vNorm(orbital.v) / 1000;
  const curIncDeg = currentEl ? (currentEl.iRad * 180) / Math.PI : 0;

  return (
    <div className="bg-[#0b1018] border border-[#1c273a] flex flex-col">
      {/* Header + 3-Tab Switcher */}
      <div className="bg-[#080d16] border-b border-[#1c273a] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <Orbit className="w-4 h-4 text-[#38bdf8]" />
          <span className="font-semibold text-[#e2ecfa]">БАЛЛИСТИКА И УПРАВЛЕНИЕ</span>
          <span className="text-[11px] text-[#7c8ea6]">
            · SOI: <span className="text-[#34d399] font-medium">{parentInfo.name}</span>
          </span>
        </div>

        <div className="flex border border-[#1c273a] bg-[#04060a]">
          <button
            onClick={() => {
              shipAudio.play('click');
              onChangeTab('ORBIT');
            }}
            className={`px-2.5 py-1 text-[11px] cursor-pointer whitespace-nowrap ${
              activeTab === 'ORBIT'
                ? 'bg-[#0e263d] text-[#7dd3fc] font-semibold'
                : 'text-[#7c8ea6] hover:text-white'
            }`}
          >
            А: Орбита
          </button>
          <button
            onClick={() => {
              shipAudio.play('click');
              onChangeTab('TRANSFER');
            }}
            className={`px-2.5 py-1 text-[11px] border-x border-[#1c273a] cursor-pointer whitespace-nowrap ${
              activeTab === 'TRANSFER'
                ? 'bg-[#0e263d] text-[#fde68a] font-semibold'
                : 'text-[#7c8ea6] hover:text-white'
            }`}
          >
            Б: Межплан. перелёт
          </button>
          <button
            onClick={() => {
              shipAudio.play('click');
              onChangeTab('MANUAL');
            }}
            className={`px-2.5 py-1 text-[11px] cursor-pointer whitespace-nowrap ${
              activeTab === 'MANUAL'
                ? 'bg-[#09291f] text-[#a7f3d0] font-semibold'
                : 'text-[#7c8ea6] hover:text-white'
            }`}
          >
            Ручной полёт
          </button>
        </div>
      </div>

      {/* Active Autopilot Banner */}
      {apActive && (
        <div className="bg-[#091a2c] border-b border-[#38bdf8]/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex items-center gap-2 text-[#bae6fd] font-semibold">
              <Navigation className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
              <span className="truncate">{apActive.statusLabel}</span>
            </div>
            <div className="text-[11px] text-[#7dd3fc] flex flex-wrap gap-x-3 gap-y-0.5">
              <span>Δv ост.: {formatDv(apActive.remainingDvMps)}</span>
              <span>Двигатель: {apActive.engineMode === 'LIQUID' ? 'ЖРД' : 'ИОН'}</span>
              {apActive.nextBurnDay > state.systemDay && (
                <span>До импульса: {formatDurationDays(apActive.nextBurnDay - state.systemDay)}</span>
              )}
              {apActive.kind === 'INTERPLANETARY' && apActive.arrivalDay > state.systemDay && (
                <span>Прибытие через: {formatDurationDays(apActive.arrivalDay - state.systemDay)}</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#cbd5e1] cursor-pointer px-2 py-1 bg-[#04060a] border border-[#1c273a]">
              <input
                type="checkbox"
                checked={apActive.autoWarp}
                onChange={(e) => onToggleAutoWarp(e.target.checked)}
                className="accent-[#38bdf8]"
              />
              Авто-варп
            </label>
            <button
              onClick={() => {
                shipAudio.play('click');
                onCancelAutopilot();
              }}
              className="px-2.5 py-1 text-[11px] font-semibold bg-[#2a1212] border border-[#f87171]/70 text-[#fca5a5] hover:bg-[#3d1818] cursor-pointer whitespace-nowrap"
            >
              Перехватить / Отмена
            </button>
          </div>
        </div>
      )}

      {isSurface && (
        <div className="bg-[#231507] border-b border-[#f59e0b]/60 px-3.5 py-2 text-xs text-[#fde68a] flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[#f59e0b] shrink-0" />
          <span>Корабль на поверхности. Поднимитесь на орбиту в [4] ОПЕРАЦИИ для орбитальных манёвров.</span>
        </div>
      )}

      <div className="p-3.5 flex flex-col gap-3 text-xs">
        {/* Live Orbital Elements Strip (always visible) */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 bg-[#04060a] border border-[#182233] p-2">
          <div>
            <div className="text-[9.5px] text-[#64748b]">ВЫСОТА H</div>
            <div className="text-[#e2ecfa] font-mono">{formatAltKm(altCurKm)}</div>
          </div>
          <div>
            <div className="text-[9.5px] text-[#64748b]">СКОРОСТЬ</div>
            <div className="text-[#7dd3fc] font-mono">{velCurKms.toFixed(2)} км/с</div>
          </div>
          <div>
            <div className="text-[9.5px] text-[#64748b]">ПЕРИЦЕНТР Pe</div>
            <div className="text-[#34d399] font-mono">
              {currentEl ? formatAltKm(currentEl.altPeKm) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9.5px] text-[#64748b]">АПОЦЕНТР Ap</div>
            <div className="text-[#38bdf8] font-mono">
              {currentEl ? formatAltKm(currentEl.altApKm) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[9.5px] text-[#64748b]">ЭКСЦ. (e)</div>
            <div className="text-[#cbd5e1] font-mono">{currentEl ? currentEl.e.toFixed(3) : '—'}</div>
          </div>
          <div>
            <div className="text-[9.5px] text-[#64748b]">НАКЛ. (Inc)</div>
            <div className={curIncDeg >= 55 ? 'text-[#34d399] font-mono font-semibold' : 'text-[#cbd5e1] font-mono'}>
              {curIncDeg.toFixed(1)}°{curIncDeg >= 55 ? ' ★' : ''}
            </div>
          </div>
        </div>

        {/* MODE A: CURRENT ORBIT ADJUSTMENT */}
        {activeTab === 'ORBIT' && (
          <div className="flex flex-col gap-2.5">
            {/* Pe & Ap sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-[#06090f] border border-[#182233] p-2.5 flex flex-col gap-1.5">
                <div className="flex justify-between items-center">
                  <span className="text-[11px] text-[#8ba0bc]">Перицентр Pe (км)</span>
                  <input
                    type="number"
                    min={minAltKm}
                    max={maxAltKm}
                    value={peKm}
                    onChange={(e) => {
                      const val = Math.max(minAltKm, Math.min(maxAltKm, Number(e.target.value) || minAltKm));
                      setPeKm(val);
                      if (apKm < val) setApKm(val);
                    }}
                    className="w-24 bg-[#04060a] border border-[#1c273a] px-1.5 py-0.5 text-right font-mono text-[#34d399] text-xs"
                  />
                </div>
                <input
                  type="range"
                  min={minAltKm}
                  max={maxAltKm}
                  step={Math.max(10, Math.round((maxAltKm - minAltKm) / 180))}
                  value={peKm}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setPeKm(val);
                    if (apKm < val) setApKm(val);
                  }}
                  className="w-full accent-[#34d399] cursor-pointer"
                />
                <div className="flex gap-1">
                  <button
                    onClick={() => {
                      setPeKm(lowAltPresetKm);
                      setApKm(lowAltPresetKm);
                    }}
                    className="px-1.5 py-0.5 text-[10px] bg-[#0b1018] border border-[#1c273a] text-[#94a3b8] hover:text-white cursor-pointer"
                  >
                    Низкая ({lowAltPresetKm})
                  </button>
                  <button
                    onClick={() => {
                      setPeKm(highAltPresetKm);
                      setApKm(highAltPresetKm);
                    }}
                    className="px-1.5 py-0.5 text-[10px] bg-[#0b1018] border border-[#1c273a] text-[#94a3b8] hover:text-white cursor-pointer"
                  >
                    Высокая ({highAltPresetKm})
                  </button>
                </div>
              </div>

              <div className="bg-[#06090f] border border-[#182233] p-2.5 flex flex-col gap-1.5">
                <div className="flex justify-between items-center">
                  <span className="text-[11px] text-[#8ba0bc]">Апоцентр Ap (км)</span>
                  <input
                    type="number"
                    min={peKm}
                    max={maxAltKm}
                    value={apKm}
                    onChange={(e) => setApKm(Math.max(peKm, Math.min(maxAltKm, Number(e.target.value) || peKm)))}
                    className="w-24 bg-[#04060a] border border-[#1c273a] px-1.5 py-0.5 text-right font-mono text-[#38bdf8] text-xs"
                  />
                </div>
                <input
                  type="range"
                  min={peKm}
                  max={maxAltKm}
                  step={Math.max(10, Math.round((maxAltKm - minAltKm) / 180))}
                  value={apKm}
                  onChange={(e) => setApKm(Number(e.target.value))}
                  className="w-full accent-[#38bdf8] cursor-pointer"
                />
                <div className="flex gap-1">
                  <button
                    onClick={() => setApKm(peKm)}
                    className="px-1.5 py-0.5 text-[10px] bg-[#0b1018] border border-[#1c273a] text-[#7dd3fc] hover:text-white cursor-pointer"
                  >
                    Скруглить (Ap = Pe)
                  </button>
                  <button
                    onClick={() => setApKm(Math.min(maxAltKm, Math.round(peKm * 2.8)))}
                    className="px-1.5 py-0.5 text-[10px] bg-[#0b1018] border border-[#1c273a] text-[#94a3b8] hover:text-white cursor-pointer"
                  >
                    Эллипс 2.8×
                  </button>
                </div>
              </div>
            </div>

            {/* Inclination & Engine selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-[#06090f] border border-[#182233] p-2.5 flex flex-col gap-1.5">
                <div className="flex justify-between items-center">
                  <span className="text-[11px] text-[#8ba0bc]">
                    Наклонение Inc ({incDeg}°)
                    {incDeg >= 55 && (
                      <span className="text-[#34d399] ml-1.5 font-semibold">+45% скан</span>
                    )}
                  </span>
                  <div className="flex gap-1">
                    {[0, 45, 90].map((deg) => (
                      <button
                        key={deg}
                        onClick={() => setIncDeg(deg)}
                        className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                          incDeg === deg
                            ? 'bg-[#0e263d] border-[#38bdf8] text-white'
                            : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8]'
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={90}
                  step={1}
                  value={incDeg}
                  onChange={(e) => setIncDeg(Number(e.target.value))}
                  className="w-full accent-[#a855f7] cursor-pointer"
                />
              </div>

              <div className="bg-[#06090f] border border-[#182233] p-2.5 flex flex-col justify-between gap-1.5">
                <div className="text-[11px] text-[#8ba0bc]">Двигательная установка</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => setEngineModeA('LIQUID')}
                    className={`py-1.5 px-2 border text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      engineModeA === 'LIQUID'
                        ? 'bg-[#2a1707] border-[#f59e0b] text-[#fde68a] font-semibold'
                        : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8]'
                    }`}
                  >
                    <Flame className="w-3.5 h-3.5 text-[#f59e0b]" />
                    ЖРД (быстро)
                  </button>
                  <button
                    onClick={() => setEngineModeA('ION')}
                    className={`py-1.5 px-2 border text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      engineModeA === 'ION'
                        ? 'bg-[#082238] border-[#38bdf8] text-[#bae6fd] font-semibold'
                        : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8]'
                    }`}
                  >
                    <Zap className="w-3.5 h-3.5 text-[#38bdf8]" />
                    ИОН (эконом)
                  </button>
                </div>
              </div>
            </div>

            {/* Burn Telemetry Summary & Execute Button */}
            {planA && (
              <div className="bg-[#04060a] border border-[#1c273a] p-2.5 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                  <span>
                    <span className="text-[#64748b]">Δv: </span>
                    <span className="text-[#fde68a] font-semibold font-mono">{formatDv(planA.totalDvMps)}</span>
                  </span>
                  <span>
                    <span className="text-[#64748b]">Прожиг: </span>
                    <span className="text-[#e2ecfa] font-mono">{formatBurnTime(planA.burnDurationSec)}</span>
                  </span>
                  <span>
                    <span className="text-[#64748b]">Расход: </span>
                    <span
                      className={
                        enoughFuelA
                          ? engineModeA === 'LIQUID'
                            ? 'text-[#f59e0b] font-mono'
                            : 'text-[#38bdf8] font-mono'
                          : 'text-[#f87171] font-semibold font-mono'
                      }
                    >
                      -{formatFuelKg(planA.fuelKg)} {engineModeA === 'LIQUID' ? 'LH2/LOX' : 'ION'}
                    </span>
                  </span>
                  {planA.nodeTimeSec > 5 && (
                    <span>
                      <span className="text-[#64748b]">До узла: </span>
                      <span className="text-[#7dd3fc] font-mono">{formatDurationDays(planA.nodeTimeSec / DAY_SEC)}</span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1 text-[11px] text-[#94a3b8] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoWarp}
                      onChange={(e) => setAutoWarp(e.target.checked)}
                      className="accent-[#38bdf8]"
                    />
                    Авто-варп
                  </label>
                  <button
                    onClick={() => onExecuteOrbitAdjust(planA, autoWarp)}
                    disabled={
                      isSurface ||
                      orbitBusy ||
                      Boolean(state.interstellarFlight) ||
                      !planA.valid ||
                      !enoughFuelA ||
                      planA.totalDvMps < 1
                    }
                    className="px-3 py-1.5 text-xs font-semibold bg-[#0e263d] border border-[#38bdf8] text-[#e0f2fe] hover:bg-[#153655] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5 text-[#38bdf8]" />
                    {!enoughFuelA
                      ? 'Недостаточно топлива'
                      : planA.totalDvMps < 1
                        ? 'Орбита уже задана'
                        : 'Автопилот: выполнить'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* MODE B: INTERPLANETARY TRANSFER PLANNER */}
        {activeTab === 'TRANSFER' && (
          <div className="flex flex-col gap-2.5">
            {!targetInfo || targetInfo.id === orbital.parentId ? (
              <div className="bg-[#06090f] border border-[#182233] p-3 text-xs text-[#94a3b8]">
                Выберите целевую планету, спутник или звезду на карте орбит или в списке тел системы, чтобы рассчитать перелётную гиперболу и точку перехвата.
              </div>
            ) : (
              <>
                <div className="bg-[#06090f] border border-[#182233] p-2.5 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="text-[#7c8ea6]">Маршрут: </span>
                      <span className="text-[#e2ecfa] font-semibold">{parentInfo.name}</span>
                      <span className="text-[#38bdf8] mx-1.5">→</span>
                      <span className="text-[#fde68a] font-semibold">{targetInfo.name}</span>
                      {planB?.viaParentPlanetName && (
                        <span className="text-[11px] text-[#7dd3fc] ml-2">
                          (через SOI {planB.viaParentPlanetName})
                        </span>
                      )}
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => setEngineModeB('LIQUID')}
                        className={`px-2 py-1 border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                          engineModeB === 'LIQUID'
                            ? 'bg-[#2a1707] border-[#f59e0b] text-[#fde68a] font-semibold'
                            : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8]'
                        }`}
                      >
                        <Flame className="w-3 h-3 text-[#f59e0b]" /> ЖРД
                      </button>
                      <button
                        onClick={() => setEngineModeB('ION')}
                        className={`px-2 py-1 border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                          engineModeB === 'ION'
                            ? 'bg-[#082238] border-[#38bdf8] text-[#bae6fd] font-semibold'
                            : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8]'
                        }`}
                      >
                        <Zap className="w-3 h-3 text-[#38bdf8]" /> ИОН
                      </button>
                    </div>
                  </div>

                  {/* Trajectory Aggressiveness Slider */}
                  <div className="flex flex-col gap-1 pt-1 border-t border-[#141d2c]">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#8ba0bc]">
                        Агрессивность траектории:{' '}
                        <span className="text-[#e2ecfa] font-semibold">
                          {aggressiveness < 0.15
                            ? 'Гомановское окно (мин. Δv)'
                            : aggressiveness > 0.8
                              ? 'Быстрый старт (высокая Δv)'
                              : `Ускоренный перелёт (${Math.round(aggressiveness * 100)}%)`}
                        </span>
                      </span>
                      <span className="text-[#64748b]">0% Гоман ↔ 100% Без ожидания</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(aggressiveness * 100)}
                      onChange={(e) => setAggressiveness(Number(e.target.value) / 100)}
                      className="w-full accent-[#f59e0b] cursor-pointer"
                    />
                  </div>

                  {/* Capture Pe & Inclination */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="flex flex-col gap-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#8ba0bc]">Орбита захвата Pe</span>
                        <span className="text-[#34d399] font-mono">{capturePeKm.toLocaleString('ru-RU')} км</span>
                      </div>
                      <input
                        type="range"
                        min={capMinKm}
                        max={capMaxKm}
                        step={Math.max(10, Math.round((capMaxKm - capMinKm) / 100))}
                        value={Math.min(capMaxKm, Math.max(capMinKm, capturePeKm))}
                        onChange={(e) => setCapturePeKm(Number(e.target.value))}
                        className="w-full accent-[#34d399] cursor-pointer"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#8ba0bc]">Наклонение захвата</span>
                        <span className="text-[#c084fc] font-mono">
                          {captureIncDeg}°{captureIncDeg >= 55 ? ' (полярн. +45% скан)' : ''}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={90}
                        value={captureIncDeg}
                        onChange={(e) => setCaptureIncDeg(Number(e.target.value))}
                        className="w-full accent-[#a855f7] cursor-pointer"
                      />
                    </div>
                  </div>
                </div>

                {/* Lambert Solution Telemetry & Launch Button */}
                {planB && (
                  <div className="bg-[#04060a] border border-[#1c273a] p-2.5 flex flex-col gap-2.5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                      <div>
                        <div className="text-[9.5px] text-[#64748b]">ОЖИДАНИЕ ОКНА</div>
                        <div className="text-[#e2ecfa] font-mono">
                          {planB.waitDays < 0.05 ? 'Сразу' : formatDurationDays(planB.waitDays)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9.5px] text-[#64748b]">ВРЕМЯ В ПУТИ</div>
                        <div className="text-[#7dd3fc] font-mono font-semibold">
                          {formatDurationDays(planB.tofDays)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9.5px] text-[#64748b]">Δv ОТЛЁТ + ЗАХВАТ</div>
                        <div className="text-[#fde68a] font-mono">
                          {formatDv(planB.dvDepartMps)} + {formatDv(planB.dvCaptureMps)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9.5px] text-[#64748b]">ТОПЛИВО (ЦИОЛК.)</div>
                        <div
                          className={
                            enoughFuelB
                              ? engineModeB === 'LIQUID'
                                ? 'text-[#f59e0b] font-mono font-semibold'
                                : 'text-[#38bdf8] font-mono font-semibold'
                              : 'text-[#f87171] font-mono font-semibold'
                          }
                        >
                          -{formatFuelKg(planB.totalFuelKg)} {engineModeB === 'LIQUID' ? 'LH2/LOX' : 'ION'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#141d2c] pt-2">
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[#94a3b8] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoWarp}
                          onChange={(e) => setAutoWarp(e.target.checked)}
                          className="accent-[#38bdf8]"
                        />
                        Авто-варп на перелёте (тормозит у цели)
                      </label>

                      <button
                        onClick={() => onExecuteInterplanetary(planB, autoWarp)}
                        disabled={
                          isSurface ||
                          orbitBusy ||
                          Boolean(state.interstellarFlight) ||
                          !planB.valid ||
                          !enoughFuelB
                        }
                        className="px-3.5 py-1.5 text-xs font-semibold bg-[#1c1306] border border-[#f59e0b] text-[#fde68a] hover:bg-[#2a1c08] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Navigation className="w-3.5 h-3.5 text-[#f59e0b]" />
                        {!enoughFuelB
                          ? 'Недостаточно топлива'
                          : 'Запустить автопилот перелёта'}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* MODE C: FULL MANUAL FLIGHT & SAS */}
        {activeTab === 'MANUAL' && (
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#06090f] border border-[#182233] p-2.5">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-[#34d399]" />
                <div>
                  <div className="text-xs font-semibold text-[#e2ecfa]">
                    Режим: {orbital.controlMode === 'MANUAL' ? 'РУЧНОЕ ПИЛОТИРОВАНИЕ' : 'АВТОПИЛОТ'}
                  </div>
                  <div className="text-[10.5px] text-[#7c8ea6]">
                    Макс. тяга: {(engSpecsCur.maxAccelMps2 / 9.80665).toFixed(2)} g ({engSpecsCur.maxAccelMps2.toFixed(1)} м/с²) · I_sp {(engSpecsCur.veMps / 1000).toFixed(0)} км/с
                  </div>
                </div>
              </div>

              <button
                onClick={() => {
                  shipAudio.play('click');
                  if (orbital.controlMode === 'MANUAL') {
                    onSetThrottle(0);
                    onSetControlMode('AUTOPILOT');
                  } else {
                    onSetControlMode('MANUAL');
                  }
                }}
                disabled={isSurface}
                className={`px-3 py-1.5 text-xs font-semibold border cursor-pointer disabled:opacity-40 ${
                  orbital.controlMode === 'MANUAL'
                    ? 'bg-[#09291f] border-[#34d399] text-[#a7f3d0]'
                    : 'bg-[#1c1306] border-[#f59e0b] text-[#fde68a] hover:bg-[#2a1c08]'
                }`}
              >
                {orbital.controlMode === 'MANUAL' ? 'Ручной контроль активен' : 'Перехват управления'}
              </button>
            </div>

            {/* SAS Attitude Hold Matrix */}
            <div className="bg-[#06090f] border border-[#182233] p-2.5 flex flex-col gap-2">
              <div className="flex justify-between items-center text-[11px]">
                <span className="text-[#8ba0bc] inline-flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-[#38bdf8]" />
                  Стабилизация ориентации (SAS)
                </span>
                <span className="text-[#64748b] font-mono">Клавиши W/S/A/D в визоре</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    ['PROGRADE', 'PROGRADE ◯'],
                    ['RETROGRADE', 'RETRO ⊗'],
                    ['NORMAL', 'NORMAL △'],
                    ['ANTI_NORMAL', 'ANTI-NRM ▽'],
                    ['RADIAL_IN', 'RADIAL IN'],
                    ['RADIAL_OUT', 'RADIAL OUT'],
                    ['TARGET', 'К ЦЕЛИ ◇'],
                    ['FREE', 'СВОБОДНО'],
                  ] as const
                ).map(([sas, label]) => (
                  <button
                    key={sas}
                    onClick={() => {
                      shipAudio.play('click');
                      if (orbital.controlMode !== 'MANUAL') onSetControlMode('MANUAL');
                      onSetSasMode(sas);
                    }}
                    disabled={isSurface}
                    className={`py-1.5 px-2 text-[10.5px] font-mono border cursor-pointer disabled:opacity-40 ${
                      orbital.sasMode === sas
                        ? 'bg-[#0e263d] border-[#38bdf8] text-[#e0f2fe] font-semibold'
                        : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8] hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Engine Mode + Throttle + Pitch/Yaw Nudge */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-8 bg-[#06090f] border border-[#182233] p-2.5 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => {
                        shipAudio.play('click');
                        onSetEngineMode('LIQUID');
                      }}
                      className={`px-2.5 py-1 border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                        orbital.engineMode === 'LIQUID'
                          ? 'bg-[#2a1707] border-[#f59e0b] text-[#fde68a] font-semibold'
                          : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8]'
                      }`}
                    >
                      <Flame className="w-3 h-3 text-[#f59e0b]" /> ЖРД
                    </button>
                    <button
                      onClick={() => {
                        shipAudio.play('click');
                        onSetEngineMode('ION');
                      }}
                      className={`px-2.5 py-1 border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                        orbital.engineMode === 'ION'
                          ? 'bg-[#082238] border-[#38bdf8] text-[#bae6fd] font-semibold'
                          : 'bg-[#04060a] border-[#1c273a] text-[#94a3b8]'
                      }`}
                    >
                      <Zap className="w-3 h-3 text-[#38bdf8]" /> ИОН
                    </button>
                  </div>

                  <span className="font-mono text-sm font-bold text-[#fde68a]">
                    ТЯГА {Math.round(orbital.throttle * 100)}%
                  </span>
                </div>

                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(orbital.throttle * 100)}
                  disabled={isSurface}
                  onChange={(e) => {
                    if (orbital.controlMode !== 'MANUAL') onSetControlMode('MANUAL');
                    onSetThrottle(Number(e.target.value) / 100);
                  }}
                  className="w-full accent-[#f59e0b] cursor-pointer"
                />

                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => {
                      shipAudio.play('click');
                      onSetThrottle(0);
                    }}
                    className="px-2.5 py-1 bg-[#2a1212] border border-[#f87171]/70 text-[#fca5a5] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Square className="w-3 h-3" /> СТОП (X)
                  </button>
                  {[0.25, 0.5, 1.0].map((val) => (
                    <button
                      key={val}
                      disabled={isSurface}
                      onClick={() => {
                        shipAudio.play('burn');
                        if (orbital.controlMode !== 'MANUAL') onSetControlMode('MANUAL');
                        onSetThrottle(val);
                      }}
                      className="px-2.5 py-1 bg-[#04060a] border border-[#1c273a] text-[#cbd5e1] hover:border-[#f59e0b] text-[11px] font-mono cursor-pointer disabled:opacity-40"
                    >
                      {Math.round(val * 100)}%
                    </button>
                  ))}
                  {state.systemTimeSpeed > 1 / 24 && (
                    <span className="text-[10px] text-[#f59e0b] self-center ml-auto">
                      Совет: для точного прожига включите «1 с/с» или «1 мин/с»
                    </span>
                  )}
                </div>
              </div>

              {/* Manual Pitch / Yaw Steering Pad */}
              <div className="sm:col-span-4 bg-[#06090f] border border-[#182233] p-2.5 flex flex-col items-center justify-center gap-1">
                <div className="text-[10px] text-[#7c8ea6] mb-0.5">ПОВОРОТ НОСА (FREE)</div>
                <button
                  disabled={isSurface}
                  onClick={() => onManualAttitude(0.1, 0)}
                  className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#cbd5e1] hover:border-[#38bdf8] cursor-pointer disabled:opacity-40"
                  title="Тангаж вверх (W)"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <div className="flex items-center gap-1">
                  <button
                    disabled={isSurface}
                    onClick={() => onManualAttitude(0, -0.1)}
                    className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#cbd5e1] hover:border-[#38bdf8] cursor-pointer disabled:opacity-40"
                    title="Рыскание влево (A)"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    disabled={isSurface}
                    onClick={() => onManualAttitude(-0.1, 0)}
                    className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#cbd5e1] hover:border-[#38bdf8] cursor-pointer disabled:opacity-40"
                    title="Тангаж вниз (S)"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    disabled={isSurface}
                    onClick={() => onManualAttitude(0, 0.1)}
                    className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#cbd5e1] hover:border-[#38bdf8] cursor-pointer disabled:opacity-40"
                    title="Рыскание вправо (D)"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
