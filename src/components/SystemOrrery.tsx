import React, { useEffect, useMemo, useState } from 'react';
import {
  Play,
  Pause,
  Crosshair,
  CheckSquare,
  Square,
  X,
  ArrowRight,
  Telescope,
  Map as MapIcon,
  Columns2,
  Sparkles,
  Building2,
  Orbit,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import { getSectorStars, generateStarSystem } from '../engine/galaxyGen';
import { getBodySurfaceSites } from '../engine/surfaceGen';
import {
  type InterplanetaryPlan,
  type OrbitAdjustPlan,
} from '../engine/orbitalPhysics';
import {
  TIME_SPEED_PRESETS,
  formatSystemClock,
  getShipMassBreakdown,
  isDockedAtEarthStation,
} from '../state/gameState';
import { shipAudio } from '../engine/sound';
import { UnifiedSpaceViewport } from './UnifiedSpaceViewport';
import { TacticalOrbitMap } from './TacticalOrbitMap';
import { OrbitPlannerPanel, type PlannerTab } from './OrbitPlannerPanel';
import type {
  CelestialBody,
  EngineMode,
  GameState,
  OrbitalControlMode,
  SasMode,
  ScreenId,
} from '../types/game';

interface SystemOrreryProps {
  state: GameState;
  onSetTimeSpeed: (speed: number) => void;
  onExecuteOrbitAdjust: (plan: OrbitAdjustPlan, autoWarp: boolean) => void;
  onExecuteInterplanetary: (plan: InterplanetaryPlan, autoWarp: boolean) => void;
  onCancelAutopilot: () => void;
  onToggleAutoWarp: (autoWarp: boolean) => void;
  onSetControlMode: (mode: OrbitalControlMode) => void;
  onSetSasMode: (sas: SasMode) => void;
  onSetEngineMode: (engine: EngineMode) => void;
  onSetThrottle: (throttle: number) => void;
  onManualAttitude: (dPitchRad: number, dYawRad: number) => void;
  onDismissChecklist: () => void;
  onNavigate: (screen: ScreenId) => void;
}

const KIND_LABELS: Record<CelestialBody['kind'], string> = {
  STAR: 'Звезда',
  ROCKY: 'Каменистая планета',
  TERRESTRIAL: 'Землеподобная планета',
  DWARF_PLANET: 'Карликовая планета',
  GAS_GIANT: 'Газовый гигант',
  ICE_GIANT: 'Ледяной гигант',
  ICE_MOON: 'Ледяной спутник',
  ROCKY_MOON: 'Скалистый спутник',
  ASTEROID_BELT: 'Пояс астероидов',
  ICE_BELT: 'Ледяной пояс',
  RING: 'Планетарные кольца',
  COMET: 'Комета',
};

type SystemViewMode = 'SPLIT' | 'OPTICAL' | 'MAP';

export const SystemOrrery: React.FC<SystemOrreryProps> = ({
  state,
  onSetTimeSpeed,
  onExecuteOrbitAdjust,
  onExecuteInterplanetary,
  onCancelAutopilot,
  onToggleAutoWarp,
  onSetControlMode,
  onSetSasMode,
  onSetEngineMode,
  onSetThrottle,
  onManualAttitude,
  onDismissChecklist,
  onNavigate,
}) => {
  const stars = useMemo(() => getSectorStars(), []);
  const currentStar = useMemo(
    () => stars.find((s) => s.id === state.currentStarId) || stars[0],
    [stars, state.currentStarId]
  );
  const system = useMemo(() => generateStarSystem(currentStar), [currentStar]);
  const mass = useMemo(() => getShipMassBreakdown(state), [state]);

  const [viewMode, setViewMode] = useState<SystemViewMode>('SPLIT');
  const [scaleMode, setScaleMode] = useState<'LOG' | 'LINEAR'>('LOG');
  const [selectedBodyId, setSelectedBodyId] = useState<string>(state.currentBodyId);
  const [slewNonce, setSlewNonce] = useState<number>(0);

  const [plannerTab, setPlannerTab] = useState<PlannerTab>('ORBIT');
  const [orbitPreview, setOrbitPreview] = useState<OrbitAdjustPlan | null>(null);
  const [transferPreview, setTransferPreview] = useState<InterplanetaryPlan | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const dockedAtEarth = isDockedAtEarthStation(state);
  const landmarkDoc = currentStar.landmark ? Boolean(state.documentedLandmarks[currentStar.id]) : false;

  // Sync selected body & auto-expand parent hierarchy when entering a system or selecting a moon
  useEffect(() => {
    if (!system.bodies.some((b) => b.id === selectedBodyId)) {
      setSelectedBodyId(state.currentBodyId);
    }
  }, [system.bodies, selectedBodyId, state.currentBodyId]);

  useEffect(() => {
    const bodyMap = new Map(system.bodies.map((b) => [b.id, b]));
    const toExpand: string[] = [];
    for (const startId of [selectedBodyId, state.currentBodyId]) {
      let cur = bodyMap.get(startId);
      while (cur?.parentBodyId) {
        toExpand.push(cur.parentBodyId);
        cur = bodyMap.get(cur.parentBodyId);
      }
    }
    if (toExpand.length > 0) {
      setExpandedIds((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of toExpand) {
          if (!next[id]) {
            next[id] = true;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [system.bodies, selectedBodyId, state.currentBodyId]);

  const currentBody = useMemo(
    () => system.bodies.find((b) => b.id === state.currentBodyId) || system.bodies[0],
    [system.bodies, state.currentBodyId]
  );
  const selectedBody = useMemo(
    () => system.bodies.find((b) => b.id === selectedBodyId) || currentBody,
    [system.bodies, selectedBodyId, currentBody]
  );

  const handleSlewToBody = (bodyId: string) => {
    setSelectedBodyId(bodyId);
    setSlewNonce((n) => n + 1);
    if (viewMode === 'MAP') {
      setViewMode('SPLIT');
    }
  };

  const isTransiting = Boolean(
    state.intraTransfer ||
      state.orbital?.autopilot?.kind === 'INTERPLANETARY' ||
      (state.orbital && state.orbital.parentId !== state.currentBodyId)
  );
  const selectedExp = state.bodyExploration[selectedBody.id];
  const selectedDss = state.bodyDss[selectedBody.id];
  const selectedSites = useMemo(() => getBodySurfaceSites(selectedBody), [selectedBody]);
  const probedSitesCount = useMemo(
    () => selectedSites.filter((s) => state.siteStates[s.id]?.probed).length,
    [selectedSites, state.siteStates]
  );
  const dssCoveragePct = Math.max(selectedDss?.coveragePct ?? 0, selectedExp?.orbitalScanPct ?? 0);
  const resourcesRevealed = selectedBody.kind === 'STAR' || dssCoveragePct >= 15 || probedSitesCount > 0;
  const isAtSelected =
    selectedBody.id === state.currentBodyId &&
    !isTransiting &&
    (!state.orbital || state.orbital.parentId === selectedBody.id);

  const selectedBodyCard = (
    <div className="bg-[#0b1018] border border-[#1c273a] p-3.5 flex flex-col gap-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] text-[#7c8ea6]">{KIND_LABELS[selectedBody.kind]}</div>
          <h2 className="text-sm font-semibold text-[#f1f5f9] mt-0.5 truncate">{selectedBody.name}</h2>
        </div>
        <div className="text-right text-xs flex flex-col items-end gap-1 shrink-0">
          <div className="text-[#38bdf8] font-semibold">
            {selectedBody.orbitAu > 0 ? `${selectedBody.orbitAu} а.е.` : 'Центр'}
          </div>
          {selectedBody.inHabitableZone && (
            <div className="text-[10.5px] text-[#34d399]">В зоне HZ</div>
          )}
          <button
            onClick={() => {
              shipAudio.play('click');
              handleSlewToBody(selectedBody.id);
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] bg-[#0e263d] border border-[#38bdf8]/60 text-[#bae6fd] hover:bg-[#143554] cursor-pointer whitespace-nowrap"
            title="Плавно навести оптический визор на это тело"
          >
            <Telescope className="w-3 h-3" />
            В прицел
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-xs border-y border-[#1c273a] py-2">
        <div>
          <div className="text-[10px] text-[#64748b]">ТЕМП.</div>
          <div className="text-[#e2ecfa]">{selectedBody.tempK} K</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748b]">ГРАВИТ.</div>
          <div className="text-[#e2ecfa]">{selectedBody.gravityG} g</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748b]">ВОДА</div>
          <div className="text-[#e2ecfa] truncate">{selectedBody.waterPresence}</div>
        </div>
      </div>

      <div className="text-[11.5px] flex flex-col gap-1">
        <div className="flex justify-between gap-2">
          <span className="text-[#7c8ea6]">Радиус / Масса:</span>
          <span className="text-[#cbd5e1] text-right font-mono tabular-nums">
            {selectedBody.radiusEarth.toFixed(2)} R⊕ · {selectedBody.massEarth.toFixed(2)} M⊕
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-[#7c8ea6]">Атмосфера:</span>
          <span className="text-[#cbd5e1] text-right truncate">{selectedBody.atmosphere}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-[#7c8ea6]">Ресурсы (DSS):</span>
          <span className={`text-right ${resourcesRevealed ? 'text-[#34d399]' : 'text-[#64748b]'}`}>
            {selectedBody.kind === 'STAR'
              ? 'Корональный ION (Буссард)'
              : !resourcesRevealed
                ? 'Скрыты (нужно зондирование DSS)'
                : selectedBody.kind === 'GAS_GIANT' || selectedBody.kind === 'ICE_GIANT'
                  ? `Неиссяк. ION · скан ${dssCoveragePct}% (${probedSitesCount}/${selectedSites.length})`
                  : `Неиссяк. · скан ${dssCoveragePct}% (${probedSitesCount}/${selectedSites.length} пров.)`}
          </span>
        </div>
        {selectedBody.beltSpectralType && (
          <div className="flex justify-between gap-2">
            <span className="text-[#7c8ea6]">Спектр. класс пояса:</span>
            <span className="text-[#fde68a] font-mono">
              {selectedBody.beltSpectralType}-тип (
              {selectedBody.beltSpectralType === 'C'
                ? 'углистый · лёд'
                : selectedBody.beltSpectralType === 'M'
                  ? 'металлический · редкие'
                  : 'силикатный · руда'}
              )
            </span>
          </div>
        )}
        {selectedBody.ringComposition && (
          <div className="flex justify-between gap-2">
            <span className="text-[#7c8ea6]">Состав колец:</span>
            <span className="text-[#7dd3fc]">
              {selectedBody.ringComposition === 'ICE'
                ? 'Водяной лёд (сбор в невесомости)'
                : selectedBody.ringComposition === 'METALLIC'
                  ? 'Металлические обломки (Rare/Iso)'
                  : 'Силикатные обломки (Ore/Rare)'}
            </span>
          </div>
        )}
        {selectedBody.tidallyLocked && (
          <div className="flex justify-between gap-2">
            <span className="text-[#7c8ea6]">Вращение:</span>
            <span className="text-[#f59e0b]">Приливный захват (терминатор)</span>
          </div>
        )}
        {selectedBody.isChemosyntheticOcean && (
          <div className="flex justify-between gap-2">
            <span className="text-[#7c8ea6]">Подлёдный океан:</span>
            <span className="text-[#34d399] font-semibold">Признаки хемосинтеза</span>
          </div>
        )}
        {selectedBody.trueEsi > 0 && (
          <div className="flex justify-between gap-2">
            <span className="text-[#7c8ea6]">Индекс ESI:</span>
            <span
              className={
                selectedExp && selectedExp.orbitalScanPct >= 100 && selectedBody.trueEsi >= 0.78
                  ? 'text-[#34d399] font-semibold'
                  : 'text-[#cbd5e1]'
              }
            >
              {selectedExp && selectedExp.orbitalScanPct >= 100
                ? `${selectedBody.trueEsi.toFixed(2)} ${selectedExp.certified ? '(Серт.)' : ''}`
                : 'Нужен скан'}
            </span>
          </div>
        )}
        <div className="flex justify-between gap-2 text-[10.5px] text-[#64748b]">
          <span>Масса корабля:</span>
          <span>груз {mass.cargoMassT.toFixed(0)} т · тяга ×{mass.accelFactor.toFixed(2)}g</span>
        </div>
      </div>

      {/* Action Area: Open Operations / Earth Shipyard or jump to Transfer Planner */}
      {isAtSelected ? (
        <div className="flex flex-col gap-1.5 pt-0.5">
          {dockedAtEarth && selectedBody.id === 'sol-earth' && (
            <button
              onClick={() => onNavigate('engineering')}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold bg-[#0e263d] border border-[#38bdf8] text-[#e0f2fe] hover:bg-[#153655] cursor-pointer"
            >
              <Building2 className="w-3.5 h-3.5 text-[#38bdf8]" />
              Орбитальная верфь · Док-1
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={() => onNavigate('operations')}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold bg-[#09291f] border border-[#34d399] text-[#a7f3d0] hover:bg-[#0d3b2c] cursor-pointer"
          >
            <Crosshair className="w-3.5 h-3.5" />
            Орбитальные операции
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <button
          onClick={() => {
            shipAudio.play('click');
            setPlannerTab('TRANSFER');
          }}
          className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold border cursor-pointer ${
            plannerTab === 'TRANSFER'
              ? 'bg-[#2a1707] border-[#f59e0b] text-[#fde68a]'
              : 'bg-[#0e263d] border-[#38bdf8]/70 text-[#bae6fd] hover:bg-[#143554]'
          }`}
        >
          <Orbit className="w-3.5 h-3.5" />
          {plannerTab === 'TRANSFER'
            ? `Траектория к ${selectedBody.name} в планировщике`
            : `Спланировать перелёт к ${selectedBody.name}`}
        </button>
      )}
    </div>
  );

  const childrenMap = useMemo(() => {
    const map = new Map<string, CelestialBody[]>();
    for (const b of system.bodies) {
      if (b.parentBodyId) {
        const list = map.get(b.parentBodyId) ?? [];
        list.push(b);
        map.set(b.parentBodyId, list);
      }
    }
    return map;
  }, [system.bodies]);

  const rootBodies = useMemo(
    () => system.bodies.filter((b) => !b.parentBodyId),
    [system.bodies]
  );

  const toggleExpand = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    shipAudio.play('click');
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderTreeRow = (b: CelestialBody, depth: number): React.ReactNode => {
    const kids = childrenMap.get(b.id) ?? [];
    const hasKids = kids.length > 0;
    const isExpanded = Boolean(expandedIds[b.id]);
    const isHere =
      b.id === state.currentBodyId &&
      !isTransiting &&
      (!state.orbital || state.orbital.parentId === b.id);
    const isSel = b.id === selectedBody.id;
    const exp = state.bodyExploration[b.id];

    const ringCount = kids.filter((k) => k.kind === 'RING').length;
    const satCount = kids.length - ringCount;
    const kidSummary =
      b.kind === 'STAR'
        ? `${kids.length} тел`
        : ringCount > 0 && satCount > 0
          ? `кольца+${satCount}`
          : ringCount > 0
            ? 'кольца'
            : `${satCount} сп.`;

    return (
      <React.Fragment key={b.id}>
        <div
          className={`flex items-stretch border transition-colors ${
            isSel
              ? 'bg-[#0e263d] border-[#38bdf8] text-white'
              : 'bg-[#04060a] border-[#182233] text-[#94a3b8] hover:border-[#2b3b56]'
          }`}
          style={{ marginLeft: depth * 12 }}
        >
          {hasKids ? (
            <button
              onClick={(e) => toggleExpand(b.id, e)}
              className="px-1.5 flex items-center justify-center text-[#7c8ea6] hover:text-white border-r border-[#182233]/70 cursor-pointer shrink-0"
              title={isExpanded ? 'Свернуть спутники' : 'Раскрыть спутники'}
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
          ) : (
            <div className="w-2 shrink-0" />
          )}

          <button
            onClick={() => {
              shipAudio.play('click');
              setSelectedBodyId(b.id);
            }}
            onDoubleClick={() => handleSlewToBody(b.id)}
            className="flex-1 text-left px-2 py-1.5 text-xs flex items-center justify-between gap-2 min-w-0 cursor-pointer"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-2.5 h-2.5 shrink-0 ${
                  b.kind === 'RING' ? 'rounded-full border-2 bg-transparent' : 'rounded-full'
                }`}
                style={
                  b.kind === 'RING'
                    ? { borderColor: b.color }
                    : { backgroundColor: b.color }
                }
              />
              <span className="truncate">{b.name}</span>
              {b.beltSpectralType && (
                <span className="text-[9.5px] font-mono text-[#fde68a] shrink-0">
                  [{b.beltSpectralType}]
                </span>
              )}
              {b.retrograde && (
                <span className="text-[9.5px] font-mono text-[#c084fc] shrink-0">ретро</span>
              )}
              {b.kind === 'COMET' && b.eccentricity && (
                <span className="text-[9.5px] font-mono text-[#7dd3fc] shrink-0">
                  e={b.eccentricity.toFixed(2)}
                </span>
              )}
            </div>

            <div className="text-[10px] shrink-0 flex items-center gap-1.5 font-mono tabular-nums">
              {hasKids && <span className="text-[#7c8ea6]">[{kidSummary}]</span>}
              {isHere && <span className="text-[#38bdf8] font-semibold">SOI</span>}
              {exp?.certified && <span className="text-[#34d399] font-semibold">ESI {b.trueEsi}</span>}
              {!isHere && !exp?.certified && depth === 0 && (
                <span className="text-[#64748b]">
                  {b.orbitAu > 0 ? `${b.orbitAu} а.е.` : b.kind === 'STAR' ? 'Звезда' : 'Центр'}
                </span>
              )}
            </div>
          </button>
        </div>

        {hasKids && isExpanded && kids.map((child) => renderTreeRow(child, depth + 1))}
      </React.Fragment>
    );
  };

  const bodiesListCard = (
    <div className="bg-[#0b1018] border border-[#1c273a] p-3.5 flex flex-col gap-2">
      <div className="flex items-center justify-between text-[11px] text-[#7c8ea6]">
        <span>ИЕРАРХИЯ ТЕЛ ({system.bodies.length})</span>
        <span className="text-[10px] text-[#586c86]">▶ спутники · 2×клик — визор</span>
      </div>
      <div className="flex flex-col gap-1 max-h-[300px] overflow-y-auto pr-1">
        {rootBodies.map((b) => renderTreeRow(b, 0))}
      </div>
    </div>
  );

  const plannerCard = (
    <OrbitPlannerPanel
      state={state}
      star={currentStar}
      system={system}
      selectedBodyId={selectedBody.id}
      activeTab={plannerTab}
      onChangeTab={setPlannerTab}
      onOrbitPreviewChange={setOrbitPreview}
      onTransferPreviewChange={setTransferPreview}
      onExecuteOrbitAdjust={onExecuteOrbitAdjust}
      onExecuteInterplanetary={onExecuteInterplanetary}
      onCancelAutopilot={onCancelAutopilot}
      onToggleAutoWarp={onToggleAutoWarp}
      onSetControlMode={onSetControlMode}
      onSetSasMode={onSetSasMode}
      onSetEngineMode={onSetEngineMode}
      onSetThrottle={onSetThrottle}
      onManualAttitude={onManualAttitude}
    />
  );

  return (
    <div className="flex flex-col gap-3 p-4 max-w-[1440px] mx-auto w-full">
      {/* Dismissible First-Steps Checklist */}
      {!state.checklist.dismissed && (
        <div className="bg-[#0b1018] border border-[#24344d] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <div className="text-xs font-semibold text-[#38bdf8]">
              СТАРТОВЫЙ ЧЕКЛИСТ ЭКСПЕДИЦИИ (SOL · 2950.0)
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[#94a3b8]">
              <span className="inline-flex items-center gap-1.5">
                {state.checklist.inspectedSol ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[#34d399]" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-[#586c86]" />
                )}
                1. Изучить карту Солнечной системы
              </span>
              <span className="inline-flex items-center gap-1.5">
                {state.checklist.gatheredResource ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[#34d399]" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-[#586c86]" />
                )}
                2. Добыть лёд/ION у Европы, пояса или Юпитера (опционально)
              </span>
              <span className="inline-flex items-center gap-1.5">
                {state.checklist.scannedStar ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[#34d399]" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-[#586c86]" />
                )}
                3. Просканировать ближайшую звезду на [1] Карте сектора
              </span>
              <span className="inline-flex items-center gap-1.5">
                {state.checklist.completedFirstJump ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[#34d399]" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-[#586c86]" />
                )}
                4. Выполнить первый релятивистский перелёт (напр. к Альфе Центавра)
              </span>
            </div>
          </div>
          <button
            onClick={onDismissChecklist}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-[#7c8ea6] hover:text-white border border-[#1c273a] bg-[#04060a] cursor-pointer whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            Скрыть
          </button>
        </div>
      )}

      {/* System Header & Workspace Mode Bar */}
      <div className="bg-[#0b1018] border border-[#1c273a] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs flex flex-wrap items-center gap-2">
          <span className="text-[#e2ecfa] font-semibold">СИСТЕМА: {currentStar.name}</span>
          {currentStar.starSubtypeLabel && (
            <>
              <span className="text-[#586c86]">·</span>
              <span className={currentStar.isRogue ? 'text-[#fb7185] font-semibold' : 'text-[#f59e0b]'}>
                {currentStar.starSubtypeLabel}
              </span>
            </>
          )}
          {currentStar.binaryType === 'CLOSE_P' && (
            <>
              <span className="text-[#586c86]">·</span>
              <span className="text-[#fde68a]">Двойная P-типа</span>
            </>
          )}
          {currentStar.binaryType === 'WIDE_S' && (
            <>
              <span className="text-[#586c86]">·</span>
              <span className="text-[#fde68a]">Двойная S-типа (A+B)</span>
            </>
          )}
          {!currentStar.isRogue && (
            <>
              <span className="text-[#586c86]">·</span>
              <span className="text-[#34d399]">
                Зона HZ: {system.hzInnerAu}–{system.hzOuterAu} а.е.
              </span>
            </>
          )}
          <span className="text-[#586c86]">·</span>
          <span className="text-[#7dd3fc] font-medium">{formatSystemClock(state.systemDay)}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Dual-Panel / Single-Panel Switcher */}
          <div className="flex border border-[#1c273a] bg-[#04060a]">
            <button
              onClick={() => {
                shipAudio.play('click');
                setViewMode('SPLIT');
              }}
              className={`px-2.5 py-1 text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                viewMode === 'SPLIT'
                  ? 'bg-[#0e263d] text-[#7dd3fc] font-semibold'
                  : 'text-[#7c8ea6] hover:text-white'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              Визор + Карта
            </button>
            <button
              onClick={() => {
                shipAudio.play('click');
                setViewMode('OPTICAL');
              }}
              className={`px-2.5 py-1 text-xs inline-flex items-center gap-1.5 border-x border-[#1c273a] cursor-pointer whitespace-nowrap ${
                viewMode === 'OPTICAL'
                  ? 'bg-[#0e263d] text-[#7dd3fc] font-semibold'
                  : 'text-[#7c8ea6] hover:text-white'
              }`}
            >
              <Telescope className="w-3.5 h-3.5" />
              Иллюминатор 1:1
            </button>
            <button
              onClick={() => {
                shipAudio.play('click');
                setViewMode('MAP');
              }}
              className={`px-2.5 py-1 text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                viewMode === 'MAP'
                  ? 'bg-[#0e263d] text-[#7dd3fc] font-semibold'
                  : 'text-[#7c8ea6] hover:text-white'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              Карта орбит
            </button>
          </div>

          {/* Time speed controls */}
          <div className="flex items-center border border-[#1c273a] bg-[#04060a] overflow-x-auto">
            {TIME_SPEED_PRESETS.map((preset) => {
              const active = Math.abs(state.systemTimeSpeed - preset.daysPerSec) < 1e-8;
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
                  ) : preset.id === '1s' ? (
                    <Play className="w-3 h-3" />
                  ) : null}
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Landmark Expedition Banner */}
      {currentStar.landmark && (
        <div className="bg-[#110c21] border border-[#a855f7]/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[#c084fc] shrink-0" />
            <div className="min-w-0">
              <span className="text-[#e9d5ff] font-semibold">
                ДОСТОПРИМЕЧАТЕЛЬНОСТЬ: {currentStar.landmark.subtitle}
              </span>
              <span className="text-[#a78bfa] ml-2">
                {landmarkDoc ? '· Задокументировано' : `· Награда +${currentStar.landmark.scienceReward} Data`}
              </span>
            </div>
          </div>
          <button
            onClick={() => onNavigate('operations')}
            className="px-2.5 py-1 text-xs font-semibold bg-[#221442] border border-[#c084fc] text-[#f3e8ff] hover:bg-[#311c5e] cursor-pointer whitespace-nowrap"
          >
            {landmarkDoc ? 'К операциям →' : 'Научная съёмка в [4] Операциях →'}
          </button>
        </div>
      )}

      {/* Workspace Stage */}
      {viewMode === 'SPLIT' ? (
        <>
          {/* Dual-Panel Stage: 1:1 True-Scale Optical Viewport (7 cols) + KSP Vector Map (5 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            <div className="lg:col-span-7 flex">
              <UnifiedSpaceViewport
                state={state}
                mode="system"
                selectedBodyId={selectedBody.id}
                onSelectBody={setSelectedBodyId}
                slewNonce={slewNonce}
                onSetControlMode={onSetControlMode}
                onSetSasMode={onSetSasMode}
                onSetEngineMode={onSetEngineMode}
                onSetThrottle={onSetThrottle}
                onManualAttitude={onManualAttitude}
                className="w-full h-[clamp(320px,54dvh,540px)]"
              />
            </div>
            <div className="lg:col-span-5 flex">
              <TacticalOrbitMap
                state={state}
                star={currentStar}
                system={system}
                selectedBodyId={selectedBody.id}
                scaleMode={scaleMode}
                onChangeScaleMode={setScaleMode}
                onSelectBody={setSelectedBodyId}
                onSlewToBody={handleSlewToBody}
                orbitPreview={orbitPreview}
                transferPreview={transferPreview}
                className="w-full h-[clamp(320px,54dvh,540px)]"
              />
            </div>
          </div>

          {/* Orbit & Transfer Planner + Target Telemetry + System Bodies Deck */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            <div className="lg:col-span-6">{plannerCard}</div>
            <div className="lg:col-span-3">{selectedBodyCard}</div>
            <div className="lg:col-span-3">{bodiesListCard}</div>
          </div>
        </>
      ) : viewMode === 'OPTICAL' ? (
        /* Full-Width Expanded 1:1 Optical Viewport + Planner & Telemetry Deck Below */
        <div className="flex flex-col gap-3">
          <UnifiedSpaceViewport
            state={state}
            mode="system"
            selectedBodyId={selectedBody.id}
            onSelectBody={setSelectedBodyId}
            slewNonce={slewNonce}
            onSetControlMode={onSetControlMode}
            onSetSasMode={onSetSasMode}
            onSetEngineMode={onSetEngineMode}
            onSetThrottle={onSetThrottle}
            onManualAttitude={onManualAttitude}
            className="w-full h-[clamp(340px,calc(100dvh-180px),860px)]"
          />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            <div className="lg:col-span-6">{plannerCard}</div>
            <div className="lg:col-span-3">{selectedBodyCard}</div>
            <div className="lg:col-span-3">{bodiesListCard}</div>
          </div>
        </div>
      ) : (
        /* Map-Only Expanded Stage (7 cols) + Planner & Telemetry Sidebar (5 cols) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <div className="lg:col-span-7">
            <TacticalOrbitMap
              state={state}
              star={currentStar}
              system={system}
              selectedBodyId={selectedBody.id}
              scaleMode={scaleMode}
              onChangeScaleMode={setScaleMode}
              onSelectBody={setSelectedBodyId}
              onSlewToBody={handleSlewToBody}
              orbitPreview={orbitPreview}
              transferPreview={transferPreview}
              className="w-full h-[520px] lg:h-[640px]"
            />
          </div>

          <div className="lg:col-span-5 flex flex-col gap-3">
            {plannerCard}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
              {selectedBodyCard}
              {bodiesListCard}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
