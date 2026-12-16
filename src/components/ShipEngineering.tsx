import React from 'react';
import {
  Droplets,
  Flame,
  Cpu,
  Wrench,
  Shield,
  ArrowUpCircle,
  Zap,
  Users,
  Scale,
  Trash2,
  Building2,
  Fuel,
  PackagePlus,
  ShieldCheck,
  Lock,
} from 'lucide-react';
import {
  MODULE_DEFINITIONS,
  STATION_SYSTEM_DEFINITIONS,
  formatDurationDays,
  getCrewBonuses,
  getDroneLimits,
  getEffectiveUpgradeCostMult,
  getOperationDurations,
  getReactorPowerMw,
  getShipMassBreakdown,
  getSyntheticBonuses,
  getTankCapacities,
  isDockedAtEarthStation,
} from '../state/gameState';
import { getSectorStars } from '../engine/galaxyGen';
import type { GameState, ModuleKey, ScreenId, StationSystemKey } from '../types/game';

interface ShipEngineeringProps {
  state: GameState;
  onElectrolyzeIce: (amountIce: number) => void;
  onSmeltOre: (amountOre: number) => void;
  onRefineRare: (amountRare: number) => void;
  onRepairHull: () => void;
  onRepairShield: () => void;
  onRepairSynthetics: (count: number) => void;
  onBuildDrone: (kind: 'SKIMMER' | 'DRILL') => void;
  onBuildProbe: (count: number) => void;
  onUpgradeModule: (key: ModuleKey) => void;
  onBuildStationSystem: (key: StationSystemKey) => void;
  onStationRefuel: () => void;
  onStationOverhaul: () => void;
  onStationSupply: () => void;
  onJettisonCargo: (resource: 'ice' | 'ore' | 'rare' | 'iso' | 'alloys' | 'electronics', amount: number) => void;
  onNavigate: (screen: ScreenId) => void;
}

export const ShipEngineering: React.FC<ShipEngineeringProps> = ({
  state,
  onElectrolyzeIce,
  onSmeltOre,
  onRefineRare,
  onRepairHull,
  onRepairShield,
  onRepairSynthetics,
  onBuildDrone,
  onBuildProbe,
  onUpgradeModule,
  onBuildStationSystem,
  onStationRefuel,
  onStationOverhaul,
  onStationSupply,
  onJettisonCargo,
  onNavigate,
}) => {
  const caps = getTankCapacities(state.modules.tanks);
  const limits = getDroneLimits(state.modules.droneFactory);
  const reactorMw = getReactorPowerMw(state.modules.reactor);
  const synBonus = getSyntheticBonuses(state.syntheticAllocation);
  const crewBonus = getCrewBonuses(state.crew);
  const mass = getShipMassBreakdown(state);
  const durs = getOperationDurations(state);
  const atEarth = isDockedAtEarthStation(state);
  const effectiveUpgradeCostMult = getEffectiveUpgradeCostMult(state);
  const currentStar = getSectorStars().find((s) => s.id === state.currentStarId);

  const factoryTask = state.activeTasks.find((t) => t.slot === 'FACTORY');
  const repairTask = state.activeTasks.find((t) => t.slot === 'REPAIR');
  const upgradeTask = state.activeTasks.find((t) => t.slot === 'UPGRADE');
  const inFlight = Boolean(state.interstellarFlight);

  const factoryMult = Number((limits.factoryEff * synBonus.factorySpeedMult * (atEarth ? 1.5 : 1)).toFixed(2));
  const iceToLoxRatio = Number(Math.min(1.35, 0.72 * Math.sqrt(limits.factoryEff * synBonus.factorySpeedMult)).toFixed(2));
  const oreToAlloyRatio = Number(Math.min(0.95, 0.45 * Math.sqrt(limits.factoryEff * synBonus.factorySpeedMult)).toFixed(2));
  const oreToLoxRatio = 0.14;
  const rareToElecRatio = Number(Math.min(0.9, 0.42 * Math.sqrt(limits.factoryEff * synBonus.factorySpeedMult)).toFixed(2));

  const damagedSynths = state.syntheticsTotal - state.syntheticsWorking;
  const needsRefuel = state.resources.lh2Lox < caps.lh2Cap - 1 || state.resources.ionFuel < caps.ionCap - 1;
  const needsOverhaul = state.hullPct < 100 || state.shieldPct < 100 || damagedSynths > 0;

  return (
    <div className="flex flex-col gap-4 p-4 max-w-[1440px] mx-auto w-full">
      {/* Top Engineering Telemetry Ribbon */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-[#0b1018] border border-[#1c273a] p-3">
          <div className="text-[10.5px] text-[#7c8ea6]">МОЩНОСТЬ РЕАКТОРА</div>
          <div className="text-lg font-semibold text-[#38bdf8] mt-0.5">{reactorMw} МВт</div>
          <div className="text-[10.5px] text-[#64748b]">Реактор T{state.modules.reactor}</div>
        </div>
        <div className="bg-[#0b1018] border border-[#1c273a] p-3">
          <div className="text-[10.5px] text-[#7c8ea6]">КПД ЗАВОДА И ЭЛЕКТРОЛИЗА</div>
          <div className="text-lg font-semibold text-[#34d399] mt-0.5">×{factoryMult}</div>
          <div className="text-[10.5px] text-[#64748b]">
            Синтетики: {state.syntheticAllocation.FACTORY} · Цех T{state.modules.droneFactory}
          </div>
        </div>
        <div className="bg-[#0b1018] border border-[#1c273a] p-3">
          <div className="text-[10.5px] text-[#7c8ea6]">СПЛАВЫ / ЭЛЕКТРОНИКА</div>
          <div className="text-lg font-semibold text-[#e2ecfa] mt-0.5">
            {Math.floor(state.resources.alloys)} <span className="text-xs text-[#64748b]">/</span>{' '}
            <span className="text-[#f59e0b]">{Math.floor(state.resources.electronics)}</span>
          </div>
          <div className="text-[10.5px] text-[#64748b]">Изотопы Iso: {Math.floor(state.resources.iso)} т</div>
        </div>
        <div className="bg-[#0b1018] border border-[#1c273a] p-3">
          <div className="text-[10.5px] text-[#7c8ea6]">КОРПУС / ЩИТ ISM</div>
          <div className="text-lg font-semibold text-[#e2ecfa] mt-0.5">
            <span className={state.hullPct < 60 ? 'text-[#f87171]' : 'text-[#34d399]'}>
              {Math.round(state.hullPct)}%
            </span>{' '}
            <span className="text-xs text-[#64748b]">/</span>{' '}
            <span className={state.shieldPct < 50 ? 'text-[#f59e0b]' : 'text-[#38bdf8]'}>
              {Math.round(state.shieldPct)}%
            </span>
          </div>
          <div className="text-[10.5px] text-[#64748b]">Синтетиков сломано: {damagedSynths}</div>
        </div>
        <div className="bg-[#0b1018] border border-[#1c273a] p-3">
          <div className="text-[10.5px] text-[#7c8ea6]">НАУЧНЫЕ ДАННЫЕ</div>
          <div className="text-lg font-semibold text-[#34d399] mt-0.5">
            {Math.floor(state.resources.scienceData)} <span className="text-xs text-[#64748b]">Data</span>
          </div>
          <div className="text-[10.5px] text-[#64748b]">
            Инженеры: {crewBonus.engAwake ? '-18% цена апгрейдов' : 'в стазисе'}
          </div>
        </div>
      </div>

      {/* Mass, Inertial Load & Cargo Jettison Strip */}
      <div className="bg-[#0b1018] border border-[#1c273a] p-3.5 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="inline-flex items-center gap-2 font-semibold text-[#e2ecfa]">
            <Scale className="w-4 h-4 text-[#f59e0b]" />
            МАССА КОРАБЛЯ И ВЛИЯНИЕ ГРУЗА НА ДВИГАТЕЛИ
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
            <span>
              <span className="text-[#64748b]">Корпус: </span>
              <span className="text-[#cbd5e1]">{mass.baseHullMassT} т</span>
            </span>
            <span>
              <span className="text-[#64748b]">Груз в трюме: </span>
              <span className="text-[#f59e0b] font-semibold">{mass.cargoMassT} т</span>
            </span>
            <span>
              <span className="text-[#64748b]">Топливо: </span>
              <span className="text-[#38bdf8]">{mass.propellantMassT} т</span>
            </span>
            <span>
              <span className="text-[#64748b]">Ускорение: </span>
              <span className={mass.accelFactor < 0.7 ? 'text-[#f59e0b] font-semibold' : 'text-[#34d399] font-semibold'}>
                ×{mass.accelFactor.toFixed(2)}
              </span>
            </span>
            <span>
              <span className="text-[#64748b]">Расход на манёвры: </span>
              <span className={mass.massFactor > 2.2 ? 'text-[#f59e0b] font-semibold' : 'text-[#cbd5e1]'}>
                ×{mass.massFactor.toFixed(2)}
              </span>
            </span>
          </div>
        </div>

        <div className="border-t border-[#182233] pt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#94a3b8]">
          <span>
            Сырьё: <strong className="text-[#cbd5e1]">{Math.round(state.resources.ice)}т</strong> лёд ·{' '}
            <strong className="text-[#cbd5e1]">{Math.round(state.resources.ore)}т</strong> руда ·{' '}
            <strong className="text-[#cbd5e1]">{Math.round(state.resources.rare)}т</strong> редкие ·{' '}
            <strong className="text-[#cbd5e1]">{Math.round(state.resources.iso)}т</strong> изотопы
          </span>
          <span>
            Материалы: <strong className="text-[#cbd5e1]">{Math.round(state.resources.alloys)}т</strong> сплавы ·{' '}
            <strong className="text-[#cbd5e1]">{(state.resources.electronics * 0.6).toFixed(1)}т</strong> электроника
          </span>
          <span>
            Ангар:{' '}
            <strong className="text-[#cbd5e1]">
              {(state.skimmerDrones * 2.5 + state.drillDrones * 3.0 + state.surfaceProbes * 0.1).toFixed(1)}т
            </strong>{' '}
            (дроны и зонды DSS)
          </span>
        </div>

        <div className="border-t border-[#182233] pt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-[#7c8ea6] font-sans-tech">
            Лишний груз (сырьё, сплавы и электроника) снижает тягу двигателей и увеличивает расход топлива. Сбросьте лишний балласт перед прыжком:
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['ice', 'Лёд', state.resources.ice, 'т'],
                ['ore', 'Руда', state.resources.ore, 'т'],
                ['rare', 'Редкие', state.resources.rare, 'т'],
                ['iso', 'Изотопы', state.resources.iso, 'т'],
                ['alloys', 'Сплавы', state.resources.alloys, 'т'],
                ['electronics', 'Электр.', state.resources.electronics, 'ед'],
              ] as const
            ).map(([resKey, label, qty, unit]) => (
              <div key={resKey} className="inline-flex items-center border border-[#3f1d1d] bg-[#140a0a]">
                <button
                  onClick={() => onJettisonCargo(resKey, 50)}
                  disabled={qty < 1 || inFlight}
                  className="px-2 py-1 text-[#fca5a5] hover:bg-[#241010] disabled:opacity-30 cursor-pointer inline-flex items-center gap-1"
                  title={`Сбросить до 50 ${unit} (${label})`}
                >
                  <Trash2 className="w-3 h-3" />
                  -50{unit} {label} ({Math.floor(qty)})
                </button>
                {qty >= 200 && (
                  <button
                    onClick={() => onJettisonCargo(resKey, 500)}
                    disabled={inFlight}
                    className="px-1.5 py-1 border-l border-[#3f1d1d] text-[#f87171] hover:bg-[#2d1212] disabled:opacity-30 cursor-pointer"
                    title={`Сбросить до 500 ${unit} (${label})`}
                  >
                    -500{unit}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Factory Processing & Repair/Fabrication Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 7 cols: Electrolysis & Refining Plant */}
        <div className="lg:col-span-7 bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-[#1c273a] pb-2.5">
            <h2 className="text-sm font-semibold text-[#e2ecfa]">БОРТОВОЙ ЗАВОД И ЭЛЕКТРОЛИЗ</h2>
            <span className="text-[11px] text-[#7c8ea6]">
              LH2/LOX: {state.resources.lh2Lox.toFixed(1)}/{caps.lh2Cap} т
            </span>
          </div>

          {factoryTask && (
            <div className="bg-[#091a2c] border border-[#38bdf8] px-3 py-2 flex flex-col gap-1 text-xs">
              <div className="flex justify-between text-[#bae6fd]">
                <span className="font-semibold">Цех занят: {factoryTask.title}</span>
                <span>
                  ост. {formatDurationDays(Math.max(0, factoryTask.durationDays - factoryTask.progressDays))}
                </span>
              </div>
              <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
                <div
                  className="h-full bg-[#38bdf8]"
                  style={{
                    width: `${Math.min(100, (factoryTask.progressDays / Math.max(0.001, factoryTask.durationDays)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* 1. Ice Electrolysis -> LH2 / LOX */}
          <div className="bg-[#06090f] border border-[#182233] p-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[#bae6fd] inline-flex items-center gap-1.5">
                <Droplets className="w-3.5 h-3.5 text-[#38bdf8]" />
                Электролиз водного льда (H2O → LH2 / LOX)
              </div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                В трюме льда: <strong className="text-[#e2ecfa]">{Math.floor(state.resources.ice)} т</strong> · Выход:{' '}
                <strong className="text-[#f59e0b]">{iceToLoxRatio} т LH2/LOX</strong> за 1 т льда
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => onElectrolyzeIce(20)}
                disabled={inFlight || Boolean(factoryTask) || state.resources.ice < 1 || state.resources.lh2Lox >= caps.lh2Cap}
                className="px-2.5 py-1.5 text-xs bg-[#0e263d] border border-[#38bdf8] text-[#bae6fd] hover:bg-[#153554] disabled:opacity-35 cursor-pointer"
              >
                20 т ({formatDurationDays(durs.electrolyzeDays(Math.min(20, state.resources.ice || 20)))})
              </button>
              <button
                onClick={() => onElectrolyzeIce(80)}
                disabled={inFlight || Boolean(factoryTask) || state.resources.ice < 1 || state.resources.lh2Lox >= caps.lh2Cap}
                className="px-2.5 py-1.5 text-xs bg-[#0e263d] border border-[#38bdf8] text-[#bae6fd] hover:bg-[#153554] disabled:opacity-35 cursor-pointer"
              >
                80 т ({formatDurationDays(durs.electrolyzeDays(Math.min(80, state.resources.ice || 80)))})
              </button>
              <button
                onClick={() => onElectrolyzeIce(state.resources.ice)}
                disabled={inFlight || Boolean(factoryTask) || state.resources.ice < 1 || state.resources.lh2Lox >= caps.lh2Cap}
                className="px-2.5 py-1.5 text-xs bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:border-[#38bdf8] disabled:opacity-35 cursor-pointer"
              >
                Всё
              </button>
            </div>
          </div>

          {/* 2. Regolith Ore Smelting -> Alloys + byproduct LOX */}
          <div className="bg-[#06090f] border border-[#182233] p-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[#fde68a] inline-flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-[#f59e0b]" />
                Выплавка реголита (Ore → Сплавы + LOX)
              </div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                В трюме руды: <strong className="text-[#e2ecfa]">{Math.floor(state.resources.ore)} т</strong> · Выход:{' '}
                <strong className="text-[#e2ecfa]">{oreToAlloyRatio} т сплавов</strong> +{' '}
                <strong className="text-[#f59e0b]">{oreToLoxRatio} т LOX</strong> за 1 т руды
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => onSmeltOre(25)}
                disabled={inFlight || Boolean(factoryTask) || state.resources.ore < 1}
                className="px-2.5 py-1.5 text-xs bg-[#1c1306] border border-[#f59e0b]/80 text-[#fde68a] hover:bg-[#2a1c08] disabled:opacity-35 cursor-pointer"
              >
                25 т ({formatDurationDays(durs.smeltDays(Math.min(25, state.resources.ore || 25)))})
              </button>
              <button
                onClick={() => onSmeltOre(100)}
                disabled={inFlight || Boolean(factoryTask) || state.resources.ore < 1}
                className="px-2.5 py-1.5 text-xs bg-[#1c1306] border border-[#f59e0b]/80 text-[#fde68a] hover:bg-[#2a1c08] disabled:opacity-35 cursor-pointer"
              >
                100 т ({formatDurationDays(durs.smeltDays(Math.min(100, state.resources.ore || 100)))})
              </button>
              <button
                onClick={() => onSmeltOre(state.resources.ore)}
                disabled={inFlight || Boolean(factoryTask) || state.resources.ore < 1}
                className="px-2.5 py-1.5 text-xs bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:border-[#f59e0b] disabled:opacity-35 cursor-pointer"
              >
                Всё
              </button>
            </div>
          </div>

          {/* 3. Rare Metals Refining -> Composites & Electronics */}
          <div className="bg-[#06090f] border border-[#182233] p-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[#e2ecfa] inline-flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[#34d399]" />
                Рафинирование редких металлов (Rare → Электроника)
              </div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                В трюме редких: <strong className="text-[#e2ecfa]">{Math.floor(state.resources.rare)} т</strong> · Выход:{' '}
                <strong className="text-[#34d399]">{rareToElecRatio} ед. электроники</strong> за 1 т
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => onRefineRare(15)}
                disabled={inFlight || Boolean(factoryTask) || state.resources.rare < 1}
                className="px-2.5 py-1.5 text-xs bg-[#09291f] border border-[#34d399]/80 text-[#a7f3d0] hover:bg-[#0e3d2e] disabled:opacity-35 cursor-pointer"
              >
                15 т ({formatDurationDays(durs.refineDays(Math.min(15, state.resources.rare || 15)))})
              </button>
              <button
                onClick={() => onRefineRare(state.resources.rare)}
                disabled={inFlight || Boolean(factoryTask) || state.resources.rare < 1}
                className="px-2.5 py-1.5 text-xs bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:border-[#34d399] disabled:opacity-35 cursor-pointer"
              >
                Всё
              </button>
            </div>
          </div>
        </div>

        {/* Right 5 cols: Repairs & Hangar Drone Assembly */}
        <div className="lg:col-span-5 bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-[#1c273a] pb-2.5">
            <h2 className="text-sm font-semibold text-[#e2ecfa] inline-flex items-center gap-1.5">
              <Wrench className="w-4 h-4 text-[#38bdf8]" />
              РЕМОНТ, ДРОНЫ И ПРОБНИКИ
            </h2>
            <span className="text-[11px] text-[#7c8ea6]">
              Лимит: {limits.maxSkimmers}+{limits.maxDrills} др. · {limits.maxProbes} пр.
            </span>
          </div>

          {repairTask && (
            <div className="bg-[#091a2c] border border-[#38bdf8] px-3 py-2 flex flex-col gap-1 text-xs">
              <div className="flex justify-between text-[#bae6fd]">
                <span className="font-semibold">Ремонт: {repairTask.title}</span>
                <span>
                  ост. {formatDurationDays(Math.max(0, repairTask.durationDays - repairTask.progressDays))}
                </span>
              </div>
              <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
                <div
                  className="h-full bg-[#38bdf8]"
                  style={{
                    width: `${Math.min(100, (repairTask.progressDays / Math.max(0.001, repairTask.durationDays)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <button
              onClick={onRepairHull}
              disabled={inFlight || Boolean(repairTask) || state.hullPct >= 100 || state.resources.alloys < 18}
              className="text-left p-2.5 bg-[#06090f] border border-[#182233] hover:border-[#38bdf8] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <div className="font-semibold text-[#e2ecfa]">Ремонт корпуса (+25%)</div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                18 спл. · {formatDurationDays(durs.repairHullDays)}
              </div>
            </button>

            <button
              onClick={onRepairShield}
              disabled={
                inFlight ||
                Boolean(repairTask) ||
                state.shieldPct >= 100 ||
                state.resources.alloys < 16 ||
                state.resources.electronics < 6
              }
              className="text-left p-2.5 bg-[#06090f] border border-[#182233] hover:border-[#38bdf8] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <div className="font-semibold text-[#e2ecfa] inline-flex items-center gap-1">
                <Shield className="w-3.5 h-3.5 text-[#38bdf8]" />
                Щит ISM (+35%)
              </div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                16 спл. · 6 эл. · {formatDurationDays(durs.repairShieldDays)}
              </div>
            </button>

            <button
              onClick={() => onRepairSynthetics(1)}
              disabled={
                inFlight ||
                Boolean(repairTask) ||
                damagedSynths <= 0 ||
                state.resources.alloys < 6 ||
                state.resources.electronics < 4
              }
              className="text-left p-2.5 bg-[#06090f] border border-[#182233] hover:border-[#34d399] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <div className="font-semibold text-[#e2ecfa]">Ремонт 1 синтетика</div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                6 спл. · 4 эл. · {formatDurationDays(durs.repairSynthsDays(1))}
              </div>
            </button>

            <button
              onClick={() => onRepairSynthetics(Math.min(5, damagedSynths))}
              disabled={
                inFlight ||
                Boolean(repairTask) ||
                damagedSynths < 2 ||
                state.resources.alloys < 6 * Math.min(5, damagedSynths) ||
                state.resources.electronics < 4 * Math.min(5, damagedSynths)
              }
              className="text-left p-2.5 bg-[#06090f] border border-[#182233] hover:border-[#34d399] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <div className="font-semibold text-[#e2ecfa]">
                Ремонт {Math.min(5, Math.max(2, damagedSynths))} синтетиков
              </div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                {6 * Math.min(5, Math.max(2, damagedSynths))} спл. · {4 * Math.min(5, Math.max(2, damagedSynths))} эл. ·{' '}
                {formatDurationDays(durs.repairSynthsDays(Math.min(5, Math.max(2, damagedSynths))))}
              </div>
            </button>

            <button
              onClick={() => onBuildDrone('SKIMMER')}
              disabled={
                inFlight ||
                Boolean(factoryTask) ||
                state.skimmerDrones >= limits.maxSkimmers ||
                state.resources.alloys < 24 ||
                state.resources.electronics < 10
              }
              className="text-left p-2.5 bg-[#06090f] border border-[#182233] hover:border-[#38bdf8] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <div className="font-semibold text-[#bae6fd]">
                Скиммер ({state.skimmerDrones}/{limits.maxSkimmers})
              </div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                24 спл. · 10 эл. · {formatDurationDays(durs.buildDroneDays)}
              </div>
            </button>

            <button
              onClick={() => onBuildDrone('DRILL')}
              disabled={
                inFlight ||
                Boolean(factoryTask) ||
                state.drillDrones >= limits.maxDrills ||
                state.resources.alloys < 22 ||
                state.resources.electronics < 8
              }
              className="text-left p-2.5 bg-[#06090f] border border-[#182233] hover:border-[#f59e0b] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <div className="font-semibold text-[#fde68a]">
                Буровой ({state.drillDrones}/{limits.maxDrills})
              </div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                22 спл. · 8 эл. · {formatDurationDays(durs.buildDroneDays)}
              </div>
            </button>

            <button
              onClick={() => onBuildProbe(1)}
              disabled={
                inFlight ||
                Boolean(factoryTask) ||
                state.surfaceProbes >= limits.maxProbes ||
                state.resources.alloys < 1 ||
                state.resources.electronics < 1
              }
              className="text-left p-2.5 bg-[#06090f] border border-[#182233] hover:border-[#34d399] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <div className="font-semibold text-[#a7f3d0]">
                1 Зонд DSS ({state.surfaceProbes}/{limits.maxProbes})
              </div>
              <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                1 спл. · 1 эл. · {formatDurationDays(durs.buildProbeDays(1))}
              </div>
            </button>

            {(() => {
              const batchCount = Math.min(6, Math.max(1, limits.maxProbes - state.surfaceProbes));
              const costA = batchCount;
              const costE = Math.max(1, Math.ceil(batchCount / 3));
              return (
                <button
                  onClick={() => onBuildProbe(batchCount)}
                  disabled={
                    inFlight ||
                    Boolean(factoryTask) ||
                    state.surfaceProbes >= limits.maxProbes ||
                    state.resources.alloys < costA ||
                    state.resources.electronics < costE
                  }
                  className="text-left p-2.5 bg-[#06090f] border border-[#182233] hover:border-[#34d399] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <div className="font-semibold text-[#a7f3d0]">
                    Партия +{batchCount} зондов DSS
                  </div>
                  <div className="text-[11px] text-[#7c8ea6] mt-0.5">
                    {costA} спл. · {costE} эл. · {formatDurationDays(durs.buildProbeDays(batchCount))}
                  </div>
                </button>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Earth Orbital Shipyard: Exclusive Station Systems & Dock Services */}
      <div
        className={`bg-[#0b1018] border p-4 flex flex-col gap-3 ${
          atEarth ? 'border-[#38bdf8]' : 'border-[#1c273a]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c273a] pb-2.5">
          <div>
            <h2 className="text-sm font-semibold text-[#e2ecfa] inline-flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#38bdf8]" />
              ОРБИТАЛЬНАЯ ВЕРФЬ ЗЕМЛИ · ГЕОСТАЦИОНАРНЫЙ ДОК-1
            </h2>
            <p className="text-xs text-[#7c8ea6] font-sans-tech mt-0.5">
              Постройка и модернизация уникальных систем дальнего космоса, дозаправка, капитальный ремонт и гранты Академии Наук. В доке Земли действуют скидка -25% и ускорение ×2.2 на все 8 модулей.
            </p>
          </div>
          {atEarth ? (
            <div className="px-2.5 py-1 text-xs font-semibold bg-[#09291f] border border-[#34d399] text-[#a7f3d0] whitespace-nowrap">
              СТЫКОВКА АКТИВНА · ОРБИТА ЗЕМЛИ
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 text-xs bg-[#140e06] border border-[#f59e0b]/50 text-[#fde68a] inline-flex items-center gap-1.5 whitespace-nowrap">
                <Lock className="w-3.5 h-3.5 text-[#f59e0b]" />
                {state.currentStarId === 'sol'
                  ? 'Перелетите к Земле в [3] Системе'
                  : `До Sol: ${currentStar ? currentStar.distFromSol.toFixed(1) : '?'} св.л`}
              </span>
              <button
                onClick={() => onNavigate(state.currentStarId === 'sol' ? 'system' : 'starmap')}
                className="px-2.5 py-1 text-xs bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:border-[#38bdf8] cursor-pointer whitespace-nowrap"
              >
                {state.currentStarId === 'sol' ? 'К Земле →' : 'К карте →'}
              </button>
            </div>
          )}
        </div>

        {/* 3 Earth Dock Services */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          <button
            onClick={onStationRefuel}
            disabled={!atEarth || inFlight || Boolean(factoryTask) || !needsRefuel || state.resources.scienceData < 65}
            className="text-left p-3 bg-[#06090f] border border-[#182233] hover:border-[#38bdf8] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <div className="font-semibold text-[#bae6fd] inline-flex items-center gap-1.5">
              <Fuel className="w-3.5 h-3.5 text-[#38bdf8]" />
              Дозаправка с танкера верфи
            </div>
            <div className="text-[11px] text-[#94a3b8]">
              +450 т LH2/LOX и +550 т ION (до лимита баков)
            </div>
            <div className="text-[11px] text-[#7c8ea6] flex justify-between pt-1 border-t border-[#141d2c]">
              <span className={state.resources.scienceData >= 65 ? 'text-[#34d399]' : 'text-[#f87171]'}>
                Цена: 65 Data
              </span>
              <span>{formatDurationDays(durs.stationRefuelDays)}</span>
            </div>
          </button>

          <button
            onClick={onStationOverhaul}
            disabled={
              !atEarth ||
              inFlight ||
              Boolean(repairTask) ||
              !needsOverhaul ||
              state.resources.alloys < 35 ||
              state.resources.electronics < 18
            }
            className="text-left p-3 bg-[#06090f] border border-[#182233] hover:border-[#34d399] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <div className="font-semibold text-[#a7f3d0] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#34d399]" />
              Капитальный ремонт в доке
            </div>
            <div className="text-[11px] text-[#94a3b8]">
              Корпус 100% · Щит ISM 100% · Все {state.syntheticsTotal} синтетиков
            </div>
            <div className="text-[11px] text-[#7c8ea6] flex justify-between pt-1 border-t border-[#141d2c]">
              <span>
                <span className={state.resources.alloys >= 35 ? 'text-[#cbd5e1]' : 'text-[#f87171]'}>35 спл.</span> ·{' '}
                <span className={state.resources.electronics >= 18 ? 'text-[#cbd5e1]' : 'text-[#f87171]'}>18 эл.</span>
              </span>
              <span>{formatDurationDays(durs.stationOverhaulDays)}</span>
            </div>
          </button>

          <button
            onClick={onStationSupply}
            disabled={!atEarth || inFlight || Boolean(factoryTask) || state.resources.scienceData < 90}
            className="text-left p-3 bg-[#06090f] border border-[#182233] hover:border-[#f59e0b] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <div className="font-semibold text-[#fde68a] inline-flex items-center gap-1.5">
              <PackagePlus className="w-3.5 h-3.5 text-[#f59e0b]" />
              Грант Академии Наук (поставка)
            </div>
            <div className="text-[11px] text-[#94a3b8]">
              +140 спл. · +75 эл. · +25 Iso · +6 пробников
            </div>
            <div className="text-[11px] text-[#7c8ea6] flex justify-between pt-1 border-t border-[#141d2c]">
              <span className={state.resources.scienceData >= 90 ? 'text-[#34d399]' : 'text-[#f87171]'}>
                Цена: 90 Data
              </span>
              <span>{formatDurationDays(durs.stationSupplyDays)}</span>
            </div>
          </button>
        </div>

        {/* 4 Exclusive Station-Built Ship Systems (Level 0 -> 3) */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 pt-1">
          {STATION_SYSTEM_DEFINITIONS.map((sys) => {
            const lvl = state.stationSystems[sys.key] ?? 0;
            const isMax = lvl >= 3;
            const rawCost = !isMax ? sys.buildCosts[lvl] : null;
            const cost = rawCost
              ? {
                  alloys: Math.ceil(rawCost.alloys * crewBonus.upgradeCostMult),
                  electronics: Math.ceil(rawCost.electronics * crewBonus.upgradeCostMult),
                  iso: Math.ceil(rawCost.iso * crewBonus.upgradeCostMult),
                  scienceData: Math.ceil(rawCost.scienceData * crewBonus.upgradeCostMult),
                }
              : null;

            const canAfford =
              cost !== null &&
              state.resources.alloys >= cost.alloys &&
              state.resources.electronics >= cost.electronics &&
              state.resources.iso >= cost.iso &&
              state.resources.scienceData >= cost.scienceData;

            return (
              <div
                key={sys.key}
                className="bg-[#06090f] border border-[#1d2b42] p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-[#f1f5f9] leading-snug">{sys.name}</span>
                    <span className={`text-xs font-bold shrink-0 ${lvl > 0 ? 'text-[#38bdf8]' : 'text-[#64748b]'}`}>
                      Ур.{lvl}/3
                    </span>
                  </div>

                  {/* 3 Level pips */}
                  <div className="grid grid-cols-3 gap-1">
                    {[1, 2, 3].map((pip) => (
                      <div key={pip} className={`h-1 ${pip <= lvl ? 'bg-[#a855f7]' : 'bg-[#172132]'}`} />
                    ))}
                  </div>

                  <p className="text-[10.5px] text-[#8ba0bc] font-sans-tech leading-snug mt-0.5">
                    {sys.shortDesc}
                  </p>

                  <div className="text-[11px] text-[#34d399]">
                    {lvl > 0 ? sys.levelEffects[lvl - 1] : 'Система ещё не построена'}
                  </div>
                  {!isMax && (
                    <div className="text-[10.5px] text-[#7c8ea6]">
                      След.: {sys.levelEffects[lvl]}
                    </div>
                  )}
                </div>

                {isMax ? (
                  <div className="py-1.5 text-center text-xs font-semibold text-[#c084fc] border border-[#a855f7]/50 bg-[#180d29]">
                    ПОСТРОЕНО (МАКС. УР. 3)
                  </div>
                ) : cost ? (
                  <div className="flex flex-col gap-2">
                    <div className="text-[10.5px] flex flex-wrap gap-x-2.5 gap-y-0.5 text-[#8ba0bc]">
                      <span className={state.resources.alloys >= cost.alloys ? 'text-[#cbd5e1]' : 'text-[#f87171]'}>
                        Спл: {cost.alloys}
                      </span>
                      <span
                        className={state.resources.electronics >= cost.electronics ? 'text-[#cbd5e1]' : 'text-[#f87171]'}
                      >
                        Эл: {cost.electronics}
                      </span>
                      <span className={state.resources.iso >= cost.iso ? 'text-[#c084fc]' : 'text-[#f87171]'}>
                        Iso: {cost.iso}
                      </span>
                      <span
                        className={state.resources.scienceData >= cost.scienceData ? 'text-[#34d399]' : 'text-[#f87171]'}
                      >
                        Data: {cost.scienceData}
                      </span>
                    </div>
                    <button
                      onClick={() => onBuildStationSystem(sys.key)}
                      disabled={!atEarth || !canAfford || inFlight || Boolean(upgradeTask)}
                      className="w-full py-1.5 px-2.5 text-xs font-semibold bg-[#18102b] border border-[#a855f7] text-[#f3e8ff] hover:bg-[#251742] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center gap-1.5"
                    >
                      <Building2 className="w-3.5 h-3.5 text-[#c084fc]" />
                      {!atEarth
                        ? 'Только на верфи Земли'
                        : `${lvl === 0 ? 'Построить' : `Улучшить до Ур.${lvl + 1}`} (${formatDurationDays(durs.buildStationSystemDays(lvl + 1))})`}
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {/* 8 Ship Modules Upgrade Grid (Tier 1 -> 5) */}
      <div className="bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c273a] pb-2.5">
          <div>
            <h2 className="text-sm font-semibold text-[#e2ecfa] inline-flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-[#f59e0b]" />
              МОДЕРНИЗАЦИЯ 8 МОДУЛЕЙ КОРАБЛЯ (TIER 1 – TIER 5)
            </h2>
            <p className="text-xs text-[#7c8ea6] font-sans-tech mt-0.5">
              Уровни 3–5 открывают релятивистские скорости вплоть до β = 0.9999 и требуют редких изотопов (Iso).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {atEarth && (
              <span className="px-2.5 py-1 text-xs bg-[#09291f] border border-[#34d399]/70 text-[#a7f3d0]">
                Док Земли: -25% цена · ×2.2 скорость
              </span>
            )}
            {!crewBonus.engAwake && (
              <button
                onClick={() => onNavigate('crew')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[#06090f] border border-[#2b3b56] text-[#94a3b8] hover:text-white hover:border-[#38bdf8] cursor-pointer"
              >
                <Users className="w-3.5 h-3.5 text-[#38bdf8]" />
                Разбудить инженеров (-18% цена, ×1.35 скорость)
              </button>
            )}
          </div>
        </div>

        {upgradeTask && (
          <div className="bg-[#091a2c] border border-[#f59e0b] px-3 py-2 flex flex-col gap-1 text-xs">
            <div className="flex justify-between text-[#fde68a]">
              <span className="font-semibold">Идёт модернизация: {upgradeTask.title}</span>
              <span>
                ост. {formatDurationDays(Math.max(0, upgradeTask.durationDays - upgradeTask.progressDays))}
              </span>
            </div>
            <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
              <div
                className="h-full bg-[#f59e0b]"
                style={{
                  width: `${Math.min(100, (upgradeTask.progressDays / Math.max(0.001, upgradeTask.durationDays)) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {MODULE_DEFINITIONS.map((mod) => {
            const tier = state.modules[mod.key];
            const isMax = tier >= 5;
            const rawCost = !isMax ? mod.upgradeCosts[tier - 1] : null;
            const cost = rawCost
              ? {
                  alloys: Math.ceil(rawCost.alloys * effectiveUpgradeCostMult),
                  electronics: Math.ceil(rawCost.electronics * effectiveUpgradeCostMult),
                  iso: Math.ceil(rawCost.iso * effectiveUpgradeCostMult),
                  scienceData: Math.ceil(rawCost.scienceData * effectiveUpgradeCostMult),
                }
              : null;

            const canAfford =
              cost !== null &&
              state.resources.alloys >= cost.alloys &&
              state.resources.electronics >= cost.electronics &&
              state.resources.iso >= cost.iso &&
              state.resources.scienceData >= cost.scienceData;

            return (
              <div
                key={mod.key}
                className="bg-[#06090f] border border-[#182233] p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#f1f5f9]">{mod.name}</span>
                    <span className="text-xs font-bold text-[#38bdf8] shrink-0">T{tier}/5</span>
                  </div>

                  {/* Tier pips */}
                  <div className="grid grid-cols-5 gap-1">
                    {[1, 2, 3, 4, 5].map((lvl) => (
                      <div
                        key={lvl}
                        className={`h-1 ${lvl <= tier ? 'bg-[#38bdf8]' : 'bg-[#172132]'}`}
                      />
                    ))}
                  </div>

                  <div className="text-[11px] text-[#34d399] mt-1">{mod.tierEffects[tier - 1]}</div>
                  {!isMax && (
                    <div className="text-[10.5px] text-[#7c8ea6]">
                      След.: {mod.tierEffects[tier]}
                    </div>
                  )}
                </div>

                {isMax ? (
                  <div className="py-1.5 text-center text-xs font-semibold text-[#34d399] border border-[#34d399]/40 bg-[#08221a]">
                    МАКСИМАЛЬНЫЙ УРОВЕНЬ
                  </div>
                ) : cost ? (
                  <div className="flex flex-col gap-2">
                    <div className="text-[10.5px] flex flex-wrap gap-x-2.5 gap-y-0.5 text-[#8ba0bc]">
                      <span className={state.resources.alloys >= cost.alloys ? 'text-[#cbd5e1]' : 'text-[#f87171]'}>
                        Спл: {cost.alloys}
                      </span>
                      <span
                        className={state.resources.electronics >= cost.electronics ? 'text-[#cbd5e1]' : 'text-[#f87171]'}
                      >
                        Эл: {cost.electronics}
                      </span>
                      {cost.iso > 0 && (
                        <span className={state.resources.iso >= cost.iso ? 'text-[#c084fc]' : 'text-[#f87171]'}>
                          Iso: {cost.iso}
                        </span>
                      )}
                      <span
                        className={state.resources.scienceData >= cost.scienceData ? 'text-[#34d399]' : 'text-[#f87171]'}
                      >
                        Data: {cost.scienceData}
                      </span>
                    </div>
                    <button
                      onClick={() => onUpgradeModule(mod.key)}
                      disabled={!canAfford || inFlight || Boolean(upgradeTask)}
                      className="w-full py-1.5 px-2.5 text-xs font-semibold bg-[#0e263d] border border-[#38bdf8] text-white hover:bg-[#153554] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center gap-1.5"
                    >
                      <ArrowUpCircle className="w-3.5 h-3.5 text-[#38bdf8]" />
                      Улучшить до T{tier + 1} ({formatDurationDays(durs.upgradeModuleDays(tier + 1))})
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
