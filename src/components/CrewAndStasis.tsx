import React from 'react';
import {
  Snowflake,
  Sun,
  HeartPulse,
  Cpu,
  Minus,
  Plus,
  RotateCcw,
  Wrench,
} from 'lucide-react';
import {
  formatDurationDays,
  getCrewBonuses,
  getDailyLoxConsumption,
  getOperationDurations,
  getSyntheticBonuses,
} from '../state/gameState';
import type {
  CrewSpecialty,
  GameState,
  ScreenId,
  SyntheticSector,
} from '../types/game';

interface CrewAndStasisProps {
  state: GameState;
  onToggleGroupStasis: (groupId: CrewSpecialty) => void;
  onSetAllStasis: (inStasis: boolean) => void;
  onRunMedicalCheckup: () => void;
  onAdjustSynthetic: (sector: SyntheticSector, delta: number) => void;
  onAutoBalanceSynthetics: () => void;
  onNavigate: (screen: ScreenId) => void;
}

const SECTOR_META: {
  id: SyntheticSector;
  title: string;
  desc: string;
  metric: (b: ReturnType<typeof getSyntheticBonuses>) => string;
}[] = [
  {
    id: 'STASIS',
    title: 'Стазис и СЖО',
    desc: 'Снижают усталость криокапсул и риск термического дрейфа при долгих τ.',
    metric: (b) => `Защита стазиса +${b.stasisCarePct.toFixed(0)}%`,
  },
  {
    id: 'SHIELD',
    title: 'Обслуживание и щит ISM',
    desc: 'Укрепляют лобовой щит ISM и уменьшают износ корпуса и синтетиков в пути.',
    metric: (b) => `Усиление щита +${b.shieldMaintPct.toFixed(0)}%`,
  },
  {
    id: 'DRONES',
    title: 'Операторы дронов',
    desc: 'Повышают выход добычи/скимминга и снижают риск потери дронов в атмосфере гигантов.',
    metric: (b) => `Добыча ×${b.droneYieldMult.toFixed(2)} · Безопасность +${b.droneSafetyPct.toFixed(0)}%`,
  },
  {
    id: 'FACTORY',
    title: 'Завод и электролиз',
    desc: 'Повышают КПД электролиза H2O → LH2/LOX и переработки силикатного реголита.',
    metric: (b) => `КПД завода ×${b.factorySpeedMult.toFixed(2)}`,
  },
  {
    id: 'SCIENCE',
    title: 'Научная поддержка',
    desc: 'Пассивная обработка спектров интерферометра и усиление научных данных.',
    metric: (b) => `Научный бонус ×${b.sciencePassiveMult.toFixed(2)}`,
  },
];

export const CrewAndStasis: React.FC<CrewAndStasisProps> = ({
  state,
  onToggleGroupStasis,
  onSetAllStasis,
  onRunMedicalCheckup,
  onAdjustSynthetic,
  onAutoBalanceSynthetics,
  onNavigate,
}) => {
  const dailyLox = getDailyLoxConsumption(state.crew, state.modules.stasisSystem);
  const awakeCount = state.crew.filter((c) => !c.inStasis).reduce((a, c) => a + c.count, 0);
  const breathDays = dailyLox > 0 ? Math.floor(state.resources.lh2Lox / dailyLox) : Infinity;
  const avgFatigue = state.crew.reduce((a, c) => a + c.stasisFatiguePct, 0) / state.crew.length;
  const crewBonus = getCrewBonuses(state.crew);
  const synBonus = getSyntheticBonuses(state.syntheticAllocation);

  const assignedSynths = Object.values(state.syntheticAllocation).reduce((a, v) => a + v, 0);
  const unassignedSynths = Math.max(0, state.syntheticsWorking - assignedSynths);
  const damagedSynths = state.syntheticsTotal - state.syntheticsWorking;

  const busyFlight = Boolean(state.interstellarFlight);
  const crewTask = state.activeTasks.find((t) => t.slot === 'CREW');
  const durs = getOperationDurations(state);

  return (
    <div className="flex flex-col gap-4 p-4 max-w-[1440px] mx-auto w-full">
      {/* Top Life Support & Crew Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#0b1018] border border-[#1c273a] p-3.5">
          <div className="text-[11px] text-[#7c8ea6]">ЭКИПАЖ (20 ЧЕЛ.)</div>
          <div className="text-xl font-semibold text-[#e2ecfa] mt-1">
            {20 - awakeCount} <span className="text-xs font-normal text-[#7c8ea6]">в стазисе</span> /{' '}
            <span className={awakeCount > 0 ? 'text-[#34d399]' : 'text-[#8ba0bc]'}>{awakeCount}</span>{' '}
            <span className="text-xs font-normal text-[#7c8ea6]">активны</span>
          </div>
        </div>

        <div className="bg-[#0b1018] border border-[#1c273a] p-3.5">
          <div className="text-[11px] text-[#7c8ea6]">РАСХОД КИСЛОРОДА (LOX)</div>
          <div className="text-xl font-semibold text-[#f59e0b] mt-1">
            {dailyLox.toFixed(4)} <span className="text-xs font-normal text-[#7c8ea6]">т/день</span>
          </div>
          <div className="text-[11px] text-[#64748b] mt-0.5">
            {Number.isFinite(breathDays)
              ? `Запас дыхания: ~${breathDays} дн. (общий с ЖРД)`
              : 'Минимальное потребление (все в стазисе)'}
          </div>
        </div>

        <div className="bg-[#0b1018] border border-[#1c273a] p-3.5">
          <div className="text-[11px] text-[#7c8ea6]">СРЕДНЯЯ УСТАЛОСТЬ СТАЗИСА</div>
          <div
            className={`text-xl font-semibold mt-1 ${
              avgFatigue > 60 ? 'text-[#f87171]' : avgFatigue > 30 ? 'text-[#f59e0b]' : 'text-[#34d399]'
            }`}
          >
            {avgFatigue.toFixed(0)}%
          </div>
          <div className="text-[11px] text-[#64748b] mt-0.5">
            Стазис-модуль T{state.modules.stasisSystem} · Защита +{synBonus.stasisCarePct.toFixed(0)}%
          </div>
        </div>

        <div className="bg-[#0b1018] border border-[#1c273a] p-3.5">
          <div className="text-[11px] text-[#7c8ea6]">СИНТЕТИКИ ОБСЛУЖИВАНИЯ</div>
          <div className="text-xl font-semibold text-[#38bdf8] mt-1">
            {state.syntheticsWorking} <span className="text-xs font-normal text-[#7c8ea6]">/ {state.syntheticsTotal} исправны</span>
          </div>
          <div className="text-[11px] text-[#64748b] mt-0.5">
            {damagedSynths > 0 ? `Требуют ремонта: ${damagedSynths} ед.` : 'Полный штат активен'}
          </div>
        </div>
      </div>

      {/* Main Two-Column Section: Left = 20 Humans, Right = 50 Synthetics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 7 cols: 4 Human Specialist Groups */}
        <div className="lg:col-span-7 bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c273a] pb-3">
            <div>
              <h2 className="text-sm font-semibold text-[#e2ecfa]">БИОЛОГИЧЕСКИЙ ЭКИПАЖ И КРИОСТАЗИС</h2>
              <p className="text-xs text-[#7c8ea6] font-sans-tech mt-0.5">
                Бодрствующие специалисты дают критические бонусы к науке и инженерии, но стареют и дышат LOX.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => onSetAllStasis(true)}
                disabled={busyFlight || Boolean(crewTask) || awakeCount === 0}
                className="px-2.5 py-1.5 text-xs bg-[#0e263d] border border-[#38bdf8] text-[#bae6fd] hover:bg-[#153554] disabled:opacity-40 cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
              >
                <Snowflake className="w-3.5 h-3.5" />
                Всех в стазис ({formatDurationDays(durs.stasisAllDays)})
              </button>
              <button
                onClick={() => onSetAllStasis(false)}
                disabled={busyFlight || Boolean(crewTask) || awakeCount === 20}
                className="px-2.5 py-1.5 text-xs bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:border-[#34d399] disabled:opacity-40 cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
              >
                <Sun className="w-3.5 h-3.5 text-[#f59e0b]" />
                Разбудить всех ({formatDurationDays(durs.stasisAllDays)})
              </button>
            </div>
          </div>

          {crewTask && (
            <div className="bg-[#091a2c] border border-[#38bdf8] px-3 py-2 flex flex-col gap-1 text-xs">
              <div className="flex justify-between text-[#bae6fd]">
                <span className="font-semibold">{crewTask.title}</span>
                <span>
                  ост. {formatDurationDays(Math.max(0, crewTask.durationDays - crewTask.progressDays))}
                </span>
              </div>
              <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
                <div
                  className="h-full bg-[#38bdf8]"
                  style={{
                    width: `${Math.min(100, (crewTask.progressDays / Math.max(0.001, crewTask.durationDays)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {state.crew.map((g) => (
              <div
                key={g.id}
                className={`p-3.5 border flex flex-col justify-between gap-3 ${
                  g.inStasis
                    ? 'bg-[#060a11] border-[#182233]'
                    : 'bg-[#081a17] border-[#34d399]/60'
                }`}
              >
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#f1f5f9]">
                      {g.title} ({g.count} чел.)
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        g.inStasis ? 'text-[#38bdf8]' : 'text-[#34d399]'
                      }`}
                    >
                      {g.inStasis ? 'В СТАЗИСЕ' : 'БОДРСТВУЮТ'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#8ba0bc] font-sans-tech">{g.roleDesc}</p>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#141d2c] text-[11px]">
                    <div>
                      <div className="text-[#64748b]">Возраст</div>
                      <div className="text-[#e2ecfa]">{g.bioAgeYears.toFixed(1)} л</div>
                    </div>
                    <div>
                      <div className="text-[#64748b]">Здоровье</div>
                      <div className={g.healthPct < 70 ? 'text-[#f87171]' : 'text-[#34d399]'}>
                        {g.healthPct.toFixed(0)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[#64748b]">Усталость</div>
                      <div className={g.stasisFatiguePct > 50 ? 'text-[#f59e0b]' : 'text-[#cbd5e1]'}>
                        {g.stasisFatiguePct.toFixed(0)}%
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => onToggleGroupStasis(g.id)}
                  disabled={busyFlight || Boolean(crewTask)}
                  className={`w-full py-1.5 px-3 text-xs font-medium border transition-colors cursor-pointer disabled:opacity-40 ${
                    g.inStasis
                      ? 'bg-[#0c261f] border-[#34d399]/70 text-[#a7f3d0] hover:bg-[#12382e]'
                      : 'bg-[#0e263d] border-[#38bdf8]/70 text-[#bae6fd] hover:bg-[#153554]'
                  }`}
                >
                  {g.inStasis
                    ? `Пробудить (${formatDurationDays(durs.stasisToggleDays)})`
                    : `В стазис (${formatDurationDays(durs.stasisToggleDays)})`}
                </button>
              </div>
            ))}
          </div>

          {/* Medical Checkup & Post-Jump Recovery Action */}
          <div className="bg-[#06090f] border border-[#182233] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <div className="text-xs font-semibold text-[#e2ecfa] inline-flex items-center gap-1.5">
                <HeartPulse className="w-4 h-4 text-[#34d399]" />
                Медосмотр и реабилитация после криостазиса
              </div>
              <div className="text-[11px] text-[#7c8ea6] font-sans-tech">
                Снимает до -40% усталости капсул и восстанавливает здоровье всех групп (требуются пробуждённые Медики, расход: 4 т LOX, {formatDurationDays(durs.medicalCheckupDays)}).
              </div>
            </div>
            <button
              onClick={onRunMedicalCheckup}
              disabled={busyFlight || Boolean(crewTask) || !crewBonus.medAwake || state.resources.lh2Lox < 4 || avgFatigue < 2}
              className="px-3.5 py-2 text-xs font-semibold bg-[#09291f] border border-[#34d399] text-[#a7f3d0] hover:bg-[#0e3d2e] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
            >
              {!crewBonus.medAwake
                ? 'Пробудите Медиков'
                : avgFatigue < 2
                  ? 'Капсулы в норме'
                  : `Провести цикл (-4 т LOX · ${formatDurationDays(durs.medicalCheckupDays)})`}
            </button>
          </div>
        </div>

        {/* Right 5 cols: 50 Synthetics Sector Allocation */}
        <div className="lg:col-span-5 bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c273a] pb-3">
              <div>
                <h2 className="text-sm font-semibold text-[#e2ecfa] inline-flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-[#38bdf8]" />
                  РАСПРЕДЕЛЕНИЕ 50 СИНТЕТИКОВ
                </h2>
                <div className="text-xs text-[#7c8ea6] mt-0.5">
                  Назначено: {assignedSynths}/{state.syntheticsWorking} · В резерве:{' '}
                  <span className={unassignedSynths > 0 ? 'text-[#f59e0b] font-semibold' : 'text-[#cbd5e1]'}>
                    {unassignedSynths}
                  </span>
                </div>
              </div>
              <button
                onClick={onAutoBalanceSynthetics}
                className="px-2.5 py-1.5 text-xs bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] hover:border-[#38bdf8] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                Баланс
              </button>
            </div>

            <div className="flex flex-col gap-2.5">
              {SECTOR_META.map((sec) => {
                const count = state.syntheticAllocation[sec.id];
                const pct = state.syntheticsTotal > 0 ? (count / state.syntheticsTotal) * 100 : 0;
                return (
                  <div key={sec.id} className="bg-[#06090f] border border-[#182233] p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-[#e2ecfa]">{sec.title}</div>
                        <div className="text-[11px] text-[#38bdf8]">{sec.metric(synBonus)}</div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => onAdjustSynthetic(sec.id, -5)}
                          disabled={count <= 0}
                          className="px-1.5 py-1 text-[11px] bg-[#111826] border border-[#1c273a] text-[#94a3b8] hover:text-white disabled:opacity-30 cursor-pointer"
                        >
                          -5
                        </button>
                        <button
                          onClick={() => onAdjustSynthetic(sec.id, -1)}
                          disabled={count <= 0}
                          className="p-1 bg-[#111826] border border-[#1c273a] text-[#94a3b8] hover:text-white disabled:opacity-30 cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-7 text-center text-xs font-bold text-white">{count}</span>
                        <button
                          onClick={() => onAdjustSynthetic(sec.id, 1)}
                          disabled={unassignedSynths <= 0}
                          className="p-1 bg-[#111826] border border-[#1c273a] text-[#94a3b8] hover:text-white disabled:opacity-30 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => onAdjustSynthetic(sec.id, 5)}
                          disabled={unassignedSynths <= 0}
                          className="px-1.5 py-1 text-[11px] bg-[#111826] border border-[#1c273a] text-[#94a3b8] hover:text-white disabled:opacity-30 cursor-pointer"
                        >
                          +5
                        </button>
                      </div>
                    </div>

                    <div className="h-1 bg-[#04060a] border border-[#1c273a]">
                      <div className="h-full bg-[#38bdf8]" style={{ width: `${Math.min(100, pct * 2)}%` }} />
                    </div>
                    <div className="text-[10.5px] text-[#64748b] font-sans-tech">{sec.desc}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {damagedSynths > 0 && (
            <button
              onClick={() => onNavigate('engineering')}
              className="w-full py-2 px-3 text-xs font-semibold bg-[#231507] border border-[#f59e0b] text-[#fde68a] hover:bg-[#33200a] cursor-pointer inline-flex items-center justify-center gap-2"
            >
              <Wrench className="w-3.5 h-3.5 text-[#f59e0b]" />
              Повреждено синтетиков: {damagedSynths} — перейти в Инженерию для ремонта
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
