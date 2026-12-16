import type { ActiveIncident, GameState } from '../types/game';

/**
 * Generates rare, realistic hard-sci-fi technical incidents during relativistic flight or orbital ops.
 * No aliens, pirates, or combat — purely astrophysical and engineering challenges.
 */

export function createInterstellarIncident(
  state: GameState,
  beta: number,
  tauElapsed: number
): ActiveIncident {
  const id = `inc-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const isDust = beta > 0.25 && Math.random() < 0.58;

  if (isDust) {
    const gamma = 1 / Math.sqrt(Math.max(1e-6, 1 - beta * beta));
    return {
      id,
      kind: 'ISM_DUST',
      title: 'Плотное пылевое облако межзвёздной среды (ISM)',
      description:
        'Передние сенсоры зафиксировали локальное уплотнение межзвёздной пыли и нейтрального водорода по курсу корабля. На текущей скорости релятивистские столкновения перегружают лобовой щит.',
      telemetryNote: `β = ${beta.toFixed(4)} · γ = ${gamma.toFixed(2)} · Щит ISM: ${Math.round(state.shieldPct)}%`,
      options: [
        {
          id: 'boost_shield',
          label: 'Форсировать магнитную ловушку и лазерную очистку',
          detail: 'Расходует часть рабочего тела реактора (ION), полностью сохраняя целостность щита и корпуса.',
          costHint: '-14 т ION · Щит -3%',
          disabled: state.resources.ionFuel < 14,
        },
        {
          id: 'reroute_synths',
          label: 'Направить синтетиков на экстренное охлаждение щита',
          detail: 'Снижает эрозию лобовой брони, но перегружает часть обслуживающих андроидов.',
          costHint: '-2 исправных синтетика · Щит -8%',
          disabled: state.syntheticsWorking < 4,
        },
        {
          id: 'absorb_impact',
          label: 'Пройти облако в штатном режиме на бронещите',
          detail: 'Экономит топливо и синтетиков, но наносит ощутимый абразивный износ щиту и внешнему корпусу.',
          costHint: 'Щит -18% · Корпус -8%',
        },
      ],
    };
  }

  return {
    id,
    kind: 'STASIS_DRIFT',
    title: 'Термический дрейф контура криостазиса',
    description:
      'В одном из теплообменников криоотсека возникла микрокристаллизация хладагента. Температура в 5 капсулах начала медленно отклоняться от номинальных 138 К.',
    telemetryNote: `Бортовое τ = ${tauElapsed.toFixed(2)} лет · Исправных синтетиков: ${state.syntheticsWorking}/${state.syntheticsTotal}`,
    options: [
      {
        id: 'vent_cryo',
        label: 'Сбросить и заместить контур из резерва LH2/LOX',
        detail: 'Мгновенно стабилизирует криокапсулы без последствий для экипажа.',
        costHint: '-16 т LH2/LOX · Стресс стазиса 0%',
        disabled: state.resources.lh2Lox < 16,
      },
      {
        id: 'synth_repair',
        label: 'Провести замену клапана силами синтетиков в вакууме',
        detail: 'Расходует немного композитов/электроники и слегка утомляет экипаж, но сохраняет топливо.',
        costHint: '-4 электроники · Стресс стазиса +4%',
        disabled: state.resources.electronics < 4,
      },
      {
        id: 'accept_drift',
        label: 'Перевести отсек на резервный пассивный контур',
        detail: 'Без затрат ресурсов, но капсулы получат дополнительную усталость, а здоровье экипажа снизится.',
        costHint: 'Стресс стазиса +12% · Здоровье экипажа -6%',
      },
    ],
  };
}

export function createSkimmerIncident(bodyName: string, state: GameState): ActiveIncident {
  const id = `inc-skim-${Date.now()}`;
  return {
    id,
    kind: 'SKIMMER_SHEAR',
    title: `Сдвиг ветра в атмосфере ${bodyName}`,
    description:
      'Внезапный струйный поток в верхних слоях атмосферы гиганта дестабилизировал эскадрилью дронов-скиммеров во время забора газа.',
    telemetryNote: `Дронов-скиммеров: ${state.skimmerDrones} · Операторов-синтетиков: ${state.syntheticAllocation.DRONES}`,
    options: [
      {
        id: 'abort_safe',
        label: 'Экстренно поднять дроны на орбиту',
        detail: 'Спасает аппараты, но текущий цикл забора прерывается с минимальным уловом.',
        costHint: 'Потери дронов: 0 · Улов ×0.35',
      },
      {
        id: 'push_through',
        label: 'Удержать глубину на форсаже рулевых двигателей',
        detail: 'Позволяет завершить полный сбор ION, но один скиммер получит необратимые повреждения.',
        costHint: '-1 дрон-скиммер · Улов ×1.25',
        disabled: state.skimmerDrones < 2,
      },
    ],
  };
}

export function createSolarFlareIncident(starName: string, state: GameState): ActiveIncident {
  const id = `inc-flare-${Date.now()}`;
  return {
    id,
    kind: 'SOLAR_FLARE',
    title: `Корональный выброс массы звезды ${starName}`,
    description:
      'Магнитная буря и поток высокоэнергетических протонов накрывают орбиту корабля во время научных операций.',
    telemetryNote: `Щит: ${Math.round(state.shieldPct)}% · Бодрствуют: ${state.crew.filter((c) => !c.inStasis).reduce((a, c) => a + c.count, 0)} чел.`,
    options: [
      {
        id: 'shield_orient',
        label: 'Развернуть корабль лобовым щитом к звезде',
        detail: 'Надёжно защищает экипаж и электронику; часть щита примет радиационную нагрузку.',
        costHint: 'Щит -10% · Бонус научных данных +18',
      },
      {
        id: 'record_burst',
        label: 'Оставить антенны открытыми для записи спектра вспышки',
        detail: 'Уникальные астрофизические данные, но требуется последующий ремонт сенсоров.',
        costHint: '+45 данных · Корпус -6% · -1 синтетик',
        disabled: state.syntheticsWorking < 2,
      },
    ],
  };
}
