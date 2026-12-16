import React, { useCallback, useRef, useState } from 'react';
import { Play, Pause, Compass, ShieldAlert, CheckCircle2, Radar, Navigation, X } from 'lucide-react';
import {
  evaluateHybridShipAt,
  PHASE_LABELS,
  type FlightPhaseId,
} from '../engine/relativity';
import { shipAudio } from '../engine/sound';
import { getTankCapacities } from '../state/gameState';
import { UnifiedSpaceViewport } from './UnifiedSpaceViewport';
import type { ActiveInterstellarFlight, GameState, ScreenId } from '../types/game';

interface RelativisticViewportProps {
  state: GameState;
  onUpdateFlight: (updater: (flight: ActiveInterstellarFlight) => ActiveInterstellarFlight) => void;
  onArrive: () => void;
  onTriggerIncident: (beta: number, tau: number) => void;
  onEnRouteRogueCheck?: (progressFrac: number, currentTau: number) => void;
  onRedirectToRogue?: (rogueStarId: string) => void;
  onDismissRogueAlert?: () => void;
  onNavigate: (screen: ScreenId) => void;
}

const PHASE_ORDER: FlightPhaseId[] = [
  'LIQUID_BURN',
  'ION_ACCEL',
  'CRUISE',
  'ION_DECEL',
  'LIQUID_BRAKE',
];

export const RelativisticViewport: React.FC<RelativisticViewportProps> = ({
  state,
  onUpdateFlight,
  onArrive,
  onTriggerIncident,
  onEnRouteRogueCheck,
  onRedirectToRogue,
  onDismissRogueAlert,
  onNavigate,
}) => {
  const liveTauRef = useRef<number>(state.interstellarFlight?.tau ?? 0);
  const [hudTick, setHudTick] = useState<number>(0);

  const handleFlightHudTick = useCallback(() => {
    setHudTick((v) => v + 1);
  }, []);

  const flight = state.interstellarFlight;
  const caps = getTankCapacities(state.modules.tanks);
  const kin = flight ? evaluateHybridShipAt(flight.plan, liveTauRef.current) : null;
  const progressPct =
    flight && flight.plan.tauEnd > 0
      ? Math.min(100, (liveTauRef.current / flight.plan.tauEnd) * 100)
      : 0;

  // Live resource projection during transit
  const liveLiq =
    flight && kin
      ? Math.max(
          0,
          flight.startLh2Lox -
            flight.plan.fuelLiqT * kin.liqFuelSpentFrac -
            (flight.plan.awakeLoxT * liveTauRef.current) / Math.max(0.01, flight.plan.tauEnd)
        )
      : state.resources.lh2Lox;
  const liveIon =
    flight && kin
      ? Math.max(0, flight.startIonFuel - flight.plan.fuelIonT * kin.ionFuelSpentFrac)
      : state.resources.ionFuel;
  const liveShield = flight
    ? Math.max(5, flight.startShieldPct - (flight.plan.ismShieldLoadPct * progressPct) / 100)
    : state.shieldPct;
  const liveStasisAvg = flight
    ? Math.min(100, flight.startStasisFatigueAvg + (flight.plan.stasisStressPct * progressPct) / 100)
    : state.crew.reduce((a, c) => a + c.stasisFatiguePct, 0) / state.crew.length;

  const awakeCount = state.crew.filter((c) => !c.inStasis).reduce((a, c) => a + c.count, 0);

  void hudTick;

  // Pure floating labels over space (no opaque top bar!)
  const topLeftLabels = (
    <div className="flex flex-col gap-0.5 mb-0.5">
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#8ba0bc]">
        <span>
          {flight
            ? `МЕЖЗВЁЗДНЫЙ ПЕРЕЛЁТ · ${flight.plan.L.toFixed(2)} СВ.Л`
            : 'ОПТИЧЕСКИЙ ВИЗОР 1:1'}
        </span>
        {flight && kin && (
          <>
            <span className="text-white/25">·</span>
            <span
              className={
                kin.phase === 'LIQUID_BURN' || kin.phase === 'LIQUID_BRAKE'
                  ? 'text-[#f59e0b] font-semibold'
                  : kin.phase === 'CRUISE'
                    ? 'text-[#34d399] font-semibold'
                    : 'text-[#38bdf8] font-semibold'
              }
            >
              {kin.phaseLabel}
            </span>
            <span className="text-white/25">·</span>
            <span className="text-[#e2ecfa] tabular-nums">{progressPct.toFixed(1)}%</span>
          </>
        )}
      </div>
      <div className="text-sm font-semibold text-[#f1f5f9] leading-tight">
        {flight
          ? `Курс: ${flight.targetName}`
          : 'Корабль на орбите · Релятивистские двигатели заглушены'}
      </div>
    </div>
  );

  // Floating primary button(s) directly over space
  const topRightAction = flight ? (
    <div className="flex items-center gap-1.5">
      <button
        onClick={() => {
          shipAudio.play('click');
          onUpdateFlight((f) => ({ ...f, paused: !f.paused }));
        }}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium backdrop-blur-[2px] border transition-colors cursor-pointer whitespace-nowrap ${
          flight.paused
            ? 'bg-[#0e2238]/75 border-[#38bdf8] text-[#bae6fd]'
            : 'bg-[#04060a]/50 border-white/20 text-[#e2ecfa] hover:border-[#38bdf8]'
        }`}
      >
        {flight.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
        {flight.paused ? 'Продолжить' : 'Пауза'}
      </button>

      <div className="flex items-center bg-[#04060a]/50 backdrop-blur-[2px] border border-white/15">
        {[0.25, 1, 4, 16].map((spd) => (
          <button
            key={spd}
            onClick={() => {
              shipAudio.play('click');
              onUpdateFlight((f) => ({ ...f, speedMult: spd }));
            }}
            className={`px-2 py-1 text-[11px] font-mono tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
              flight.speedMult === spd
                ? 'bg-[#17304d]/85 text-[#7dd3fc] font-semibold'
                : 'text-[#cbd5e1]/75 hover:text-white'
            }`}
          >
            {spd}×
          </button>
        ))}
      </div>
    </div>
  ) : (
    <button
      onClick={() => onNavigate('starmap')}
      className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-medium bg-[#0e263d]/65 backdrop-blur-[2px] border border-[#38bdf8]/70 text-[#e0f2fe] hover:bg-[#143554]/85 transition-colors cursor-pointer whitespace-nowrap"
    >
      <Compass className="w-3.5 h-3.5" />
      Выбрать цель на карте сектора
    </button>
  );

  // Subtle floating bottom flight HUD (shown ONLY while an interstellar flight is active)
  const bottomFlightHud = flight ? (
    <div className="bg-gradient-to-t from-[#04050a]/85 via-[#04050a]/45 to-transparent px-4 pt-8 pb-3 flex flex-col gap-2">
      {/* Slim 5-phase progress bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {PHASE_ORDER.map((ph) => {
            const isActive = kin?.phase === ph;
            const phaseDuration =
              ph === 'LIQUID_BURN'
                ? flight.plan.tau1
                : ph === 'ION_ACCEL'
                  ? flight.plan.tau2
                  : ph === 'CRUISE'
                    ? flight.plan.tau3
                    : ph === 'ION_DECEL'
                      ? flight.plan.tau4
                      : flight.plan.tau5;
            if (phaseDuration <= 1e-4 && !isActive) return null;
            const isLiquid = ph === 'LIQUID_BURN' || ph === 'LIQUID_BRAKE';
            const isCruise = ph === 'CRUISE';
            return (
              <span
                key={ph}
                className={
                  isActive
                    ? isLiquid
                      ? 'text-[#fde68a] font-semibold'
                      : isCruise
                        ? 'text-[#6ee7b7] font-semibold'
                        : 'text-[#7dd3fc] font-semibold'
                    : 'text-[#94a3b8]/75'
                }
              >
                {PHASE_LABELS[ph]} ({phaseDuration.toFixed(2)} л)
              </span>
            );
          })}
        </div>

        <div className="text-[#cbd5e1]">
          Год Земли: {(flight.startEarthYear + (kin?.t ?? 0)).toFixed(2)} · Борт τ:{' '}
          {(flight.startShipTau + liveTauRef.current).toFixed(2)} л
        </div>
      </div>

      {/* Hairline progress bar */}
      <div className="w-full h-1 bg-white/10 overflow-hidden">
        <div
          className="h-full bg-[#38bdf8] transition-[width] duration-150"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Compact unboxed live telemetry row */}
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 text-[11px] font-mono tabular-nums text-[#94a3b8] drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            LH2/LOX <strong className="text-[#f59e0b]">{liveLiq.toFixed(1)}/{caps.lh2Cap} т</strong>
          </span>
          <span>
            ION <strong className="text-[#38bdf8]">{liveIon.toFixed(1)}/{caps.ionCap} т</strong>
          </span>
          <span>
            Щит ISM{' '}
            <strong className={liveShield < 35 ? 'text-[#f87171]' : 'text-[#34d399]'}>
              {liveShield.toFixed(0)}%
            </strong>
          </span>
          <span>
            Стазис{' '}
            <strong className={liveStasisAvg > 65 ? 'text-[#f59e0b]' : 'text-[#cbd5e1]'}>
              {20 - awakeCount}/20 ({liveStasisAvg.toFixed(0)}%)
            </strong>
          </span>
          <span>
            Синтетики <strong className="text-[#cbd5e1]">{state.syntheticsWorking}/{state.syntheticsTotal}</strong>
          </span>
        </div>

        <div className="flex items-center gap-3">
          {liveShield < 30 && (
            <span className="inline-flex items-center gap-1 text-[#f87171]">
              <ShieldAlert className="w-3.5 h-3.5" /> Высокий износ щита
            </span>
          )}
          {progressPct >= 99.9 && (
            <span className="inline-flex items-center gap-1 text-[#34d399]">
              <CheckCircle2 className="w-3.5 h-3.5" /> Вход в систему...
            </span>
          )}
        </div>
      </div>
    </div>
  ) : undefined;

  const rogueAlert = state.enRouteRogueAlert;

  return (
    <div className="relative flex-1 w-full min-h-0 flex flex-col bg-[#04050a] overflow-hidden">
      <UnifiedSpaceViewport
        state={state}
        mode="interstellar"
        frameless
        onUpdateFlight={onUpdateFlight}
        onArrive={onArrive}
        onTriggerIncident={onTriggerIncident}
        onEnRouteRogueCheck={onEnRouteRogueCheck}
        liveTauRef={liveTauRef}
        onFlightHudTick={handleFlightHudTick}
        topLeftOverlay={topLeftLabels}
        topRightAction={topRightAction}
        bottomOverlay={bottomFlightHud}
        className="flex-1 w-full h-full min-h-0"
      />

      {/* Floating Onboard Gravitational-Bearing Rogue Discovery Banner */}
      {flight && rogueAlert && (
        <div className="pointer-events-auto absolute top-20 left-1/2 -translate-x-1/2 z-30 w-[min(92vw,540px)] bg-[#0b0e18]/92 backdrop-blur-md border border-[#f43f5e]/75 shadow-[0_8px_30px_rgba(0,0,0,0.75)] px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px] font-mono font-semibold text-[#fb7185] tracking-wide">
              <Radar className="w-4 h-4 shrink-0" />
              <span>
                ГРАВИ-ПЕЛЕНГ: ОБНАРУЖЕН БЛУЖДАЮЩИЙ ОБЪЕКТ В {rogueAlert.distanceLy.toFixed(2)} СВ.Л
              </span>
            </div>
            {onDismissRogueAlert && (
              <button
                onClick={() => {
                  shipAudio.play('click');
                  onDismissRogueAlert();
                }}
                className="text-[#8ba0bc] hover:text-white cursor-pointer"
                title="Скрыть уведомление"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="mt-1.5 text-sm font-semibold text-[#f1f5f9]">
            {rogueAlert.rogueName}{' '}
            <span className="text-[11px] font-mono font-normal text-[#fda4af]">
              (
              {rogueAlert.rogueKind === 'BROWN_DWARF'
                ? 'Коричневый карлик'
                : rogueAlert.rogueKind === 'ROGUE_SUPER_EARTH'
                  ? 'Блужд. суперземля'
                  : 'Блужд. газовый гигант'}
              )
            </span>
          </div>
          <p className="mt-1 text-[11.5px] text-[#cbd5e1]/90 leading-snug">
            ИК-датчики и гравиметр зафиксировали неизвестное холодное тело вблизи траектории.
            Координаты автоматически внесены на карту сектора.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {rogueAlert.canIntercept && onRedirectToRogue && (
              <button
                onClick={() => {
                  shipAudio.play('click');
                  onRedirectToRogue(rogueAlert.rogueId);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#3b0f22] border border-[#fb7185] text-[#ffe4e6] hover:bg-[#52142f] transition-colors cursor-pointer"
              >
                <Navigation className="w-3.5 h-3.5" />
                Перенацелиться на объект
              </button>
            )}
            {onDismissRogueAlert && (
              <button
                onClick={() => {
                  shipAudio.play('click');
                  onDismissRogueAlert();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0f172a] border border-[#334155] text-[#cbd5e1] hover:border-[#64748b] hover:text-white transition-colors cursor-pointer"
              >
                Записать координаты и лететь дальше
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
