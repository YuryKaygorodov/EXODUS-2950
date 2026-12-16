import React, { useMemo, useState } from 'react';
import { Globe, Radio, ScrollText, RotateCcw, CheckCircle2, Sparkles, Flame } from 'lucide-react';
import { getSectorStars, generateStarSystem } from '../engine/galaxyGen';
import type { CelestialBody, GameState, LogEntry } from '../types/game';

interface ArchiveLogProps {
  state: GameState;
  onResetExpedition: () => void;
}

interface CatalogRow {
  starName: string;
  starDistLy: number;
  body: CelestialBody;
  orbitalScanPct: number;
  deepScanPct: number;
  certified: boolean;
}

export const ArchiveLog: React.FC<ArchiveLogProps> = ({ state, onResetExpedition }) => {
  const [worldFilter, setWorldFilter] = useState<'ALL' | 'HZ' | 'CERTIFIED'>('ALL');
  const [logFilter, setLogFilter] = useState<'ALL' | LogEntry['category']>('ALL');
  const [confirmReset, setConfirmReset] = useState<boolean>(false);

  const stars = useMemo(() => getSectorStars(), []);
  const landmarkStars = useMemo(() => stars.filter((s) => Boolean(s.landmark)), [stars]);
  const rogueStars = useMemo(() => stars.filter((s) => Boolean(s.isRogue)), [stars]);
  const discoveredRogues = useMemo(
    () =>
      rogueStars.filter(
        (s) => state.discoveredRogueIds.includes(s.id) || state.visitedStarIds.includes(s.id)
      ),
    [rogueStars, state.discoveredRogueIds, state.visitedStarIds]
  );
  const chemoList = useMemo(
    () => Object.entries(state.chemosyntheticDiscoveries),
    [state.chemosyntheticDiscoveries]
  );

  // Build catalog of all scanned planetary bodies across all visited systems
  const scannedWorlds = useMemo(() => {
    const rows: CatalogRow[] = [];
    for (const starId of state.visitedStarIds) {
      const star = stars.find((s) => s.id === starId);
      if (!star) continue;
      const sys = generateStarSystem(star);
      for (const body of sys.bodies) {
        const exp = state.bodyExploration[body.id];
        if (!exp || exp.orbitalScanPct <= 0) continue;
        rows.push({
          starName: star.name,
          starDistLy: star.distFromSol,
          body,
          orbitalScanPct: exp.orbitalScanPct,
          deepScanPct: exp.deepScanPct,
          certified: exp.certified,
        });
      }
    }
    return rows.sort((a, b) => b.body.trueEsi - a.body.trueEsi);
  }, [state.visitedStarIds, state.bodyExploration, stars]);

  const filteredWorlds = useMemo(() => {
    return scannedWorlds.filter((w) => {
      if (worldFilter === 'HZ') return w.body.inHabitableZone;
      if (worldFilter === 'CERTIFIED') return w.certified;
      return true;
    });
  }, [scannedWorlds, worldFilter]);

  const filteredLog = useMemo(() => {
    if (logFilter === 'ALL') return state.log;
    return state.log.filter((l) => l.category === logFilter);
  }, [state.log, logFilter]);

  return (
    <div className="flex flex-col gap-4 p-4 max-w-[1440px] mx-auto w-full">
      {/* Expedition Telemetry Statistics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-[#0b1018] border border-[#1c273a] p-3.5">
          <div className="text-[10.5px] text-[#7c8ea6]">ТЕКУЩИЙ ГОД ЗЕМЛИ</div>
          <div className="text-xl font-semibold text-[#e2ecfa] mt-0.5">{state.earthYear.toFixed(2)}</div>
          <div className="text-[10.5px] text-[#64748b]">Бортовое τ: {state.shipTau.toFixed(2)} лет</div>
        </div>
        <div className="bg-[#0b1018] border border-[#1c273a] p-3.5">
          <div className="text-[10.5px] text-[#7c8ea6]">ПРОЙДЕНО ДИСТАНЦИИ</div>
          <div className="text-xl font-semibold text-[#38bdf8] mt-0.5">
            {state.stats.totalDistanceLy.toFixed(1)} <span className="text-xs font-normal text-[#7c8ea6]">св.л</span>
          </div>
          <div className="text-[10.5px] text-[#64748b]">
            Прыжков: {state.stats.jumpsCompleted} · Систем: {state.visitedStarIds.length}/{stars.length}
          </div>
        </div>
        <div className="bg-[#0b1018] border border-[#1c273a] p-3.5">
          <div className="text-[10.5px] text-[#7c8ea6]">ИЗУЧЕНО ПЛАНЕТ</div>
          <div className="text-xl font-semibold text-[#e2ecfa] mt-0.5">{scannedWorlds.length}</div>
          <div className="text-[10.5px] text-[#64748b]">Секторных сканов: {Object.keys(state.longRangeScans).length}</div>
        </div>
        <div className="bg-[#0b1018] border border-[#1c273a] p-3.5">
          <div className="text-[10.5px] text-[#7c8ea6]">МИРЫ / ДОСТОПРИМ.</div>
          <div className="text-xl font-semibold text-[#34d399] mt-0.5">
            {state.stats.worldsCertified}{' '}
            <span className="text-xs font-normal text-[#64748b]">/</span>{' '}
            <span className="text-[#c084fc]">
              {state.stats.landmarksDocumented}/{landmarkStars.length}
            </span>
          </div>
          <div className="text-[10.5px] text-[#64748b]">Радиопакетов к Земле: {state.radioPackets.length}</div>
        </div>
        <div className="bg-[#0b1018] border border-[#1c273a] p-3.5 flex flex-col justify-between">
          <div>
            <div className="text-[10.5px] text-[#7c8ea6]">АВТОСОХРАНЕНИЕ</div>
            <div className="text-xs text-[#34d399] mt-0.5">Локальное хранилище активно</div>
          </div>
          {!confirmReset ? (
            <button
              onClick={() => setConfirmReset(true)}
              className="mt-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-[11px] bg-[#1a0d10] border border-[#f87171]/50 text-[#fca5a5] hover:bg-[#2a1218] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Начать заново
            </button>
          ) : (
            <div className="mt-2 flex items-center gap-1.5">
              <button
                onClick={() => {
                  setConfirmReset(false);
                  onResetExpedition();
                }}
                className="flex-1 py-1 text-[11px] font-semibold bg-[#7f1d1d] border border-[#f87171] text-white cursor-pointer"
              >
                Подтвердить
              </button>
              <button
                onClick={() => setConfirmReset(false)}
                className="flex-1 py-1 text-[11px] bg-[#111826] border border-[#2b3b56] text-[#cbd5e1] cursor-pointer"
              >
                Отмена
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Cosmic Landmarks Expedition Goals Tracker */}
      <div className="bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c273a] pb-2.5">
          <h2 className="text-sm font-semibold text-[#e2ecfa] inline-flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#c084fc]" />
            ЦЕЛИ ЭКСПЕДИЦИИ: КОСМИЧЕСКИЕ ДОСТОПРИМЕЧАТЕЛЬНОСТИ ({state.stats.landmarksDocumented} / {landmarkStars.length})
          </h2>
          <span className="text-xs text-[#7c8ea6]">
            Сверхгиганты, туманности, пульсары и звёздные скопления
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          {landmarkStars.map((st) => {
            const lm = st.landmark!;
            const doc = Boolean(state.documentedLandmarks[st.id]);
            const vis = state.visitedStarIds.includes(st.id);
            return (
              <div
                key={st.id}
                className={`p-3 border flex flex-col justify-between gap-2 ${
                  doc
                    ? 'bg-[#081c16] border-[#34d399]/60'
                    : vis
                      ? 'bg-[#100b21] border-[#a855f7]/60'
                      : 'bg-[#06090f] border-[#182233]'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-1.5">
                    <span className="font-semibold text-[#f1f5f9] leading-snug">{st.name}</span>
                    <span className="text-[10.5px] text-[#8ba0bc] shrink-0">{Math.round(st.distFromSol)} св.л</span>
                  </div>
                  <div className="text-[10.5px] text-[#c084fc] mt-0.5">{lm.subtitle}</div>
                </div>
                <div className="flex items-center justify-between text-[10.5px] pt-1.5 border-t border-[#161f30]">
                  <span className="text-[#7c8ea6]">+{lm.scienceReward} Data</span>
                  {doc ? (
                    <span className="text-[#34d399] font-semibold inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Изучена
                    </span>
                  ) : vis ? (
                    <span className="text-[#38bdf8] font-semibold">Посещена</span>
                  ) : (
                    <span className="text-[#64748b]">Не изучена</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Dark Space Rogue Objects & Chemosynthetic Biospheres */}
      <div className="bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c273a] pb-2.5">
          <h2 className="text-sm font-semibold text-[#e2ecfa] inline-flex items-center gap-2">
            <Flame className="w-4 h-4 text-[#fb7185]" />
            ТЁМНЫЙ КОСМОС И ХЕМОСИНТЕЗ ({discoveredRogues.length} / {rogueStars.length} объектов · {chemoList.length} биосфер)
          </h2>
          <span className="text-xs text-[#7c8ea6]">
            Обнаруживаются через ИК-обзор в [1] КАРТА СЕКТОРА или грави-пеленг в полёте
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
          <div className="lg:col-span-8 flex flex-col gap-2">
            <div className="text-[11px] text-[#fda4af] font-semibold">ОТКРЫТЫЕ БЛУЖДАЮЩИЕ ОБЪЕКТЫ</div>
            {discoveredRogues.length === 0 ? (
              <div className="bg-[#06090f] border border-[#182233] p-3 text-[#7c8ea6] font-sans-tech">
                Пока не открыто ни одного блуждающего тела. Переключите [1] КАРТА СЕКТОРА в режим «ИК-ПОИСК ТЁМНЫХ ТЕЛ» и просканируйте пустой космос.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {discoveredRogues.map((r) => {
                  const vis = state.visitedStarIds.includes(r.id);
                  return (
                    <div
                      key={r.id}
                      className={`p-2.5 border ${
                        vis ? 'bg-[#1c0b16] border-[#fb7185]/70' : 'bg-[#06090f] border-[#291724]'
                      }`}
                    >
                      <div className="font-semibold text-[#ffe4e6] truncate">{r.name}</div>
                      <div className="text-[10.5px] text-[#fda4af] mt-0.5">
                        {r.rogueKind === 'BROWN_DWARF'
                          ? 'Коричневый карлик'
                          : r.rogueKind === 'ROGUE_SUPER_EARTH'
                            ? 'Блужд. суперземля'
                            : 'Блужд. гигант'}{' '}
                        · {r.distFromSol.toFixed(1)} св.л
                      </div>
                      <div className="text-[10.5px] mt-1 text-[#94a3b8]">
                        {vis ? <span className="text-[#34d399]">Посещён</span> : 'Нанесён на карту'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-4 flex flex-col gap-2">
            <div className="text-[11px] text-[#2dd4bf] font-semibold">ХЕМОСИНТЕТИЧЕСКИЕ ОКЕАНЫ</div>
            {chemoList.length === 0 ? (
              <div className="bg-[#06090f] border border-[#182233] p-3 text-[#7c8ea6] font-sans-tech">
                Подлёдные океаны у тёмных гигантов и коричневых карликов, сертифицированные ксенобиологами.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {chemoList.map(([id, item]) => (
                  <div key={id} className="bg-[#06181a] border border-[#2dd4bf]/60 p-2.5">
                    <div className="font-semibold text-[#ccfbf1]">{item.bodyName}</div>
                    <div className="text-[10.5px] text-[#5eead4]">
                      {item.starName} · год {item.earthYear.toFixed(1)} · +{item.dataEarned} Data
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Earth Radio Transmission Tracker */}
      <div className="bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between border-b border-[#1c273a] pb-2.5">
          <h2 className="text-sm font-semibold text-[#e2ecfa] inline-flex items-center gap-2">
            <Radio className="w-4 h-4 text-[#34d399]" />
            РАДИОСИГНАЛЫ ОТКРЫТИЙ, НАПРАВЛЕННЫЕ К ЗЕМЛЕ (СКОРОСТЬ c)
          </h2>
          <span className="text-xs text-[#7c8ea6]">{state.radioPackets.length} передач</span>
        </div>

        {state.radioPackets.length === 0 ? (
          <div className="text-xs text-[#7c8ea6] font-sans-tech py-3">
            Пока не отправлено ни одного научного радиопакета. Сертифицируйте пригодную планету (ESI ≥ 0.78) или проведите научную съёмку космической достопримечательности.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {state.radioPackets.map((pkt) => {
              const lyTraveled = Math.max(0, state.earthYear - pkt.sentEarthYear);
              const lyRemaining = Math.max(0, pkt.distanceLy - lyTraveled);
              const pct = pkt.distanceLy > 0 ? Math.min(100, (lyTraveled / pkt.distanceLy) * 100) : 100;
              const delivered = lyRemaining <= 0.01;
              const isLandmarkPkt = pkt.kind === 'LANDMARK';

              return (
                <div key={pkt.id} className="bg-[#06090f] border border-[#182233] p-3 text-xs flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[#f1f5f9]">{pkt.bodyName}</div>
                      <div className="text-[11px] text-[#7c8ea6]">
                        {pkt.starName} · {pkt.distanceLy.toFixed(1)} св.л от Земли
                      </div>
                    </div>
                    {isLandmarkPkt ? (
                      <span className="text-[#c084fc] font-bold shrink-0">ДОСТОПРИМ.</span>
                    ) : pkt.kind === 'CHEMOSYNTHETIC' ? (
                      <span className="text-[#2dd4bf] font-bold shrink-0">ХЕМОСИНТЕЗ</span>
                    ) : (
                      <span className="text-[#34d399] font-bold shrink-0">ESI {pkt.esi.toFixed(2)}</span>
                    )}
                  </div>

                  <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
                    <div
                      className={delivered ? 'h-full bg-[#34d399]' : 'h-full bg-[#38bdf8]'}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="flex justify-between text-[11px] text-[#8ba0bc]">
                    <span>Отправлен: {pkt.sentEarthYear.toFixed(1)}</span>
                    {delivered ? (
                      <span className="text-[#34d399] inline-flex items-center gap-1 font-semibold">
                        <CheckCircle2 className="w-3 h-3" /> Принят Землёй ({pkt.arrivalEarthYear.toFixed(1)})
                      </span>
                    ) : (
                      <span className="text-[#38bdf8]">
                        Осталось {lyRemaining.toFixed(1)} св.л (год {pkt.arrivalEarthYear.toFixed(1)})
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom 2-Column Split: Discovered Worlds Catalog + Expedition Chronicle */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Catalog of Studied Worlds */}
        <div className="lg:col-span-7 bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c273a] pb-2.5">
            <h2 className="text-sm font-semibold text-[#e2ecfa] inline-flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#38bdf8]" />
              КАТАЛОГ ИЗУЧЕННЫХ МИРОВ
            </h2>
            <div className="flex gap-1">
              {(
                [
                  ['ALL', 'Все'],
                  ['HZ', 'В зоне HZ'],
                  ['CERTIFIED', 'Сертифицированные'],
                ] as const
              ).map(([id, lbl]) => (
                <button
                  key={id}
                  onClick={() => setWorldFilter(id)}
                  className={`px-2.5 py-1 text-xs border cursor-pointer ${
                    worldFilter === id
                      ? 'bg-[#0e263d] border-[#38bdf8] text-[#bae6fd]'
                      : 'bg-[#04060a] border-[#1c273a] text-[#7c8ea6]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#1c273a] text-[10.5px] text-[#64748b]">
                  <th className="py-2 pr-3 font-medium">ПЛАНЕТА / СИСТЕМА</th>
                  <th className="py-2 px-2 font-medium">ESI</th>
                  <th className="py-2 px-2 font-medium">ТЕМП.</th>
                  <th className="py-2 px-2 font-medium">ВОДА</th>
                  <th className="py-2 pl-2 font-medium text-right">СКАН / СТАТУС</th>
                </tr>
              </thead>
              <tbody>
                {filteredWorlds.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-[#64748b]">
                      Нет планет по выбранному фильтру.
                    </td>
                  </tr>
                ) : (
                  filteredWorlds.map((row) => (
                    <tr key={row.body.id} className="border-b border-[#131b29] hover:bg-[#080d15]">
                      <td className="py-2 pr-3">
                        <div className="text-[#e2ecfa] font-medium">{row.body.name}</div>
                        <div className="text-[10.5px] text-[#64748b]">
                          {row.starName} · {row.starDistLy.toFixed(1)} св.л
                        </div>
                      </td>
                      <td
                        className={`py-2 px-2 font-semibold ${
                          row.body.trueEsi >= 0.78
                            ? 'text-[#34d399]'
                            : row.body.trueEsi >= 0.55
                              ? 'text-[#f59e0b]'
                              : 'text-[#94a3b8]'
                        }`}
                      >
                        {row.orbitalScanPct >= 100 ? row.body.trueEsi.toFixed(2) : '—'}
                      </td>
                      <td className="py-2 px-2 text-[#cbd5e1]">{row.body.tempK} K</td>
                      <td className="py-2 px-2 text-[#8ba0bc]">{row.body.waterPresence}</td>
                      <td className="py-2 pl-2 text-right">
                        {row.certified ? (
                          <span className="text-[#34d399] font-semibold">СЕРТИФИЦИРОВАН</span>
                        ) : (
                          <span className="text-[#7c8ea6]">
                            Орб {row.orbitalScanPct}% · Глуб {row.deepScanPct}%
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Chronological Expedition Log */}
        <div className="lg:col-span-5 bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c273a] pb-2.5">
            <h2 className="text-sm font-semibold text-[#e2ecfa] inline-flex items-center gap-2">
              <ScrollText className="w-4 h-4 text-[#f59e0b]" />
              БОРТОВОЙ ЖУРНАЛ (С 2950.0)
            </h2>
            <select
              value={logFilter}
              onChange={(e) => setLogFilter(e.target.value as 'ALL' | LogEntry['category'])}
              className="bg-[#04060a] border border-[#1c273a] text-xs text-[#cbd5e1] px-2 py-1 outline-none cursor-pointer"
            >
              <option value="ALL">Все записи</option>
              <option value="NAV">Навигация</option>
              <option value="SCI">Наука</option>
              <option value="OPS">Операции</option>
              <option value="CREW">Экипаж</option>
              <option value="ENG">Инженерия</option>
              <option value="ALERT">Инциденты</option>
            </select>
          </div>

          <div className="flex flex-col gap-2 max-h-[380px] overflow-y-auto pr-1 text-xs">
            {filteredLog.map((entry) => (
              <div key={entry.id} className="bg-[#06090f] border border-[#151e2e] p-2.5">
                <div className="flex items-center justify-between text-[10.5px] text-[#64748b] mb-1">
                  <span>
                    Земля {entry.earthYear.toFixed(2)} · Борт τ {entry.shipTau.toFixed(2)} л
                  </span>
                  <span
                    className={
                      entry.category === 'ALERT'
                        ? 'text-[#f87171] font-semibold'
                        : entry.category === 'SCI'
                          ? 'text-[#34d399] font-semibold'
                          : entry.category === 'NAV'
                            ? 'text-[#38bdf8] font-semibold'
                            : 'text-[#8ba0bc]'
                    }
                  >
                    {entry.category}
                  </span>
                </div>
                <div className="text-[#cbd5e1] font-sans-tech leading-snug">{entry.message}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
