import { mulberry32, clamp } from './prng';
import { tempToColor } from './blackbody';
import type {
  BinaryType,
  CelestialBody,
  LandmarkInfo,
  LongRangeScanResult,
  RogueKind,
  SpectralClass,
  StarNode,
  StarSystemData,
} from '../types/game';

interface RealStarDef {
  id: string;
  name: string;
  catalog: string;
  spectral: SpectralClass;
  tempK: number;
  luminositySolar: number;
  massSolar: number;
  radiusSolar: number;
  x: number;
  y: number;
  z: number;
  seed: number;
  hasGuaranteedHabitable?: boolean;
  landmark?: LandmarkInfo;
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

const REAL_NEARBY_STARS: RealStarDef[] = [
  {
    id: 'sol',
    name: 'Солнце (Sol)',
    catalog: 'G2V · Старт 2950',
    spectral: 'G',
    tempK: 5778,
    luminositySolar: 1.0,
    massSolar: 1.0,
    radiusSolar: 1.0,
    x: 0,
    y: 0,
    z: 0,
    seed: 2950,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'G2V · Жёлтый карлик (эталон)',
  },
  {
    id: 'proxima',
    name: 'Проксима Центавра',
    catalog: 'M5.5V · GJ 551',
    spectral: 'M',
    tempK: 3042,
    luminositySolar: 0.0017,
    massSolar: 0.122,
    radiusSolar: 0.154,
    x: -1.64,
    y: -3.55,
    z: -1.61,
    seed: 42401,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'M5.5V · Вспыхивающий красный карлик',
  },
  {
    id: 'alpha-cen-a',
    name: 'Альфа Центавра A + B',
    catalog: 'G2V + K1V · HD 128620',
    spectral: 'G',
    tempK: 5790,
    luminositySolar: 1.519,
    massSolar: 1.1,
    radiusSolar: 1.22,
    x: -1.75,
    y: -3.72,
    z: -1.48,
    seed: 43702,
    hasGuaranteedHabitable: true,
    binaryType: 'WIDE_S',
    starSubtypeLabel: 'Широкая двойная S-типа (G2V + K1V)',
    companionSpectral: 'K',
    companionTempK: 5260,
    companionMassSolar: 0.907,
    companionRadiusSolar: 0.863,
    companionLuminositySolar: 0.5,
    companionSeparationAu: 23.4,
  },
  {
    id: 'barnard',
    name: 'Звезда Барнарда',
    catalog: 'M4V · GJ 699',
    spectral: 'M',
    tempK: 3134,
    luminositySolar: 0.0035,
    massSolar: 0.144,
    radiusSolar: 0.196,
    x: -0.05,
    y: -5.94,
    z: 0.49,
    seed: 59603,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'M4V · Древний красный карлик',
  },
  {
    id: 'wolf-359',
    name: 'Вольф 359',
    catalog: 'M6V · GJ 406',
    spectral: 'M',
    tempK: 2800,
    luminositySolar: 0.0011,
    massSolar: 0.09,
    radiusSolar: 0.16,
    x: -7.52,
    y: 2.1,
    z: 0.95,
    seed: 78604,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'M6V · Ультрахолодный красный карлик',
  },
  {
    id: 'lalande-21185',
    name: 'Лаланд 21185',
    catalog: 'M2V · HD 95735',
    spectral: 'M',
    tempK: 3550,
    luminositySolar: 0.025,
    massSolar: 0.39,
    radiusSolar: 0.39,
    x: -6.5,
    y: 1.75,
    z: 4.86,
    seed: 83105,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'M2V · Красный карлик',
  },
  {
    id: 'sirius-a',
    name: 'Сириус A + B',
    catalog: 'A1V + DA2 · HD 48915',
    spectral: 'A',
    tempK: 9940,
    luminositySolar: 25.4,
    massSolar: 2.06,
    radiusSolar: 1.71,
    x: -1.61,
    y: 8.08,
    z: -2.47,
    seed: 86006,
    binaryType: 'WIDE_S',
    starSubtypeLabel: 'Двойная система (A1V + Белый карлик B)',
    companionSpectral: 'D',
    companionTempK: 25200,
    companionMassSolar: 1.018,
    companionRadiusSolar: 0.0084,
    companionLuminositySolar: 0.056,
    companionSeparationAu: 20.0,
  },
  {
    id: 'epsilon-eri',
    name: 'Эпсилон Эридана',
    catalog: 'K2V · HD 22049',
    spectral: 'K',
    tempK: 5084,
    luminositySolar: 0.34,
    massSolar: 0.82,
    radiusSolar: 0.74,
    x: 6.21,
    y: 8.3,
    z: -1.69,
    seed: 105007,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'K2V · Молодой оранжевый карлик',
  },
  {
    id: '61-cygni',
    name: '61 Лебедя A + B',
    catalog: 'K5V + K7V · HD 201091',
    spectral: 'K',
    tempK: 4526,
    luminositySolar: 0.153,
    massSolar: 0.7,
    radiusSolar: 0.67,
    x: 6.53,
    y: -6.22,
    z: 6.97,
    seed: 114008,
    binaryType: 'WIDE_S',
    starSubtypeLabel: 'Широкая двойная S-типа (K5V + K7V)',
    companionSpectral: 'K',
    companionTempK: 4077,
    companionMassSolar: 0.63,
    companionRadiusSolar: 0.59,
    companionLuminositySolar: 0.085,
    companionSeparationAu: 68.0,
  },
  {
    id: 'procyon',
    name: 'Процион A + B',
    catalog: 'F5IV + DQZ · HD 61421',
    spectral: 'F',
    tempK: 6530,
    luminositySolar: 6.93,
    massSolar: 1.5,
    radiusSolar: 2.04,
    x: -4.76,
    y: 10.35,
    z: 1.05,
    seed: 114609,
    binaryType: 'WIDE_S',
    starSubtypeLabel: 'Двойная система (F5IV + Белый карлик B)',
    companionSpectral: 'D',
    companionTempK: 7740,
    companionMassSolar: 0.602,
    companionRadiusSolar: 0.012,
    companionLuminositySolar: 0.0005,
    companionSeparationAu: 15.6,
  },
  {
    id: 'epsilon-ind',
    name: 'Эпсилон Индейца',
    catalog: 'K5V · HD 209100',
    spectral: 'K',
    tempK: 4640,
    luminositySolar: 0.22,
    massSolar: 0.76,
    radiusSolar: 0.73,
    x: 5.71,
    y: -3.22,
    z: -9.87,
    seed: 118710,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'K5V · Оранжевый карлик',
  },
  {
    id: 'tau-ceti',
    name: 'Тау Кита',
    catalog: 'G8V · HD 10700',
    spectral: 'G',
    tempK: 5344,
    luminositySolar: 0.52,
    massSolar: 0.78,
    radiusSolar: 0.79,
    x: 10.32,
    y: 4.92,
    z: -3.3,
    seed: 119011,
    hasGuaranteedHabitable: true,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'G8V · Стабильный жёлтый карлик',
  },
  {
    id: 'luyten',
    name: 'Звезда Лейтена',
    catalog: 'M3.5V · GJ 273',
    spectral: 'M',
    tempK: 3382,
    luminositySolar: 0.0088,
    massSolar: 0.29,
    radiusSolar: 0.29,
    x: -4.43,
    y: 11.48,
    z: 1.15,
    seed: 123612,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'M3.5V · Красный карлик',
  },
  {
    id: 'kapteyn',
    name: 'Звезда Каптейна',
    catalog: 'M1V · HD 33793',
    spectral: 'M',
    tempK: 3570,
    luminositySolar: 0.012,
    massSolar: 0.28,
    radiusSolar: 0.29,
    x: 2.28,
    y: 8.85,
    z: -9.01,
    seed: 128313,
    binaryType: 'SINGLE',
    starSubtypeLabel: 'M1V · Субкарлик гало Галактики',
  },
  {
    id: '40-eridani',
    name: '40 Эридана A + B',
    catalog: 'K0.5V + DA4 · HD 26965',
    spectral: 'K',
    tempK: 5150,
    luminositySolar: 0.4,
    massSolar: 0.84,
    radiusSolar: 0.81,
    x: 7.4,
    y: 14.3,
    z: -2.2,
    seed: 163414,
    binaryType: 'WIDE_S',
    starSubtypeLabel: 'Тройная/двойная (K0.5V + Белый карлик)',
    companionSpectral: 'D',
    companionTempK: 16500,
    companionMassSolar: 0.573,
    companionRadiusSolar: 0.014,
    companionLuminositySolar: 0.013,
    companionSeparationAu: 35.0,
  },
  // --- 10 ICONIC DEEP-SPACE COSMIC LANDMARKS (25 ly to 1,344 ly) ---
  {
    id: 'lm-vega',
    name: 'Вега (Диск Лиры)',
    catalog: 'A0V · α Лиры · Достоприм.',
    spectral: 'A',
    tempK: 9602,
    luminositySolar: 40.1,
    massSolar: 2.13,
    radiusSolar: 2.36,
    x: 15.8,
    y: -18.4,
    z: 6.2,
    seed: 900101,
    landmark: {
      kind: 'PROTO_DISK',
      subtitle: 'Быстровращающаяся звезда и пылевой протопланетный пояс',
      description:
        'Вега вращается почти на пределе разрыва и окружена протяжённым кольцом столкновений комет и силикатной пыли — эталон ранней эволюции планетных систем.',
      scienceObjective: 'Спектрометрия околозвёздного пылевого диска и гравитационного потемнения полюсов',
      scienceReward: 160,
      isoReward: 22,
      accentColor: '#7dd3fc',
    },
  },
  {
    id: 'lm-arcturus',
    name: 'Арктур (Гигант Волопаса)',
    catalog: 'K1.5III · α Волопаса · Достоприм.',
    spectral: 'K',
    tempK: 4286,
    luminositySolar: 170,
    massSolar: 1.08,
    radiusSolar: 25.4,
    x: -31.2,
    y: -15.8,
    z: 11.4,
    seed: 900102,
    isGiantStar: true,
    landmark: {
      kind: 'GIANT_STAR',
      subtitle: 'Древний красный гигант из галактического потока',
      description:
        'Арктур — пришелец из древнего звёздного потока, пронзающего диск Млечного Пути под крутым углом. Его атмосфера бедна тяжёлыми элементами, но хранит следы ранней Галактики.',
      scienceObjective: 'Астросейсмология конвективной оболочки и хромосферный профиль древнего гиганта',
      scienceReward: 210,
      isoReward: 30,
      accentColor: '#fb923c',
    },
  },
  {
    id: 'lm-aldebaran',
    name: 'Альдебаран (Око Тельца)',
    catalog: 'K5III · α Тельца · Достоприм.',
    spectral: 'K',
    tempK: 3910,
    luminositySolar: 439,
    massSolar: 1.16,
    radiusSolar: 44.1,
    x: 49.5,
    y: 41.2,
    z: -10.8,
    seed: 900103,
    isGiantStar: true,
    landmark: {
      kind: 'GIANT_STAR',
      subtitle: 'Оранжевый гигант на переднем плане скопления Гиад',
      description:
        'Огромный раздувшийся гигант диаметром свыше 60 млн км. Через 2 миллиона лет мимо него пролетит земной зонд «Пионер-10», запущенный в XX веке.',
      scienceObjective: 'Картографирование корональных выбросов и молекулярных облаков СО вокруг гиганта',
      scienceReward: 260,
      isoReward: 38,
      accentColor: '#f97316',
    },
  },
  {
    id: 'lm-pleiades',
    name: 'Плеяды · Альциона (M45)',
    catalog: 'B7III · Скопление M45 · Достоприм.',
    spectral: 'B',
    tempK: 12300,
    luminositySolar: 2400,
    massSolar: 6.2,
    radiusSolar: 8.2,
    x: 295.0,
    y: 318.0,
    z: -94.0,
    seed: 900104,
    isGiantStar: true,
    landmark: {
      kind: 'CLUSTER',
      subtitle: 'Молодое рассеянное скопление в голубой отражательной туманности',
      description:
        'Семь горячих бело-голубых звёзд, проходящих сквозь тонкие волокна межзвёздной пыли, которая светится пронзительным сапфировым светом.',
      scienceObjective: 'Поляриметрия отражательной туманности и динамика молодого скопления',
      scienceReward: 360,
      isoReward: 55,
      accentColor: '#60a5fa',
    },
  },
  {
    id: 'lm-betelgeuse',
    name: 'Бетельгейзе (α Ориона)',
    catalog: 'M1-2Ia · Красный сверхгигант',
    spectral: 'M',
    tempK: 3600,
    luminositySolar: 126000,
    massSolar: 16.5,
    radiusSolar: 764,
    x: 112.0,
    y: 534.0,
    z: -48.0,
    seed: 900105,
    isGiantStar: true,
    landmark: {
      kind: 'SUPERGIANT',
      subtitle: 'Красный сверхгигант на финальной стадии перед сверхновой',
      description:
        'Звезда-исполин размером с орбиту Юпитера. Её поверхность состоит из гигантских кипящих конвективных ячеек и окружена шлейфом выброшенной пыли.',
      scienceObjective: 'Нейтринная диагностика ядра сверхгиганта и прогноз коллапса в сверхновую II типа',
      scienceReward: 480,
      isoReward: 85,
      accentColor: '#ef4444',
    },
  },
  {
    id: 'lm-antares',
    name: 'Антарес (α Скорпиона)',
    catalog: 'M1.5Iab · Сердце Скорпиона',
    spectral: 'M',
    tempK: 3660,
    luminositySolar: 75900,
    massSolar: 12.4,
    radiusSolar: 680,
    x: -446.0,
    y: -312.0,
    z: 68.0,
    seed: 900106,
    isGiantStar: true,
    landmark: {
      kind: 'SUPERGIANT',
      subtitle: 'Красный сверхгигант с горячим бело-голубым компаньоном Антарес B',
      description:
        'Один из самых ярких сверхгигантов Галактики, окружённый ионизированной туманностью, которую подсвечивает его голубой спутник спектрального класса B.',
      scienceObjective: 'Изучение ударного фронта звёздного ветра между Антаресом A и B',
      scienceReward: 490,
      isoReward: 90,
      accentColor: '#f43f5e',
    },
  },
  {
    id: 'lm-helix',
    name: 'Туманность Улитка (NGC 7293)',
    catalog: 'WD · Планетарная туманность',
    spectral: 'D',
    tempK: 28000,
    luminositySolar: 95,
    massSolar: 0.62,
    radiusSolar: 0.02,
    x: 485.0,
    y: -380.0,
    z: -215.0,
    seed: 900107,
    landmark: {
      kind: 'NEBULA',
      subtitle: 'Ближайшая крупная планетарная туманность «Око Бога»',
      description:
        'Сброшенная оболочка умирающей солнцеподобной звезды шириной более 2,5 св. лет. Кометообразные газовые узлы светятся бирюзой кислорода OIII и алым водородом Hα.',
      scienceObjective: 'Спектроскопия кометных глобул и расчёт эволюции сброшенных оболочек звёзд',
      scienceReward: 540,
      isoReward: 110,
      accentColor: '#2dd4bf',
    },
  },
  {
    id: 'lm-vela-pulsar',
    name: 'Пульсар Парусов (PSR B0833-45)',
    catalog: 'NS · Нейтронная звезда · 11 Гц',
    spectral: 'NS',
    tempK: 34000,
    luminositySolar: 12,
    massSolar: 1.45,
    radiusSolar: 0.002,
    x: -290.0,
    y: 865.0,
    z: -210.0,
    seed: 900108,
    landmark: {
      kind: 'PULSAR',
      subtitle: 'Быстровращающийся пульсар с релятивистскими полярными джетами',
      description:
        'Остаток взрыва сверхновой возрастом 11 000 лет: сверхплотная сфера диаметром 20 км совершает 11 оборотов в секунду, выбрасывая узкие лучи синхротронного излучения.',
      scienceObjective: 'Тайминг гамма-импульсов, релятивистская магнитосфера и сбор сверхтяжёлых изотопов',
      scienceReward: 640,
      isoReward: 145,
      accentColor: '#a78bfa',
    },
  },
  {
    id: 'lm-ring-nebula',
    name: 'Туманность Кольцо (M57)',
    catalog: 'WD · Лира · Планетарная туманность',
    spectral: 'D',
    tempK: 26500,
    luminositySolar: 210,
    massSolar: 0.65,
    radiusSolar: 0.03,
    x: 640.0,
    y: -975.0,
    z: 185.0,
    seed: 900109,
    landmark: {
      kind: 'NEBULA',
      subtitle: 'Классическое тороидальное газовое кольцо вокруг горячего ядра',
      description:
        'Светящийся многослойный тор ионизированного гелия, кислорода и азота, расширяющийся со скоростью 25 км/с в созвездии Лиры.',
      scienceObjective: 'Трёхмерная томография ионизированного тора и химического обогащения ISM',
      scienceReward: 720,
      isoReward: 160,
      accentColor: '#38bdf8',
    },
  },
  {
    id: 'lm-orion-nebula',
    name: 'Туманность Ориона (M42)',
    catalog: 'O6V · Трапеция Ориона · Звёздные ясли',
    spectral: 'O',
    tempK: 39000,
    luminositySolar: 210000,
    massSolar: 33.0,
    radiusSolar: 10.6,
    x: 295.0,
    y: 1280.0,
    z: -285.0,
    seed: 900110,
    landmark: {
      kind: 'NEBULA',
      subtitle: 'Великая область звёздообразования и проплидов (Трапеция)',
      description:
        'Гигантская колыбель новых звёзд и формирующихся планетных систем. Ультрафиолетовое излучение молодых O-звёзд подсвечивает облака газа в пурпурно-бирюзовых тонах.',
      scienceObjective: 'Полный каталог проплидов Трапеции и замер темпов рождения экзопланет',
      scienceReward: 950,
      isoReward: 220,
      accentColor: '#e879f9',
    },
  },
];

const CONSTELLATION_PREFIXES = [
  'Вела',
  'Киль',
  'Лира',
  'Лебедь',
  'Дракон',
  'Персей',
  'Орион',
  'Волопас',
  'Кассиопея',
  'Гидра',
  'Парус',
  'Скорпион',
  'Феникс',
  'Эридан',
  'Цефей',
  'Пегас',
];

const CATALOG_PREFIXES = ['HD', 'HIP', 'GJ', 'TOI', 'KIC', 'TYC'];
const ROGUE_PREFIXES = ['WISE', 'OTS', 'CFBDS', 'SIMP', 'PSO', 'UGPS'];
const COMET_NAMES = [
  'Комета Кейпера',
  'Комета Вейля',
  'Комета Норд',
  'Комета Эреб',
  'Комета Халл',
  'Комета Седна',
  'Комета Атлас',
  'Комета Вега-C',
];

let cachedSector: StarNode[] | null = null;

export function getSectorStars(): StarNode[] {
  if (cachedSector) return cachedSector;

  const stars: StarNode[] = REAL_NEARBY_STARS.map((s) => ({
    ...s,
    distFromSol: Math.hypot(s.x, s.y, s.z),
    isReal: true,
  }));

  const rnd = mulberry32(295001);
  const totalProcedural = 88; // 25 real/landmarks + 88 procedural optical stars

  // Guarantee ~10 rich habitable candidates distributed across 18..76 ly
  const guaranteedIndices = new Set([4, 11, 19, 27, 36, 48, 59, 70, 81]);

  for (let i = 0; i < totalProcedural; i++) {
    const r = 14 + 66 * Math.pow(rnd(), 0.72);
    const theta = rnd() * Math.PI * 2;
    const phi = Math.acos(2 * rnd() - 1);
    const x = r * Math.sin(phi) * Math.cos(theta);
    const y = r * Math.sin(phi) * Math.sin(theta);
    const z = r * Math.cos(phi) * 0.55;

    const guaranteed = guaranteedIndices.has(i);
    const roll = rnd();
    let spectral: SpectralClass;
    let tempK: number;
    let massSolar: number;
    let luminositySolar: number;
    let radiusSolar: number;
    let isGiantStar = false;
    let starSubtypeLabel = '';
    let catClass = '';

    if (guaranteed) {
      spectral = rnd() < 0.58 ? 'G' : 'K';
      tempK = spectral === 'G' ? 5300 + rnd() * 650 : 4400 + rnd() * 750;
      massSolar = spectral === 'G' ? 0.85 + rnd() * 0.28 : 0.65 + rnd() * 0.22;
      luminositySolar = Math.pow(massSolar, 3.6);
      radiusSolar = Math.pow(massSolar, 0.8);
      catClass = `${spectral}${Math.floor(rnd() * 9)}V`;
      starSubtypeLabel = `${catClass} · Главная последовательность`;
    } else if (roll < 0.045) {
      // White Dwarf (D)
      spectral = 'D';
      tempK = 10500 + rnd() * 19500;
      massSolar = 0.55 + rnd() * 0.55;
      luminositySolar = 0.002 + rnd() * 0.03;
      radiusSolar = 0.011 + rnd() * 0.006;
      catClass = `DA${Math.floor(2 + rnd() * 5)}`;
      starSubtypeLabel = `${catClass} · Белый карлик (диск обломков)`;
    } else if (roll < 0.068) {
      // Neutron Star / Pulsar (NS)
      spectral = 'NS';
      tempK = 36000 + rnd() * 14000;
      massSolar = 1.35 + rnd() * 0.55;
      luminositySolar = 0.15 + rnd() * 0.6;
      radiusSolar = 0.0018;
      catClass = 'PSR-NS';
      starSubtypeLabel = 'Нейтронная звезда / Пульсар';
    } else if (roll < 0.115) {
      // Luminous Orange / Blue Giant
      isGiantStar = true;
      const isBlueGiant = rnd() < 0.28;
      spectral = isBlueGiant ? 'B' : 'K';
      tempK = isBlueGiant ? 13500 + rnd() * 7500 : 3950 + rnd() * 700;
      massSolar = isBlueGiant ? 5.5 + rnd() * 5.0 : 1.4 + rnd() * 1.4;
      luminositySolar = isBlueGiant ? 350 + rnd() * 950 : 95 + rnd() * 260;
      radiusSolar = isBlueGiant ? 5.2 + rnd() * 4.5 : 16 + rnd() * 24;
      catClass = `${spectral}${Math.floor(rnd() * 6)}III`;
      starSubtypeLabel = isBlueGiant ? `${catClass} · Голубой гигант` : `${catClass} · Оранжевый гигант`;
    } else if (roll < 0.41) {
      spectral = 'M';
      tempK = 2750 + rnd() * 950;
      massSolar = 0.12 + rnd() * 0.38;
      luminositySolar = 0.002 + Math.pow(massSolar, 3.2) * 0.6;
      radiusSolar = 0.18 + rnd() * 0.35;
      catClass = `M${Math.floor(rnd() * 7)}V`;
      starSubtypeLabel = `${catClass} · Красный карлик`;
    } else if (roll < 0.65) {
      spectral = 'K';
      tempK = 3900 + rnd() * 1250;
      massSolar = 0.52 + rnd() * 0.32;
      luminositySolar = Math.pow(massSolar, 3.5);
      radiusSolar = 0.58 + rnd() * 0.3;
      catClass = `K${Math.floor(rnd() * 8)}V`;
      starSubtypeLabel = `${catClass} · Оранжевый карлик`;
    } else if (roll < 0.82) {
      spectral = 'G';
      tempK = 5200 + rnd() * 750;
      massSolar = 0.84 + rnd() * 0.26;
      luminositySolar = Math.pow(massSolar, 3.7);
      radiusSolar = 0.85 + rnd() * 0.28;
      catClass = `G${Math.floor(rnd() * 9)}V`;
      starSubtypeLabel = `${catClass} · Жёлтый карлик`;
    } else if (roll < 0.925) {
      spectral = 'F';
      tempK = 6100 + rnd() * 1200;
      massSolar = 1.12 + rnd() * 0.48;
      luminositySolar = Math.pow(massSolar, 3.7);
      radiusSolar = 1.15 + rnd() * 0.5;
      catClass = `F${Math.floor(rnd() * 9)}V`;
      starSubtypeLabel = `${catClass} · Жёлто-белый карлик`;
    } else if (roll < 0.985) {
      spectral = 'A';
      tempK = 7600 + rnd() * 2400;
      massSolar = 1.65 + rnd() * 0.7;
      luminositySolar = Math.pow(massSolar, 3.6);
      radiusSolar = 1.5 + rnd() * 0.7;
      catClass = `A${Math.floor(rnd() * 9)}V`;
      starSubtypeLabel = `${catClass} · Белая звезда`;
    } else {
      spectral = 'B';
      tempK = 11500 + rnd() * 6500;
      massSolar = 2.6 + rnd() * 2.2;
      luminositySolar = Math.pow(massSolar, 3.4);
      radiusSolar = 2.3 + rnd() * 1.4;
      catClass = `B${Math.floor(2 + rnd() * 7)}V`;
      starSubtypeLabel = `${catClass} · Бело-голубая звезда`;
    }

    // ~30% of normal main-sequence stars are Binary systems (half Close P-type, half Wide S-type)
    let binaryType: BinaryType = 'SINGLE';
    let companionSpectral: SpectralClass | undefined;
    let companionTempK: number | undefined;
    let companionMassSolar: number | undefined;
    let companionRadiusSolar: number | undefined;
    let companionLuminositySolar: number | undefined;
    let companionSeparationAu: number | undefined;

    if (!isGiantStar && spectral !== 'D' && spectral !== 'NS' && rnd() < 0.31) {
      binaryType = rnd() < 0.48 ? 'CLOSE_P' : 'WIDE_S';
      const compRatio = 0.35 + rnd() * 0.52;
      companionMassSolar = Number(Math.max(0.11, massSolar * compRatio).toFixed(3));
      if (companionMassSolar < 0.48) {
        companionSpectral = 'M';
        companionTempK = Math.round(2900 + rnd() * 750);
      } else if (companionMassSolar < 0.82) {
        companionSpectral = 'K';
        companionTempK = Math.round(4050 + rnd() * 1050);
      } else if (companionMassSolar < 1.15) {
        companionSpectral = 'G';
        companionTempK = Math.round(5300 + rnd() * 650);
      } else {
        companionSpectral = 'F';
        companionTempK = Math.round(6200 + rnd() * 800);
      }
      companionRadiusSolar = Number(Math.max(0.15, Math.pow(companionMassSolar, 0.8)).toFixed(2));
      companionLuminositySolar = Number(Math.max(0.002, Math.pow(companionMassSolar, 3.5)).toFixed(4));
      companionSeparationAu =
        binaryType === 'CLOSE_P'
          ? Number((0.08 + rnd() * 0.24).toFixed(3))
          : Number((22 + rnd() * 78).toFixed(1));
      starSubtypeLabel =
        binaryType === 'CLOSE_P'
          ? `Тесная двойная P-типа (${spectral}+${companionSpectral})`
          : `Широкая двойная S-типа (${spectral}+${companionSpectral})`;
    }

    const catPref = CATALOG_PREFIXES[Math.floor(rnd() * CATALOG_PREFIXES.length)];
    const catNum = Math.floor(1000 + rnd() * 89000);
    const constName = CONSTELLATION_PREFIXES[Math.floor(rnd() * CONSTELLATION_PREFIXES.length)];
    const name = binaryType === 'SINGLE' ? `${constName}-${10 + i}` : `${constName}-${10 + i} AB`;
    const dist = Math.hypot(x, y, z);

    stars.push({
      id: `star-${i + 1}`,
      name,
      catalog: `${catClass}${companionSpectral ? `+${companionSpectral}` : ''} · ${catPref} ${catNum}`,
      spectral,
      tempK: Math.round(tempK),
      luminositySolar: Number(luminositySolar.toFixed(4)),
      massSolar: Number(massSolar.toFixed(3)),
      radiusSolar: Number(radiusSolar.toFixed(2)),
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      z: Number(z.toFixed(2)),
      distFromSol: Number(dist.toFixed(2)),
      seed: Math.floor(rnd() * 1e9) + 100000,
      isReal: false,
      hasGuaranteedHabitable: guaranteed,
      binaryType,
      isGiantStar,
      starSubtypeLabel,
      companionSpectral,
      companionTempK,
      companionMassSolar,
      companionRadiusSolar,
      companionLuminositySolar,
      companionSeparationAu,
    });
  }

  // --- 32 HIDDEN DARK-SPACE INTERSTELLAR ROGUE OBJECTS (2..70 ly from Sol) ---
  // Invisible on optical map until detected by Deep IR Scan Cone or en-route grav-radar!
  const rogueRnd = mulberry32(8842950);
  // Hand-placed nearby rogues so early IR scans & flights between Sol <-> Alpha Cen / Sirius / Tau Ceti can encounter them
  const nearbyRogueAnchors: Array<{ x: number; y: number; z: number; kind: RogueKind; name: string }> = [
    { x: -1.1, y: -2.05, z: -0.7, kind: 'FFP_GIANT', name: 'WISE J0412 (Сирота-гигант)' },
    { x: -0.75, y: 4.35, z: -1.15, kind: 'BROWN_DWARF', name: 'WISE J0855-T (Коричн. карлик)' },
    { x: 5.4, y: 2.8, z: -1.6, kind: 'FFP_GIANT', name: 'CFBDSIR 2918 (Тёмный гигант)' },
    { x: 3.1, y: -4.2, z: 2.6, kind: 'ROGUE_SUPER_EARTH', name: 'PSO J318-S (Крио-суперземля)' },
    { x: -4.8, y: 6.4, z: 1.9, kind: 'BROWN_DWARF', name: 'SIMP J0136 (Карлик класса Y)' },
    { x: 8.6, y: 9.8, z: -2.2, kind: 'FFP_GIANT', name: 'OTS 44-B (Блуждающий гигант)' },
  ];

  const totalRogues = 32;
  for (let i = 0; i < totalRogues; i++) {
    const anchor = nearbyRogueAnchors[i];
    let x: number;
    let y: number;
    let z: number;
    let rogueKind: RogueKind;
    let name: string;

    if (anchor) {
      x = anchor.x;
      y = anchor.y;
      z = anchor.z;
      rogueKind = anchor.kind;
      name = anchor.name;
    } else {
      const r = 7 + 62 * Math.pow(rogueRnd(), 0.78);
      const theta = rogueRnd() * Math.PI * 2;
      const phi = Math.acos(2 * rogueRnd() - 1);
      x = Number((r * Math.sin(phi) * Math.cos(theta)).toFixed(2));
      y = Number((r * Math.sin(phi) * Math.sin(theta)).toFixed(2));
      z = Number((r * Math.cos(phi) * 0.45).toFixed(2));
      const rkRoll = rogueRnd();
      rogueKind = rkRoll < 0.48 ? 'FFP_GIANT' : rkRoll < 0.82 ? 'BROWN_DWARF' : 'ROGUE_SUPER_EARTH';
      const pfx = ROGUE_PREFIXES[Math.floor(rogueRnd() * ROGUE_PREFIXES.length)];
      const code = `${String(Math.floor(10 + rogueRnd() * 89))}${String(Math.floor(10 + rogueRnd() * 89))}`;
      name =
        rogueKind === 'FFP_GIANT'
          ? `${pfx}-${code} (Блужд. гигант)`
          : rogueKind === 'BROWN_DWARF'
            ? `${pfx}-${code} (Коричн. карлик)`
            : `${pfx}-${code} (Планета-сирота)`;
    }

    let spectral: SpectralClass = 'FFP';
    let tempK = 140;
    let massSolar = 0.006;
    let radiusSolar = 0.1;
    let luminositySolar = 0.00001;
    let catalog = '';
    let starSubtypeLabel = '';

    if (rogueKind === 'BROWN_DWARF') {
      const subRoll = rogueRnd();
      spectral = subRoll < 0.34 ? 'L' : subRoll < 0.72 ? 'T' : 'Y';
      tempK =
        spectral === 'L'
          ? Math.round(1350 + rogueRnd() * 680)
          : spectral === 'T'
            ? Math.round(620 + rogueRnd() * 650)
            : Math.round(290 + rogueRnd() * 290);
      massSolar = Number((0.015 + rogueRnd() * 0.055).toFixed(4));
      radiusSolar = Number((0.085 + rogueRnd() * 0.03).toFixed(3));
      luminositySolar = spectral === 'L' ? 0.00012 : spectral === 'T' ? 0.00002 : 0.000003;
      catalog = `${spectral}${Math.floor(rogueRnd() * 9)} · Тёмный космос (ИК)`;
      starSubtypeLabel =
        spectral === 'L'
          ? 'Коричневый карлик класса L (багровое свечение)'
          : spectral === 'T'
            ? 'Холодный коричневый карлик T (метановый)'
            : 'Ультрахолодный карлик класса Y (только ИК)';
    } else if (rogueKind === 'FFP_GIANT') {
      spectral = 'FFP';
      const mJup = 1.5 + rogueRnd() * 10.5;
      tempK = Math.round(115 + mJup * 16 + rogueRnd() * 65);
      massSolar = Number((mJup * 0.000954).toFixed(5));
      radiusSolar = Number((0.095 + rogueRnd() * 0.025).toFixed(3));
      luminositySolar = 0;
      catalog = `FFP · ${mJup.toFixed(1)} M_Jup · ИК-источник`;
      starSubtypeLabel = 'Блуждающий газовый гигант-сирота (узел дозаправки)';
    } else {
      spectral = 'FFP';
      tempK = Math.round(52 + rogueRnd() * 48);
      massSolar = 0.000015;
      radiusSolar = 0.016;
      luminositySolar = 0;
      catalog = 'FFP-SE · Крио-суперземля (ИК)';
      starSubtypeLabel = 'Блуждающая суперземля в тёмном космосе';
    }

    const dist = Math.hypot(x, y, z);
    stars.push({
      id: `rogue-${i + 1}`,
      name,
      catalog,
      spectral,
      tempK,
      luminositySolar,
      massSolar,
      radiusSolar,
      x,
      y,
      z,
      distFromSol: Number(dist.toFixed(2)),
      seed: Math.floor(rogueRnd() * 1e9) + 770000,
      isReal: false,
      isRogue: true,
      rogueKind,
      binaryType: 'SINGLE',
      starSubtypeLabel,
    });
  }

  cachedSector = stars;
  return stars;
}

export function starDistanceLy(a: StarNode, b: StarNode): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

const systemCache = new Map<string, StarSystemData>();

function buildSolSystem(star: StarNode): StarSystemData {
  const bodies: CelestialBody[] = [
    {
      id: 'sol-star',
      starId: 'sol',
      name: 'Солнце (орбита сбора)',
      kind: 'STAR',
      orbitAu: 0,
      initialAngleRad: 0,
      eccentricity: 0,
      radiusEarth: 109,
      massEarth: 333000,
      gravityG: 27.9,
      tempK: 5778,
      starMassSolar: 1.0,
      starRadiusSolar: 1.0,
      starLuminositySolar: 1.0,
      starTempK: 5778,
      starComponent: 'A',
      atmosphere: 'Водородно-гелиевая плазма',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Интенсивное УФ/рентгеновское излучение'],
      biosignature: null,
      color: tempToColor(5778),
      resources: { ionRichness: 18, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    },
    {
      id: 'sol-mercury',
      starId: 'sol',
      name: 'Меркурий',
      kind: 'ROCKY',
      orbitAu: 0.387,
      initialAngleRad: 0.9,
      eccentricity: 0.205,
      argPeriRad: 0.5,
      radiusEarth: 0.383,
      massEarth: 0.055,
      gravityG: 0.38,
      tempK: 440,
      internalHeatK: 440,
      atmosphere: 'Вакуум (следы Na/O2)',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0.34,
      hazards: ['Экстремальный перепад температур', 'Солнечная радиация'],
      biosignature: null,
      color: '#9ca3af',
      resources: { ionRichness: 0, iceReserve: 25, oreReserve: 420, rareReserve: 140, isoReserve: 12 },
    },
    {
      id: 'sol-venus',
      starId: 'sol',
      name: 'Венера',
      kind: 'ROCKY',
      orbitAu: 0.723,
      initialAngleRad: 2.3,
      eccentricity: 0.007,
      radiusEarth: 0.949,
      massEarth: 0.815,
      gravityG: 0.9,
      tempK: 737,
      internalHeatK: 737,
      atmosphere: '92 бар CO2 / H2SO4',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0.44,
      hazards: ['Сверхвысокое давление', 'Сернокислотные облака'],
      biosignature: null,
      color: '#e5b869',
      resources: { ionRichness: 0, iceReserve: 0, oreReserve: 260, rareReserve: 85, isoReserve: 8 },
    },
    {
      id: 'sol-earth',
      starId: 'sol',
      name: 'Земля (Колыбель)',
      kind: 'TERRESTRIAL',
      orbitAu: 1.0,
      initialAngleRad: 0.4,
      eccentricity: 0.017,
      radiusEarth: 1.0,
      massEarth: 1.0,
      gravityG: 1.0,
      tempK: 288,
      internalHeatK: 295,
      atmosphere: '1.0 бар N2 / O2',
      waterPresence: 'Жидкие океаны',
      inHabitableZone: true,
      trueEsi: 1.0,
      hazards: [],
      biosignature: 'Эталонная биосфера Земли (2950)',
      color: '#38bdf8',
      resources: { ionRichness: 0, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    },
    {
      id: 'sol-moon',
      starId: 'sol',
      name: 'Луна',
      kind: 'ROCKY_MOON',
      parentBodyId: 'sol-earth',
      orbitAu: 1.003,
      moonOrbitKm: 384_400,
      moonPeriodDays: 27.322,
      initialAngleRad: 1.15,
      eccentricity: 0.055,
      radiusEarth: 0.273,
      massEarth: 0.0123,
      gravityG: 0.165,
      tempK: 220,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: true,
      trueEsi: 0.36,
      hazards: ['Абразивная лунная пыль'],
      biosignature: null,
      color: '#cbd5e1',
      resources: { ionRichness: 0, iceReserve: 160, oreReserve: 540, rareReserve: 95, isoReserve: 26 },
    },
    {
      id: 'sol-mars',
      starId: 'sol',
      name: 'Марс',
      kind: 'ROCKY',
      orbitAu: 1.524,
      initialAngleRad: 4.1,
      eccentricity: 0.093,
      radiusEarth: 0.532,
      massEarth: 0.107,
      gravityG: 0.38,
      tempK: 210,
      atmosphere: '0.006 бар CO2',
      waterPresence: 'Следы льда',
      inHabitableZone: true,
      trueEsi: 0.64,
      hazards: ['Разрежённая атмосфера', 'Перхлоратный реголит'],
      biosignature: null,
      color: '#d97757',
      resources: { ionRichness: 0, iceReserve: 180, oreReserve: 380, rareReserve: 65, isoReserve: 8 },
    },
    {
      id: 'sol-phobos',
      starId: 'sol',
      name: 'Фобос',
      kind: 'ROCKY_MOON',
      parentBodyId: 'sol-mars',
      orbitAu: 1.525,
      moonOrbitKm: 9_376,
      moonPeriodDays: 0.319,
      initialAngleRad: 0.6,
      eccentricity: 0.015,
      radiusEarth: 0.0022,
      massEarth: 0.0000018,
      gravityG: 0.001,
      tempK: 233,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: true,
      trueEsi: 0.12,
      hazards: ['Почти нулевая гравитация — быстрый взлёт'],
      biosignature: null,
      color: '#a89f91',
      resources: { ionRichness: 0, iceReserve: 95, oreReserve: 240, rareReserve: 70, isoReserve: 10 },
    },
    {
      id: 'sol-deimos',
      starId: 'sol',
      name: 'Деймос',
      kind: 'ROCKY_MOON',
      parentBodyId: 'sol-mars',
      orbitAu: 1.526,
      moonOrbitKm: 23_463,
      moonPeriodDays: 1.263,
      initialAngleRad: 3.4,
      eccentricity: 0.001,
      radiusEarth: 0.0015,
      massEarth: 0.0000003,
      gravityG: 0.0003,
      tempK: 233,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: true,
      trueEsi: 0.1,
      hazards: ['Почти нулевая гравитация — база дозаправки'],
      biosignature: null,
      color: '#b8ae9f',
      resources: { ionRichness: 0, iceReserve: 110, oreReserve: 180, rareReserve: 55, isoReserve: 9 },
    },
    // Main Asteroid Belt + Major Minor Bodies (Ceres, Vesta, 16 Psyche)
    {
      id: 'sol-vesta',
      starId: 'sol',
      name: 'Веста (4 Vesta)',
      kind: 'DWARF_PLANET',
      orbitAu: 2.362,
      initialAngleRad: 5.1,
      eccentricity: 0.089,
      radiusEarth: 0.041,
      massEarth: 0.000043,
      gravityG: 0.025,
      tempK: 172,
      beltSpectralType: 'S',
      atmosphere: 'Вакуум',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0.14,
      hazards: [],
      biosignature: null,
      color: '#bdb5a8',
      resources: { ionRichness: 0, iceReserve: 30, oreReserve: 620, rareReserve: 145, isoReserve: 16 },
    },
    {
      id: 'sol-belt',
      starId: 'sol',
      name: 'Главный пояс астероидов',
      kind: 'ASTEROID_BELT',
      orbitAu: 2.72,
      initialAngleRad: 1.7,
      eccentricity: 0.05,
      beltSpectralType: 'MIXED',
      radiusEarth: 0.1,
      massEarth: 0.001,
      gravityG: 0.01,
      tempK: 165,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Микрометеороидная пыль', 'Смешанный пояс C/S/M'],
      biosignature: null,
      color: '#94a3b8',
      resources: { ionRichness: 0, iceReserve: 340, oreReserve: 680, rareReserve: 190, isoReserve: 24 },
    },
    {
      id: 'sol-ceres',
      starId: 'sol',
      name: 'Церера (карлик)',
      kind: 'DWARF_PLANET',
      orbitAu: 2.768,
      initialAngleRad: 2.55,
      eccentricity: 0.076,
      radiusEarth: 0.074,
      massEarth: 0.000157,
      gravityG: 0.029,
      tempK: 168,
      beltSpectralType: 'C',
      atmosphere: 'Следы водяного пара',
      waterPresence: 'Подлёдный океан',
      inHabitableZone: false,
      trueEsi: 0.19,
      hazards: [],
      biosignature: null,
      color: '#9fb3c8',
      resources: { ionRichness: 0, iceReserve: 740, oreReserve: 290, rareReserve: 75, isoReserve: 22 },
    },
    {
      id: 'sol-psyche',
      starId: 'sol',
      name: '16 Психея (M-ядро)',
      kind: 'DWARF_PLANET',
      orbitAu: 2.923,
      initialAngleRad: 0.52,
      eccentricity: 0.134,
      radiusEarth: 0.018,
      massEarth: 0.000004,
      gravityG: 0.015,
      tempK: 160,
      beltSpectralType: 'M',
      atmosphere: 'Вакуум',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0.1,
      hazards: ['Обнажённое металлическое ядро планетезимали'],
      biosignature: null,
      color: '#d4b483',
      resources: { ionRichness: 0, iceReserve: 10, oreReserve: 950, rareReserve: 680, isoReserve: 115 },
    },
    // Jupiter System
    {
      id: 'sol-jupiter',
      starId: 'sol',
      name: 'Юпитер',
      kind: 'GAS_GIANT',
      orbitAu: 5.204,
      initialAngleRad: 5.3,
      eccentricity: 0.049,
      radiusEarth: 11.21,
      massEarth: 317.8,
      gravityG: 2.53,
      tempK: 165,
      internalHeatK: 195,
      atmosphere: 'H2 / He / следы He-3',
      waterPresence: 'Плотная атмосфера',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Мощные радиационные пояса', 'Сдвиг ветра > 140 м/с'],
      biosignature: null,
      color: '#d4a373',
      resources: { ionRichness: 92, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    },
    {
      id: 'sol-io',
      starId: 'sol',
      name: 'Ио',
      kind: 'ROCKY_MOON',
      parentBodyId: 'sol-jupiter',
      orbitAu: 5.207,
      moonOrbitKm: 421_700,
      moonPeriodDays: 1.769,
      initialAngleRad: 0.85,
      eccentricity: 0.004,
      radiusEarth: 0.286,
      massEarth: 0.015,
      gravityG: 0.183,
      tempK: 130,
      internalHeatK: 680,
      atmosphere: 'Следы SO2 (вулканические плюмы)',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0.15,
      hazards: ['Сверхактивный вулканизм', 'Жёсткий радиационный пояс Юпитера'],
      biosignature: null,
      color: '#eab308',
      resources: { ionRichness: 0, iceReserve: 10, oreReserve: 520, rareReserve: 290, isoReserve: 135 },
    },
    {
      id: 'sol-europa',
      starId: 'sol',
      name: 'Европа',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-jupiter',
      orbitAu: 5.209,
      moonOrbitKm: 670_900,
      moonPeriodDays: 3.551,
      initialAngleRad: 2.4,
      eccentricity: 0.009,
      radiusEarth: 0.245,
      massEarth: 0.008,
      gravityG: 0.134,
      tempK: 102,
      internalHeatK: 155,
      atmosphere: 'Следы O2 (экзосфера)',
      waterPresence: 'Подлёдный океан',
      inHabitableZone: false,
      trueEsi: 0.28,
      hazards: ['Радиационный пояс Юпитера'],
      biosignature: null,
      color: '#a5f3fc',
      resources: { ionRichness: 0, iceReserve: 880, oreReserve: 110, rareReserve: 40, isoReserve: 22 },
    },
    {
      id: 'sol-ganymede',
      starId: 'sol',
      name: 'Ганимед',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-jupiter',
      orbitAu: 5.211,
      moonOrbitKm: 1_070_400,
      moonPeriodDays: 7.155,
      initialAngleRad: 4.1,
      eccentricity: 0.001,
      radiusEarth: 0.413,
      massEarth: 0.025,
      gravityG: 0.146,
      tempK: 110,
      internalHeatK: 125,
      atmosphere: 'Следы O2 · Собственная магнитосфера',
      waterPresence: 'Подлёдный океан',
      inHabitableZone: false,
      trueEsi: 0.29,
      hazards: [],
      biosignature: null,
      color: '#a3b3c2',
      resources: { ionRichness: 0, iceReserve: 740, oreReserve: 260, rareReserve: 85, isoReserve: 28 },
    },
    {
      id: 'sol-callisto',
      starId: 'sol',
      name: 'Каллисто',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-jupiter',
      orbitAu: 5.217,
      moonOrbitKm: 1_882_700,
      moonPeriodDays: 16.689,
      initialAngleRad: 5.7,
      eccentricity: 0.007,
      radiusEarth: 0.378,
      massEarth: 0.018,
      gravityG: 0.126,
      tempK: 134,
      atmosphere: 'Следы CO2',
      waterPresence: 'Подлёдный океан',
      inHabitableZone: false,
      trueEsi: 0.25,
      hazards: [],
      biosignature: null,
      color: '#8f9aa8',
      resources: { ionRichness: 0, iceReserve: 690, oreReserve: 310, rareReserve: 95, isoReserve: 20 },
    },
    // Saturn System + Harvestable Rings A/B/C
    {
      id: 'sol-saturn',
      starId: 'sol',
      name: 'Сатурн',
      kind: 'GAS_GIANT',
      orbitAu: 9.537,
      initialAngleRad: 3.1,
      eccentricity: 0.056,
      radiusEarth: 9.45,
      massEarth: 95.2,
      gravityG: 1.06,
      tempK: 134,
      internalHeatK: 165,
      ringInnerR: 1.24,
      ringOuterR: 2.34,
      ringComposition: 'ICE',
      atmosphere: 'H2 / He / He-3 (спокойная)',
      waterPresence: 'Плотная атмосфера',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Кольцевая пыль на низких орбитах'],
      biosignature: null,
      color: '#e9d8a6',
      resources: { ionRichness: 86, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    },
    {
      id: 'sol-saturn-rings',
      starId: 'sol',
      name: 'Кольца Сатурна A/B/C',
      kind: 'RING',
      parentBodyId: 'sol-saturn',
      orbitAu: 9.538,
      moonOrbitKm: 112_000,
      moonPeriodDays: 0.48,
      initialAngleRad: 1.2,
      eccentricity: 0.002,
      ringComposition: 'ICE',
      ringInnerR: 1.24,
      ringOuterR: 2.34,
      radiusEarth: 0.06,
      massEarth: 0.000005,
      gravityG: 0.001,
      tempK: 85,
      atmosphere: 'Вакуум / кристаллы чистого H2O',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Риск микроударов ледяных глыб при высокой скорости'],
      biosignature: null,
      color: '#e0cfa8',
      resources: { ionRichness: 0, iceReserve: 2400, oreReserve: 90, rareReserve: 45, isoReserve: 28 },
    },
    {
      id: 'sol-enceladus',
      starId: 'sol',
      name: 'Энцелад',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-saturn',
      orbitAu: 9.539,
      moonOrbitKm: 238_040,
      moonPeriodDays: 1.37,
      initialAngleRad: 3.19,
      eccentricity: 0.005,
      radiusEarth: 0.04,
      massEarth: 0.00002,
      gravityG: 0.011,
      tempK: 75,
      internalHeatK: 145,
      atmosphere: 'Водяные гейзеры южного полюса',
      waterPresence: 'Подлёдный океан',
      inHabitableZone: false,
      trueEsi: 0.22,
      hazards: [],
      biosignature: null,
      color: '#e0f2fe',
      resources: { ionRichness: 0, iceReserve: 780, oreReserve: 80, rareReserve: 24, isoReserve: 26 },
    },
    {
      id: 'sol-rhea',
      starId: 'sol',
      name: 'Рея',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-saturn',
      orbitAu: 9.541,
      moonOrbitKm: 527_108,
      moonPeriodDays: 4.518,
      initialAngleRad: 0.45,
      eccentricity: 0.001,
      radiusEarth: 0.12,
      massEarth: 0.00039,
      gravityG: 0.027,
      tempK: 76,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0.16,
      hazards: [],
      biosignature: null,
      color: '#cbd5e1',
      resources: { ionRichness: 0, iceReserve: 540, oreReserve: 140, rareReserve: 35, isoReserve: 12 },
    },
    {
      id: 'sol-titan',
      starId: 'sol',
      name: 'Титан',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-saturn',
      orbitAu: 9.545,
      moonOrbitKm: 1_221_870,
      moonPeriodDays: 15.945,
      initialAngleRad: 5.05,
      eccentricity: 0.029,
      radiusEarth: 0.404,
      massEarth: 0.0225,
      gravityG: 0.138,
      tempK: 94,
      internalHeatK: 118,
      atmosphere: '1.45 бар N2 / CH4 (оранжевая дымка)',
      waterPresence: 'Подлёдный океан',
      inHabitableZone: false,
      trueEsi: 0.34,
      hazards: ['Криогенные углеводородные моря и ливни'],
      biosignature: null,
      color: '#eab05c',
      resources: { ionRichness: 0, iceReserve: 820, oreReserve: 170, rareReserve: 65, isoReserve: 42 },
    },
    {
      id: 'sol-iapetus',
      starId: 'sol',
      name: 'Япет',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-saturn',
      orbitAu: 9.561,
      moonOrbitKm: 3_560_820,
      moonPeriodDays: 79.321,
      initialAngleRad: 2.15,
      eccentricity: 0.028,
      radiusEarth: 0.115,
      massEarth: 0.0003,
      gravityG: 0.023,
      tempK: 110,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0.15,
      hazards: [],
      biosignature: null,
      color: '#a8a29e',
      resources: { ionRichness: 0, iceReserve: 460, oreReserve: 160, rareReserve: 55, isoReserve: 18 },
    },
    // Uranus System
    {
      id: 'sol-uranus',
      starId: 'sol',
      name: 'Уран',
      kind: 'ICE_GIANT',
      orbitAu: 19.19,
      initialAngleRad: 0.35,
      eccentricity: 0.047,
      radiusEarth: 4.01,
      massEarth: 14.5,
      gravityG: 0.89,
      tempK: 76,
      internalHeatK: 82,
      ringInnerR: 1.56,
      ringOuterR: 2.02,
      ringComposition: 'ICE',
      atmosphere: 'H2 / He / CH4 (наклон оси 98°)',
      waterPresence: 'Плотная атмосфера',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Экстремальный наклон оси вращения'],
      biosignature: null,
      color: '#67e8f9',
      resources: { ionRichness: 74, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    },
    {
      id: 'sol-miranda',
      starId: 'sol',
      name: 'Миранда',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-uranus',
      orbitAu: 19.191,
      moonOrbitKm: 129_390,
      moonPeriodDays: 1.413,
      initialAngleRad: 1.1,
      eccentricity: 0.001,
      radiusEarth: 0.037,
      massEarth: 0.000011,
      gravityG: 0.008,
      tempK: 60,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0.12,
      hazards: ['Гигантские тектонические уступы (20 км)'],
      biosignature: null,
      color: '#bae6fd',
      resources: { ionRichness: 0, iceReserve: 410, oreReserve: 120, rareReserve: 35, isoReserve: 14 },
    },
    {
      id: 'sol-ariel',
      starId: 'sol',
      name: 'Ариэль',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-uranus',
      orbitAu: 19.192,
      moonOrbitKm: 190_900,
      moonPeriodDays: 2.52,
      initialAngleRad: 2.9,
      eccentricity: 0.001,
      radiusEarth: 0.091,
      massEarth: 0.00022,
      gravityG: 0.027,
      tempK: 60,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0.14,
      hazards: [],
      biosignature: null,
      color: '#cce7f5',
      resources: { ionRichness: 0, iceReserve: 520, oreReserve: 145, rareReserve: 40, isoReserve: 15 },
    },
    {
      id: 'sol-titania',
      starId: 'sol',
      name: 'Титания',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-uranus',
      orbitAu: 19.194,
      moonOrbitKm: 435_910,
      moonPeriodDays: 8.706,
      initialAngleRad: 4.5,
      eccentricity: 0.001,
      radiusEarth: 0.124,
      massEarth: 0.00059,
      gravityG: 0.038,
      tempK: 70,
      atmosphere: 'Следы CO2',
      waterPresence: 'Подлёдный океан',
      inHabitableZone: false,
      trueEsi: 0.16,
      hazards: [],
      biosignature: null,
      color: '#b8ccd9',
      resources: { ionRichness: 0, iceReserve: 590, oreReserve: 190, rareReserve: 52, isoReserve: 20 },
    },
    {
      id: 'sol-oberon',
      starId: 'sol',
      name: 'Оберон',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-uranus',
      orbitAu: 19.196,
      moonOrbitKm: 583_520,
      moonPeriodDays: 13.463,
      initialAngleRad: 5.9,
      eccentricity: 0.001,
      radiusEarth: 0.119,
      massEarth: 0.00051,
      gravityG: 0.035,
      tempK: 70,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0.15,
      hazards: [],
      biosignature: null,
      color: '#9fb0bf',
      resources: { ionRichness: 0, iceReserve: 510, oreReserve: 205, rareReserve: 58, isoReserve: 19 },
    },
    // Neptune System + Retrograde Triton
    {
      id: 'sol-neptune',
      starId: 'sol',
      name: 'Нептун',
      kind: 'ICE_GIANT',
      orbitAu: 30.07,
      initialAngleRad: 1.2,
      eccentricity: 0.009,
      radiusEarth: 3.88,
      massEarth: 17.1,
      gravityG: 1.14,
      tempK: 72,
      internalHeatK: 96,
      ringInnerR: 1.65,
      ringOuterR: 2.18,
      ringComposition: 'ICE',
      atmosphere: 'H2 / He / CH4 / Xe',
      waterPresence: 'Плотная атмосфера',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Сверхзвуковые штормы'],
      biosignature: null,
      color: '#60a5fa',
      resources: { ionRichness: 78, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    },
    {
      id: 'sol-triton',
      starId: 'sol',
      name: 'Тритон (ретрогр.)',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-neptune',
      orbitAu: 30.073,
      moonOrbitKm: 354_759,
      moonPeriodDays: 5.877,
      retrograde: true,
      initialAngleRad: 2.1,
      eccentricity: 0.001,
      radiusEarth: 0.212,
      massEarth: 0.0036,
      gravityG: 0.079,
      tempK: 38,
      internalHeatK: 92,
      atmosphere: 'Азотные гейзеры (0.00002 бар N2)',
      waterPresence: 'Подлёдный океан',
      inHabitableZone: false,
      trueEsi: 0.17,
      hazards: ['Ретроградная орбита захвата', 'Криовулканизм N2'],
      biosignature: null,
      color: '#c7d8e8',
      resources: { ionRichness: 0, iceReserve: 840, oreReserve: 170, rareReserve: 72, isoReserve: 38 },
    },
    // Kuiper Belt + Pluto/Charon + Eris
    {
      id: 'sol-pluto',
      starId: 'sol',
      name: 'Плутон',
      kind: 'DWARF_PLANET',
      orbitAu: 39.48,
      initialAngleRad: 4.55,
      eccentricity: 0.249,
      argPeriRad: 1.98,
      radiusEarth: 0.186,
      massEarth: 0.0022,
      gravityG: 0.063,
      tempK: 44,
      atmosphere: 'Разрежённая N2 / CH4 / CO',
      waterPresence: 'Подлёдный океан',
      inHabitableZone: false,
      trueEsi: 0.14,
      hazards: ['Крайне слабый солнечный поток'],
      biosignature: null,
      color: '#d6c1a9',
      resources: { ionRichness: 0, iceReserve: 760, oreReserve: 160, rareReserve: 62, isoReserve: 34 },
    },
    {
      id: 'sol-charon',
      starId: 'sol',
      name: 'Харон',
      kind: 'ICE_MOON',
      parentBodyId: 'sol-pluto',
      orbitAu: 39.481,
      moonOrbitKm: 19_591,
      moonPeriodDays: 6.387,
      initialAngleRad: 0.7,
      eccentricity: 0.001,
      radiusEarth: 0.095,
      massEarth: 0.00026,
      gravityG: 0.029,
      tempK: 53,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0.12,
      hazards: [],
      biosignature: null,
      color: '#9da6b0',
      resources: { ionRichness: 0, iceReserve: 520, oreReserve: 120, rareReserve: 45, isoReserve: 22 },
    },
    {
      id: 'sol-kuiper',
      starId: 'sol',
      name: 'Пояс Койпера',
      kind: 'ICE_BELT',
      orbitAu: 42.5,
      initialAngleRad: 4.8,
      eccentricity: 0.08,
      beltSpectralType: 'C',
      radiusEarth: 0.1,
      massEarth: 0.002,
      gravityG: 0.01,
      tempK: 42,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Крайне слабый солнечный поток'],
      biosignature: null,
      color: '#7dd3fc',
      resources: { ionRichness: 0, iceReserve: 1100, oreReserve: 220, rareReserve: 95, isoReserve: 46 },
    },
    {
      id: 'sol-eris',
      starId: 'sol',
      name: 'Эрида',
      kind: 'DWARF_PLANET',
      orbitAu: 67.8,
      initialAngleRad: 2.8,
      eccentricity: 0.44,
      argPeriRad: 2.65,
      radiusEarth: 0.182,
      massEarth: 0.0028,
      gravityG: 0.084,
      tempK: 30,
      atmosphere: 'Вымерзший метановый иней',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0.11,
      hazards: ['Глубокий рассеянный диск'],
      biosignature: null,
      color: '#e2e8f0',
      resources: { ionRichness: 0, iceReserve: 880, oreReserve: 140, rareReserve: 75, isoReserve: 52 },
    },
    // Halley's Comet (highly eccentric orbit crossing inner Solar System!)
    {
      id: 'sol-halley',
      starId: 'sol',
      name: 'Комета Галлея (1P)',
      kind: 'COMET',
      orbitAu: 17.83,
      initialAngleRad: 0.09,
      eccentricity: 0.89,
      argPeriRad: 1.94,
      radiusEarth: 0.0028,
      massEarth: 0.0000001,
      gravityG: 0.0005,
      tempK: 195,
      atmosphere: 'Кома H2O / CO / органика + ионный хвост',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Сверхвытянутая орбита (e=0.89)', 'Выбросы газопылевых струй'],
      biosignature: null,
      color: '#7dd3fc',
      resources: { ionRichness: 0, iceReserve: 960, oreReserve: 45, rareReserve: 80, isoReserve: 145 },
    },
  ];

  return {
    starId: star.id,
    hzInnerAu: 0.92,
    hzOuterAu: 1.65,
    bodies,
  };
}

function calcEsi(radiusE: number, gravityG: number, tempK: number, hasWater: boolean, goodAtmo: boolean): number {
  const fR = Math.pow(1 - Math.abs((radiusE - 1) / (radiusE + 1)), 0.57);
  const fG = Math.pow(1 - Math.abs((gravityG - 1) / (gravityG + 1)), 0.7);
  const fT = Math.pow(1 - Math.abs((tempK - 288) / (tempK + 288)), 3.2);
  let esi = Math.pow(fR * fG * fT, 1 / 3);
  if (hasWater) esi = Math.min(0.99, esi + 0.06);
  if (!goodAtmo) esi *= 0.82;
  return Number(clamp(esi, 0.08, 0.99).toFixed(2));
}

const ROMAN = ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'];
const MOON_ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];

/** Generates 2..5 moons and optional selectable RING body around a gas/ice giant. */
function spawnGiantSubSystem(
  star: StarNode,
  giant: CelestialBody,
  letter: string,
  eqTempK: number,
  rnd: () => number,
  bodies: CelestialBody[],
  isDarkRogue = false
): boolean {
  let producedIce = false;
  const giantRadiusKm = giant.radiusEarth * 6371;

  // Chance for selectable planetary ring (42% for normal giants, 55% for dark rogue giants)
  const hasRing = Boolean(giant.ringInnerR) || rnd() < (isDarkRogue ? 0.55 : 0.42);
  if (hasRing) {
    const isIceRing = eqTempK < 250 || isDarkRogue || rnd() < 0.75;
    const comp: 'ICE' | 'SILICATE' = isIceRing ? 'ICE' : 'SILICATE';
    giant.ringInnerR = 1.28;
    giant.ringOuterR = Number((2.05 + rnd() * 0.35).toFixed(2));
    giant.ringComposition = comp;
    if (isIceRing) producedIce = true;

    bodies.push({
      id: `${giant.id}-ring`,
      starId: star.id,
      parentBodyId: giant.id,
      name: `Кольца ${giant.name} (${isIceRing ? 'ледяные' : 'силикат.'})`,
      kind: 'RING',
      orbitAu: giant.orbitAu,
      moonOrbitKm: Math.round(giantRadiusKm * ((giant.ringInnerR + giant.ringOuterR) * 0.5)),
      moonPeriodDays: Number((0.42 + rnd() * 0.35).toFixed(2)),
      initialAngleRad: rnd() * Math.PI * 2,
      eccentricity: 0.002,
      ringComposition: comp,
      ringInnerR: giant.ringInnerR,
      ringOuterR: giant.ringOuterR,
      radiusEarth: 0.05,
      massEarth: 0.000004,
      gravityG: 0.001,
      tempK: Math.max(45, eqTempK),
      atmosphere: isIceRing ? 'Вакуум / ледяные глыбы H2O' : 'Вакуум / силикатная пыль',
      waterPresence: isIceRing ? 'Следы льда' : 'Нет',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Микроудары при высокой скорости'],
      biosignature: null,
      color: isIceRing ? '#bae6fd' : '#c8ad8d',
      resources: {
        ionRichness: 0,
        iceReserve: isIceRing ? Math.round(1400 + rnd() * 1200) : Math.round(40 + rnd() * 60),
        oreReserve: isIceRing ? Math.round(60 + rnd() * 80) : Math.round(720 + rnd() * 540),
        rareReserve: isIceRing ? Math.round(25 + rnd() * 45) : Math.round(260 + rnd() * 240),
        isoReserve: Math.round(18 + rnd() * 42),
      },
    });
  }

  const moonCount = isDarkRogue ? 2 + Math.floor(rnd() * 3) : 2 + Math.floor(rnd() * 4); // 2..5 moons
  let curOrbitMult = hasRing ? 3.8 : 2.9;

  for (let m = 0; m < moonCount; m++) {
    curOrbitMult *= 1.55 + rnd() * 0.45;
    const moonOrbitKm = Math.round(giantRadiusKm * curOrbitMult);
    const gmGiantKm3 = Math.max(12, giant.massEarth) * 398600.44;
    const periodDays = Number(
      Math.max(0.45, (2 * Math.PI * Math.sqrt(Math.pow(moonOrbitKm, 3) / gmGiantKm3)) / 86400).toFixed(2)
    );
    const isInnerTidal = m === 0 && rnd() < 0.45;
    const isIceMoon = !isInnerTidal && (eqTempK < 230 || isDarkRogue || rnd() < 0.72);
    if (isIceMoon) producedIce = true;

    const retrograde = m === moonCount - 1 && rnd() < 0.16;
    const tidalHeat = isInnerTidal
      ? Math.round(380 + rnd() * 320)
      : isIceMoon
        ? Math.round(Math.max(eqTempK, 85) + rnd() * 75)
        : Math.round(Math.max(40, eqTempK));

    // Rare chemosynthetic subsurface ocean biosphere in dark space (or very rarely around outer giants)
    const isChemoBio =
      isIceMoon &&
      ((isDarkRogue && m === 1 && rnd() < 0.34) || (!isDarkRogue && m === 1 && rnd() < 0.04));

    const rMoon = Number((0.06 + rnd() * 0.34).toFixed(2));
    const gravMoon = Number((0.02 + rMoon * 0.48).toFixed(2));
    const massMoon = Number(Math.max(0.0001, gravMoon * rMoon * rMoon).toFixed(4));

    bodies.push({
      id: `${giant.id}-m${m + 1}`,
      starId: star.id,
      parentBodyId: giant.id,
      name: `${giant.name}-${MOON_ROMAN[m] || m + 1}${retrograde ? ' (ретрогр.)' : ''}`,
      kind: isIceMoon ? 'ICE_MOON' : 'ROCKY_MOON',
      orbitAu: giant.orbitAu,
      moonOrbitKm,
      moonPeriodDays: periodDays,
      retrograde,
      initialAngleRad: rnd() * Math.PI * 2,
      eccentricity: 0.008,
      radiusEarth: rMoon,
      massEarth: massMoon,
      gravityG: gravMoon,
      tempK: Math.max(38, isInnerTidal ? Math.round(eqTempK + 70) : Math.round(eqTempK * 0.92)),
      internalHeatK: tidalHeat,
      atmosphere: isInnerTidal
        ? 'Вулканические плюмы SO2'
        : isIceMoon
          ? 'Экзосфера H2O / криогейзеры'
          : 'Вакуум',
      waterPresence: isIceMoon ? 'Подлёдный океан' : 'Следы льда',
      inHabitableZone: false,
      trueEsi: isChemoBio ? 0.38 : isIceMoon ? 0.24 : 0.17,
      hazards: isInnerTidal
        ? ['Приливный вулканизм', 'Радиационный пояс']
        : retrograde
          ? ['Ретроградная орбита захвата']
          : ['Приливный разогрев недр'],
      biosignature: isChemoBio
        ? 'Хемосинтетическая биосфера подлёдного океана (гидротермальные источники)'
        : null,
      isChemosyntheticOcean: isChemoBio || undefined,
      color: isInnerTidal ? '#eab308' : isChemoBio ? '#34d399' : isIceMoon ? '#a5f3fc' : '#94a3b8',
      resources: {
        ionRichness: 0,
        iceReserve: isIceMoon ? Math.round(520 + rnd() * 620) : Math.round(35 + rnd() * 90),
        oreReserve: isIceMoon ? Math.round(80 + rnd() * 140) : Math.round(360 + rnd() * 420),
        rareReserve: isInnerTidal ? Math.round(140 + rnd() * 190) : Math.round(35 + rnd() * 95),
        isoReserve: isInnerTidal ? Math.round(65 + rnd() * 90) : Math.round(12 + rnd() * 38),
      },
    });
  }

  return producedIce;
}

/** Builds a dark-space Rogue Object system (Rogue Gas Giant, Cold Brown Dwarf L/T/Y, or Rogue Super-Earth). */
function buildRogueSystem(star: StarNode): StarSystemData {
  const rnd = mulberry32(star.seed);
  const bodies: CelestialBody[] = [];

  if (star.rogueKind === 'BROWN_DWARF') {
    const bdId = `${star.id}-star`;
    const bdBody: CelestialBody = {
      id: bdId,
      starId: star.id,
      name: `${star.name} (${star.spectral}-карлик)`,
      kind: 'STAR',
      orbitAu: 0,
      initialAngleRad: 0,
      eccentricity: 0,
      radiusEarth: Number((star.radiusSolar * 109).toFixed(1)),
      massEarth: Math.round(star.massSolar * 333000),
      gravityG: 35,
      tempK: star.tempK,
      internalHeatK: star.tempK,
      starMassSolar: star.massSolar,
      starRadiusSolar: star.radiusSolar,
      starLuminositySolar: star.luminositySolar,
      starTempK: star.tempK,
      starComponent: 'A',
      atmosphere:
        star.spectral === 'L'
          ? 'Раскалённые облака силикатов и железа (багровый спектр)'
          : 'Холодная метано-аммиачная оболочка (ИК-излучение)',
      waterPresence: 'Плотная атмосфера',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Крайне слабое оптическое освещение — используйте ИК-визор'],
      biosignature: null,
      color: star.spectral === 'L' ? '#b91c1c' : star.spectral === 'T' ? '#581c87' : '#1e1b4b',
      resources: { ionRichness: 92, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    };
    bodies.push(bdBody);

    // Compact system of 3..5 tidally heated icy & rocky moons orbiting the brown dwarf!
    const count = 3 + Math.floor(rnd() * 3);
    let au = 0.008 + rnd() * 0.006;
    for (let i = 0; i < count; i++) {
      const isIce = i >= 1 || rnd() < 0.7;
      const isChemoBio = isIce && i === 1 && rnd() < 0.42;
      const eqT = Math.max(42, Math.round(star.tempK * Math.sqrt(star.radiusSolar * 0.00465 / (2 * au))));
      const tidalHeat = Math.round(Math.max(eqT, 120) + (i <= 1 ? 180 + rnd() * 220 : 50 + rnd() * 80));
      const rE = Number((0.28 + rnd() * 0.85).toFixed(2));
      const g = Number((0.18 + rE * 0.75).toFixed(2));

      bodies.push({
        id: `${star.id}-bd-${i}`,
        starId: star.id,
        name: `${star.name.split(' ')[0]} ${ROMAN[i]}`,
        kind: isIce ? 'ICE_MOON' : 'ROCKY',
        orbitAu: Number(au.toFixed(4)),
        initialAngleRad: rnd() * Math.PI * 2,
        eccentricity: Number((0.01 + rnd() * 0.04).toFixed(3)),
        radiusEarth: rE,
        massEarth: Number((g * rE * rE).toFixed(3)),
        gravityG: g,
        tempK: Math.max(48, Math.round(eqT + (i <= 1 ? 45 : 10))),
        internalHeatK: tidalHeat,
        tidallyLocked: true,
        atmosphere: isChemoBio
          ? '0.35 бар N2 / CH4 · Тёплые криогейзеры'
          : isIce
            ? 'Криогенная экзосфера H2O'
            : 'Вулканические пары SO2',
        waterPresence: isIce ? 'Подлёдный океан' : 'Нет',
        inHabitableZone: false,
        trueEsi: isChemoBio ? 0.42 : 0.24,
        hazards: ['Приливный захват', 'Тёмное небо (ИК-навигация)'],
        biosignature: isChemoBio
          ? 'Хемосинтетическая биосфера подлёдного океана (гидротермальные источники)'
          : null,
        isChemosyntheticOcean: isChemoBio || undefined,
        color: isChemoBio ? '#34d399' : isIce ? '#7dd3fc' : '#a8a29e',
        resources: {
          ionRichness: 0,
          iceReserve: isIce ? Math.round(780 + rnd() * 720) : Math.round(40 + rnd() * 60),
          oreReserve: Math.round(180 + rnd() * 340),
          rareReserve: Math.round(80 + rnd() * 170),
          isoReserve: Math.round(35 + rnd() * 85),
        },
      });
      au *= 1.65 + rnd() * 0.45;
    }

    // Outer icy refueling ring / debris cloud
    bodies.push({
      id: `${star.id}-bd-icebelt`,
      starId: star.id,
      name: `Ледяной ореол ${star.name.split(' ')[0]}`,
      kind: 'ICE_BELT',
      orbitAu: Number((au * 1.4).toFixed(3)),
      initialAngleRad: rnd() * Math.PI * 2,
      eccentricity: 0.05,
      beltSpectralType: 'C',
      radiusEarth: 0.08,
      massEarth: 0.001,
      gravityG: 0.01,
      tempK: 34,
      atmosphere: 'Вакуум',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Тёмный пояс льда'],
      biosignature: null,
      color: '#60a5fa',
      resources: { ionRichness: 0, iceReserve: 1450, oreReserve: 160, rareReserve: 85, isoReserve: 65 },
    });
  } else if (star.rogueKind === 'FFP_GIANT') {
    const giantId = `${star.id}-rogue-giant`;
    const mEarth = Math.max(320, Math.round(star.massSolar * 333000));
    const giantBody: CelestialBody = {
      id: giantId,
      starId: star.id,
      name: star.name,
      kind: 'GAS_GIANT',
      orbitAu: 0,
      initialAngleRad: 0,
      eccentricity: 0,
      radiusEarth: Number((10.5 + rnd() * 3.2).toFixed(1)),
      massEarth: mEarth,
      gravityG: Number((2.2 + rnd() * 2.8).toFixed(2)),
      tempK: star.tempK,
      internalHeatK: Math.round(star.tempK + 140 + rnd() * 160),
      atmosphere: 'H2 / He / He-3 (внутреннее тепло ядра)',
      waterPresence: 'Плотная атмосфера',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Полная оптическая темнота — переключите визор в ИК-режим'],
      biosignature: null,
      color: '#475569',
      resources: {
        ionRichness: Math.round(88 + rnd() * 18),
        iceReserve: 0,
        oreReserve: 0,
        rareReserve: 0,
        isoReserve: 0,
      },
    };
    bodies.push(giantBody);
    spawnGiantSubSystem(star, giantBody, 'a', 68, rnd, bodies, true);
  } else {
    // ROGUE_SUPER_EARTH
    const seId = `${star.id}-rogue-se`;
    const hasChemo = rnd() < 0.35;
    const seBody: CelestialBody = {
      id: seId,
      starId: star.id,
      name: star.name,
      kind: 'ROCKY',
      orbitAu: 0,
      initialAngleRad: 0,
      eccentricity: 0,
      radiusEarth: Number((1.45 + rnd() * 0.75).toFixed(2)),
      massEarth: Number((2.8 + rnd() * 3.6).toFixed(2)),
      gravityG: Number((1.2 + rnd() * 0.9).toFixed(2)),
      tempK: star.tempK,
      internalHeatK: hasChemo ? 295 : 185,
      atmosphere: '18 бар H2 / He (парниковое удержание геотермального тепла)',
      waterPresence: hasChemo ? 'Подлёдный океан' : 'Следы льда',
      inHabitableZone: false,
      trueEsi: hasChemo ? 0.46 : 0.25,
      hazards: ['Полная темнота (нет материнской звезды)', 'Плотная водородная оболочка'],
      biosignature: hasChemo
        ? 'Хемосинтетическая биосфера подлёдного океана (геотермальный оазис)'
        : null,
      isChemosyntheticOcean: hasChemo || undefined,
      color: '#64748b',
      resources: {
        ionRichness: 0,
        iceReserve: 950,
        oreReserve: 740,
        rareReserve: 460,
        isoReserve: 185,
      },
    };
    bodies.push(seBody);

    // 1..2 captured icy moons around the rogue super-Earth
    const mCount = 1 + Math.floor(rnd() * 2);
    for (let m = 0; m < mCount; m++) {
      bodies.push({
        id: `${seId}-m${m + 1}`,
        starId: star.id,
        parentBodyId: seId,
        name: `${star.name.split(' ')[0]}-${MOON_ROMAN[m]}`,
        kind: 'ICE_MOON',
        orbitAu: 0,
        moonOrbitKm: Math.round(145_000 + m * 165_000 + rnd() * 60_000),
        moonPeriodDays: Number((2.4 + m * 5.2).toFixed(2)),
        initialAngleRad: rnd() * Math.PI * 2,
        eccentricity: 0.01,
        radiusEarth: Number((0.12 + rnd() * 0.14).toFixed(2)),
        massEarth: 0.002,
        gravityG: 0.08,
        tempK: 40,
        internalHeatK: 95,
        atmosphere: 'Вакуум',
        waterPresence: 'Следы льда',
        inHabitableZone: false,
        trueEsi: 0.14,
        hazards: ['Низкая гравитация — лёгкая добыча льда'],
        biosignature: null,
        color: '#94a3b8',
        resources: { ionRichness: 0, iceReserve: 840, oreReserve: 190, rareReserve: 110, isoReserve: 65 },
      });
    }
  }

  return {
    starId: star.id,
    hzInnerAu: 0,
    hzOuterAu: 0,
    bodies,
  };
}

/** Builds a White Dwarf (D) or Neutron Star / Pulsar (NS) procedural system. */
function buildRemnantSystem(star: StarNode): StarSystemData {
  const rnd = mulberry32(star.seed);
  const isPulsar = star.spectral === 'NS';

  const bodies: CelestialBody[] = [
    {
      id: `${star.id}-star`,
      starId: star.id,
      name: `${star.name} (${isPulsar ? 'Пульсар' : 'Белый карлик'})`,
      kind: 'STAR',
      orbitAu: 0,
      initialAngleRad: 0,
      eccentricity: 0,
      radiusEarth: Math.max(0.002, Number((star.radiusSolar * 109).toFixed(3))),
      massEarth: Math.round(star.massSolar * 333000),
      gravityG: isPulsar ? 999 : 350000,
      tempK: star.tempK,
      starMassSolar: star.massSolar,
      starRadiusSolar: star.radiusSolar,
      starLuminositySolar: star.luminositySolar,
      starTempK: star.tempK,
      starComponent: 'A',
      atmosphere: isPulsar ? 'Синхротронная магнитосфера' : 'Вырожденная углеродно-кислородная оболочка',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: isPulsar
        ? ['Экстремальное гамма-излучение пульсара', 'Сверхсильное магнитное поле']
        : ['Жёсткий УФ-поток белого карлика'],
      biosignature: null,
      color: isPulsar ? '#c084fc' : '#e0f2fe',
      resources: { ionRichness: 24, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    },
  ];

  // Giant disrupted-planet debris ring (signature feature of White Dwarfs!)
  if (!isPulsar) {
    bodies.push({
      id: `${star.id}-debris-ring`,
      starId: star.id,
      name: `Кольцо обломков ${star.name} (M/Rare)`,
      kind: 'RING',
      orbitAu: Number((0.18 + rnd() * 0.25).toFixed(2)),
      initialAngleRad: rnd() * Math.PI * 2,
      eccentricity: 0.03,
      ringComposition: 'METALLIC',
      ringInnerR: 1.5,
      ringOuterR: 3.2,
      radiusEarth: 0.08,
      massEarth: 0.001,
      gravityG: 0.002,
      tempK: 620,
      internalHeatK: 620,
      atmosphere: 'Вакуум / раскалённая металлическая пыль',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Разорванная приливами планета — клондайк Rare/Iso'],
      biosignature: null,
      color: '#fbbf24',
      resources: {
        ionRichness: 0,
        iceReserve: 0,
        oreReserve: 1400,
        rareReserve: 1150,
        isoReserve: 340,
      },
    });
  }

  // 2..3 scorched pulsar/remnant planets rich in rare metals & isotopes
  const pCount = 2 + Math.floor(rnd() * 2);
  let au = isPulsar ? 0.35 : 0.95;
  for (let i = 0; i < pCount; i++) {
    bodies.push({
      id: `${star.id}-rem-${i}`,
      starId: star.id,
      name: `${star.name} ${ROMAN[i]}`,
      kind: 'ROCKY',
      orbitAu: Number(au.toFixed(2)),
      initialAngleRad: rnd() * Math.PI * 2,
      eccentricity: Number((0.02 + rnd() * 0.09).toFixed(3)),
      radiusEarth: Number((0.55 + rnd() * 1.1).toFixed(2)),
      massEarth: Number((0.4 + rnd() * 2.2).toFixed(2)),
      gravityG: Number((0.32 + rnd() * 1.1).toFixed(2)),
      tempK: isPulsar ? Math.round(520 + rnd() * 380) : Math.round(140 + rnd() * 160),
      internalHeatK: isPulsar ? 780 : 260,
      atmosphere: isPulsar ? 'Обожжённая кора / пары металлов' : 'Вакуум / CO2',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0.14,
      hazards: isPulsar ? ['Радиационное облучение пульсара', 'Сверхтяжёлые изотопы'] : ['УФ-излучение'],
      biosignature: null,
      color: isPulsar ? '#a855f7' : '#94a3b8',
      resources: {
        ionRichness: 0,
        iceReserve: isPulsar ? 0 : 25,
        oreReserve: Math.round(640 + rnd() * 520),
        rareReserve: Math.round(320 + rnd() * 380),
        isoReserve: Math.round((isPulsar ? 140 : 65) + rnd() * 120),
      },
    });
    au *= 2.1 + rnd() * 0.8;
  }

  // Surviving outer gas/ice giant + icy moons for expedition sustainability
  const giantId = `${star.id}-rem-giant`;
  const giant: CelestialBody = {
    id: giantId,
    starId: star.id,
    name: `${star.name} ${ROMAN[pCount]}`,
    kind: 'ICE_GIANT',
    orbitAu: Number((au * 1.65).toFixed(2)),
    initialAngleRad: rnd() * Math.PI * 2,
    eccentricity: 0.06,
    radiusEarth: 5.4,
    massEarth: 32,
    gravityG: 1.18,
    tempK: 55,
    internalHeatK: 95,
    atmosphere: 'H2 / He / Xe',
    waterPresence: 'Плотная атмосфера',
    inHabitableZone: false,
    trueEsi: 0,
    hazards: ['Выживший внешний гигант'],
    biosignature: null,
    color: '#60a5fa',
    resources: { ionRichness: 82, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
  };
  bodies.push(giant);
  spawnGiantSubSystem(star, giant, ROMAN[pCount], 55, rnd, bodies, false);

  return {
    starId: star.id,
    hzInnerAu: 0.04,
    hzOuterAu: 0.09,
    bodies,
  };
}

export function generateStarSystem(star: StarNode): StarSystemData {
  const existing = systemCache.get(star.id);
  if (existing) return existing;

  if (star.id === 'sol') {
    const sol = buildSolSystem(star);
    systemCache.set(star.id, sol);
    return sol;
  }

  if (star.landmark) {
    return buildLandmarkSystem(star);
  }

  if (star.isRogue) {
    const rogueSys = buildRogueSystem(star);
    systemCache.set(star.id, rogueSys);
    return rogueSys;
  }

  if (star.spectral === 'D' || star.spectral === 'NS') {
    const remSys = buildRemnantSystem(star);
    systemCache.set(star.id, remSys);
    return remSys;
  }

  const rnd = mulberry32(star.seed);
  const totalLum =
    star.binaryType === 'CLOSE_P' && star.companionLuminositySolar
      ? star.luminositySolar + star.companionLuminositySolar
      : star.luminositySolar;
  const lumSqrt = Math.sqrt(Math.max(0.001, totalLum));
  const hzInnerAu = Number((0.92 * lumSqrt).toFixed(3));
  const hzOuterAu = Number((1.62 * lumSqrt).toFixed(3));
  const hzMidAu = (hzInnerAu + hzOuterAu) * 0.5;

  const bodies: CelestialBody[] = [];

  // Primary Star A (for close P-type binary, both stars orbit shared barycenter!)
  const isCloseBinary = star.binaryType === 'CLOSE_P' && Boolean(star.companionMassSolar);
  const isWideBinary = star.binaryType === 'WIDE_S' && Boolean(star.companionMassSolar);

  if (isCloseBinary) {
    const sep = star.companionSeparationAu ?? 0.14;
    const mA = star.massSolar;
    const mB = star.companionMassSolar ?? mA * 0.6;
    const mTot = mA + mB;
    const rA = Number((sep * (mB / mTot)).toFixed(4));
    const rB = Number((sep * (mA / mTot)).toFixed(4));

    bodies.push({
      id: `${star.id}-star`,
      starId: star.id,
      name: `${star.name.replace(' AB', '')} A`,
      kind: 'STAR',
      orbitAu: rA,
      initialAngleRad: 0,
      eccentricity: 0,
      radiusEarth: Math.round(star.radiusSolar * 109),
      massEarth: Math.round(star.massSolar * 333000),
      gravityG: 20,
      tempK: star.tempK,
      starMassSolar: star.massSolar,
      starRadiusSolar: star.radiusSolar,
      starLuminositySolar: star.luminositySolar,
      starTempK: star.tempK,
      starComponent: 'A',
      atmosphere: 'Звёздная корона A (тесная двойная)',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Обмен массой в тесной паре'],
      biosignature: null,
      color: tempToColor(star.tempK),
      resources: { ionRichness: 18, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    });

    bodies.push({
      id: `${star.id}-star-b`,
      starId: star.id,
      name: `${star.name.replace(' AB', '')} B`,
      kind: 'STAR',
      orbitAu: rB,
      initialAngleRad: Math.PI,
      eccentricity: 0,
      radiusEarth: Math.round((star.companionRadiusSolar ?? 0.6) * 109),
      massEarth: Math.round(mB * 333000),
      gravityG: 22,
      tempK: star.companionTempK ?? 4200,
      starMassSolar: mB,
      starRadiusSolar: star.companionRadiusSolar ?? 0.6,
      starLuminositySolar: star.companionLuminositySolar ?? 0.2,
      starTempK: star.companionTempK ?? 4200,
      starComponent: 'B',
      atmosphere: 'Звёздная корона B (тесная двойная)',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Высокий поток излучения'],
      biosignature: null,
      color: tempToColor(star.companionTempK ?? 4200),
      resources: { ionRichness: 16, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    });
  } else {
    bodies.push({
      id: `${star.id}-star`,
      starId: star.id,
      name: isWideBinary ? `${star.name.split('+')[0].trim()} (Комп. A)` : `${star.name} (орбита сбора)`,
      kind: 'STAR',
      orbitAu: 0,
      initialAngleRad: 0,
      eccentricity: 0,
      radiusEarth: Math.round(star.radiusSolar * 109),
      massEarth: Math.round(star.massSolar * 333000),
      gravityG: 20,
      tempK: star.tempK,
      starMassSolar: star.massSolar,
      starRadiusSolar: star.radiusSolar,
      starLuminositySolar: star.luminositySolar,
      starTempK: star.tempK,
      starComponent: 'A',
      atmosphere: 'Звёздная корона / плазма',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: [
        star.spectral === 'M'
          ? 'Частые корональные вспышки (радиация)'
          : star.isGiantStar
            ? 'Мощный звёздный ветер гиганта'
            : 'Высокий поток излучения',
      ],
      biosignature: null,
      color: tempToColor(star.tempK),
      resources: { ionRichness: 15, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    });
  }

  // Determine number of major orbital slots (5..9) around Primary (or circumbinary barycenter)
  const slotCount = 5 + Math.floor(rnd() * 4);
  let placedHabitable = false;
  let placedGasGiant = false;
  let placedIceSource = false;

  // Keep inner planets clear of close binary stability zone (>= 2.8 * separation)
  const closeBinMinAu = isCloseBinary ? (star.companionSeparationAu ?? 0.14) * 3.2 : 0.04;
  const maxAuCap = isWideBinary ? Math.max(5.5, (star.companionSeparationAu ?? 35) * 0.38) : 90;
  const minAu = Math.max(closeBinMinAu, 0.22 * lumSqrt);
  const orbits: number[] = [];
  let curAu = minAu * (0.78 + rnd() * 0.45);
  for (let i = 0; i < slotCount; i++) {
    if (curAu > maxAuCap && orbits.length >= 4) break;
    orbits.push(Number(curAu.toFixed(3)));
    curAu *= 1.52 + rnd() * 0.52;
  }

  const wantHabitable = Boolean(star.hasGuaranteedHabitable) || (star.spectral !== 'B' && rnd() < 0.16);
  if (wantHabitable && orbits.length > 0) {
    let closestIdx = 0;
    let bestDiff = Infinity;
    orbits.forEach((au, idx) => {
      const diff = Math.abs(au - hzMidAu);
      if (diff < bestDiff) {
        bestDiff = diff;
        closestIdx = idx;
      }
    });
    orbits[closestIdx] = Number((hzInnerAu + (hzOuterAu - hzInnerAu) * (0.25 + rnd() * 0.5)).toFixed(3));
    orbits.sort((a, b) => a - b);
  }

  const baseNameA = isWideBinary ? star.name.split('+')[0].trim() : star.name;
  let romanIdx = 0;

  for (let i = 0; i < orbits.length; i++) {
    const au = orbits[i];
    const eqTempK = Math.round(
      (278 * Math.pow(Math.max(0.001, totalLum), 0.25)) / Math.sqrt(Math.max(0.02, au))
    );
    const inHz = au >= hzInnerAu * 0.95 && au <= hzOuterAu * 1.05;
    const angle = rnd() * Math.PI * 2;
    const frostLineAu = Math.max(0.45, 2.6 * lumSqrt);
    const isTidallyLocked = star.spectral === 'M' && au < 0.28;

    if (wantHabitable && inHz && !placedHabitable) {
      placedHabitable = true;
      const radiusEarth = Number((0.88 + rnd() * 0.36).toFixed(2));
      const gravityG = Number((0.82 + rnd() * 0.38).toFixed(2));
      const surfTemp = Math.round(clamp(eqTempK + 18 + (rnd() * 20 - 10), 268, 308));
      const trueEsi = Number(clamp(0.8 + rnd() * 0.17, 0.8, 0.97).toFixed(2));
      const bios = [
        'Спектральные линии O2 + CH4 в неравновесной пропорции',
        'Фотосинтетический «красный край» хлорофилловых аналогов',
        'Органические сульфиды и активный углеродный цикл океанов',
        'Устойчивая кислородная атмосфера (21% O2) и сезонные сдвиги альбедо',
      ];
      const letter = ROMAN[romanIdx++] || `${i + 1}`;
      bodies.push({
        id: `${star.id}-p-${i}`,
        starId: star.id,
        name: `${baseNameA} ${letter}`,
        kind: 'TERRESTRIAL',
        orbitAu: au,
        initialAngleRad: angle,
        eccentricity: Number((0.01 + rnd() * 0.04).toFixed(3)),
        radiusEarth,
        massEarth: Number((gravityG * radiusEarth * radiusEarth).toFixed(2)),
        gravityG,
        tempK: surfTemp,
        internalHeatK: surfTemp + 8,
        tidallyLocked: isTidallyLocked,
        atmosphere: `${(0.75 + rnd() * 0.7).toFixed(2)} бар N2 / O2 / H2O`,
        waterPresence: 'Жидкие океаны',
        inHabitableZone: true,
        trueEsi,
        hazards: isTidallyLocked
          ? ['Приливной захват (жизнь в поясе терминатора)', 'Вспышки красного карлика']
          : [],
        biosignature: bios[Math.floor(rnd() * bios.length)],
        color: '#34d399',
        resources: {
          ionRichness: 0,
          iceReserve: Math.round(120 + rnd() * 160),
          oreReserve: Math.round(250 + rnd() * 200),
          rareReserve: Math.round(60 + rnd() * 80),
          isoReserve: Math.round(8 + rnd() * 14),
        },
      });
      continue;
    }

    const isOuter = au > frostLineAu;
    const roll = rnd();

    if (isOuter && (!placedGasGiant || roll < 0.45)) {
      placedGasGiant = true;
      const isIceGiant = roll > 0.3;
      const letter = ROMAN[romanIdx++] || `${i + 1}`;
      const giantId = `${star.id}-p-${i}`;
      const ionRichness = Math.round(isIceGiant ? 58 + rnd() * 30 : 72 + rnd() * 28);

      const giant: CelestialBody = {
        id: giantId,
        starId: star.id,
        name: `${baseNameA} ${letter}`,
        kind: isIceGiant ? 'ICE_GIANT' : 'GAS_GIANT',
        orbitAu: au,
        initialAngleRad: angle,
        eccentricity: Number((0.01 + rnd() * 0.06).toFixed(3)),
        radiusEarth: Number((isIceGiant ? 3.4 + rnd() * 2.4 : 8.5 + rnd() * 5.0).toFixed(1)),
        massEarth: Math.round(isIceGiant ? 12 + rnd() * 28 : 80 + rnd() * 480),
        gravityG: Number((isIceGiant ? 0.9 + rnd() * 0.6 : 1.3 + rnd() * 1.8).toFixed(2)),
        tempK: Math.max(42, eqTempK),
        internalHeatK: Math.max(95, eqTempK + 45),
        atmosphere: isIceGiant ? 'H2 / He / CH4 / Xe' : 'H2 / He / He-3',
        waterPresence: 'Плотная атмосфера',
        inHabitableZone: false,
        trueEsi: 0,
        hazards: isIceGiant ? ['Криогенные ураганы'] : ['Сильные магнитные пояса', 'Глубокий гравитационный колодец'],
        biosignature: null,
        color: isIceGiant ? '#60a5fa' : '#d6a46d',
        resources: { ionRichness, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
      };
      bodies.push(giant);

      if (spawnGiantSubSystem(star, giant, letter, eqTempK, rnd, bodies, false)) {
        placedIceSource = true;
      }
    } else if (roll < 0.25 || (i === orbits.length - 1 && !placedIceSource)) {
      const isIceBelt = isOuter || !placedIceSource;
      const specRoll = rnd();
      const beltSpec: 'C' | 'S' | 'M' = isIceBelt ? 'C' : specRoll < 0.35 ? 'M' : specRoll < 0.72 ? 'S' : 'C';
      if (isIceBelt || beltSpec === 'C') placedIceSource = true;
      bodies.push({
        id: `${star.id}-belt-${i}`,
        starId: star.id,
        name:
          beltSpec === 'C'
            ? `Углисто-ледяной пояс ${baseNameA} (C-тип)`
            : beltSpec === 'M'
              ? `Металлический пояс ${baseNameA} (M-тип)`
              : `Силикатный пояс ${baseNameA} (S-тип)`,
        kind: isIceBelt ? 'ICE_BELT' : 'ASTEROID_BELT',
        orbitAu: au,
        initialAngleRad: angle,
        eccentricity: 0.06,
        beltSpectralType: beltSpec,
        radiusEarth: 0.08,
        massEarth: 0.001,
        gravityG: 0.01,
        tempK: Math.max(35, eqTempK),
        atmosphere: 'Вакуум',
        waterPresence: beltSpec === 'C' ? 'Следы льда' : 'Нет',
        inHabitableZone: false,
        trueEsi: 0,
        hazards: ['Плотное поле обломков'],
        biosignature: null,
        color: beltSpec === 'C' ? '#7dd3fc' : beltSpec === 'M' ? '#d4b483' : '#94a3b8',
        resources: {
          ionRichness: 0,
          iceReserve: beltSpec === 'C' ? Math.round(720 + rnd() * 680) : Math.round(45 + rnd() * 110),
          oreReserve: beltSpec === 'S' ? Math.round(680 + rnd() * 520) : Math.round(240 + rnd() * 340),
          rareReserve: beltSpec === 'M' ? Math.round(420 + rnd() * 360) : Math.round(70 + rnd() * 140),
          isoReserve: beltSpec === 'M' ? Math.round(75 + rnd() * 95) : Math.round(16 + rnd() * 38),
        },
      });
    } else {
      const letter = ROMAN[romanIdx++] || `${i + 1}`;
      const isDwarf = isOuter && rnd() < 0.32;
      const radiusEarth = isDwarf
        ? Number((0.12 + rnd() * 0.14).toFixed(2))
        : Number((0.45 + rnd() * 1.45).toFixed(2));
      const gravityG = isDwarf
        ? Number((0.03 + rnd() * 0.09).toFixed(2))
        : Number((0.35 + rnd() * 1.55).toFixed(2));
      const greenhouse = inHz ? Math.round(rnd() * 65 - 15) : Math.round(rnd() * 140);
      const surfTemp = Math.max(36, eqTempK + (isDwarf ? 0 : greenhouse));
      const hasWater = !isDwarf && inHz && surfTemp >= 255 && surfTemp <= 335 && rnd() < 0.45;
      const goodAtmo = !isDwarf && inHz && rnd() < 0.55;
      const trueEsi = calcEsi(radiusEarth, gravityG, surfTemp, hasWater, goodAtmo);
      const isTerrestrial = !isDwarf && inHz && trueEsi >= 0.62;
      const hazards: string[] = [];
      if (isTidallyLocked) hazards.push('Приливной захват (вечный день / ночь)');
      if (surfTemp > 420) hazards.push('Сверхвысокая температура поверхности');
      if (surfTemp < 180) hazards.push('Криогенная поверхность');
      if (gravityG > 1.6) hazards.push('Повышенная гравитация');
      if (!goodAtmo && !isDwarf) hazards.push('Токсичная или разрежённая атмосфера');

      bodies.push({
        id: `${star.id}-p-${i}`,
        starId: star.id,
        name: `${baseNameA} ${letter}${isDwarf ? ' (карлик)' : ''}`,
        kind: isDwarf ? 'DWARF_PLANET' : isTerrestrial ? 'TERRESTRIAL' : 'ROCKY',
        orbitAu: au,
        initialAngleRad: angle,
        eccentricity: Number((isDwarf ? 0.14 + rnd() * 0.18 : 0.01 + rnd() * 0.08).toFixed(3)),
        radiusEarth,
        massEarth: Number((gravityG * radiusEarth * radiusEarth).toFixed(3)),
        gravityG,
        tempK: surfTemp,
        internalHeatK: surfTemp,
        tidallyLocked: isTidallyLocked,
        atmosphere: isDwarf
          ? 'Вакуум / криогенный иней'
          : goodAtmo
            ? `${(0.4 + rnd() * 1.4).toFixed(2)} бар N2 / CO2 / следы O2`
            : surfTemp > 450
              ? `${(4 + rnd() * 40).toFixed(1)} бар CO2 / SO2`
              : `${(0.01 + rnd() * 0.4).toFixed(2)} бар CO2 / Ar`,
        waterPresence: hasWater ? 'Жидкие океаны' : surfTemp < 240 ? 'Следы льда' : 'Нет',
        inHabitableZone: inHz,
        trueEsi,
        hazards,
        biosignature: trueEsi >= 0.78 ? 'Слабые фотохимические биомаркеры в атмосфере' : null,
        color: isDwarf ? '#cbd5e1' : isTerrestrial ? '#2dd4bf' : surfTemp > 430 ? '#f59e0b' : '#a8a29e',
        resources: {
          ionRichness: 0,
          iceReserve: isDwarf || surfTemp < 260 || hasWater ? Math.round(180 + rnd() * 340) : Math.round(rnd() * 35),
          oreReserve: Math.round(320 + rnd() * 440),
          rareReserve: Math.round(70 + rnd() * 160),
          isoReserve: Math.round(10 + rnd() * 32),
        },
      });
    }
  }

  // Guarantee at least one gas/ice giant if none generated
  if (!placedGasGiant) {
    const outerAu = Number(Math.min(maxAuCap * 0.92, (orbits[orbits.length - 1] || 3) * 1.55).toFixed(2));
    const giantId = `${star.id}-giant-fallback`;
    const fallbackGiant: CelestialBody = {
      id: giantId,
      starId: star.id,
      name: `${baseNameA} ${ROMAN[romanIdx++] || 'x'}`,
      kind: 'ICE_GIANT',
      orbitAu: outerAu,
      initialAngleRad: rnd() * Math.PI * 2,
      eccentricity: 0.03,
      radiusEarth: 4.2,
      massEarth: 18,
      gravityG: 1.05,
      tempK: 68,
      internalHeatK: 96,
      atmosphere: 'H2 / He / CH4 / Xe',
      waterPresence: 'Плотная атмосфера',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Высотные ветры'],
      biosignature: null,
      color: '#60a5fa',
      resources: { ionRichness: Math.round(62 + rnd() * 26), iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    };
    bodies.push(fallbackGiant);
    spawnGiantSubSystem(star, fallbackGiant, 'x', 68, rnd, bodies, false);
  }

  // --- WIDE S-TYPE BINARY COMPANION STAR B & ITS OWN PLANETARY SUB-SYSTEM ---
  if (isWideBinary && star.companionMassSolar) {
    const compId = `${star.id}-star-b`;
    const compSep = star.companionSeparationAu ?? 32;
    const compSpec = star.companionSpectral ?? 'K';
    const compTemp = star.companionTempK ?? 4500;
    const compMass = star.companionMassSolar;
    const compRadius = star.companionRadiusSolar ?? 0.65;
    const compLum = star.companionLuminositySolar ?? 0.25;
    const compName = star.name.includes('+')
      ? `${star.name.split('+')[0].replace(/\s+A\s*$/, '').trim()} B`
      : `${star.name.replace(' AB', '')} B`;

    bodies.push({
      id: compId,
      starId: star.id,
      name: `${compName} (${compSpec === 'D' ? 'Белый карлик' : 'Комп. B'})`,
      kind: 'STAR',
      orbitAu: compSep,
      initialAngleRad: Number((1.1 + rnd() * 4.2).toFixed(2)),
      eccentricity: 0.08,
      radiusEarth: Math.max(0.01, Number((compRadius * 109).toFixed(2))),
      massEarth: Math.round(compMass * 333000),
      gravityG: compSpec === 'D' ? 300000 : 24,
      tempK: compTemp,
      starMassSolar: compMass,
      starRadiusSolar: compRadius,
      starLuminositySolar: compLum,
      starTempK: compTemp,
      starComponent: 'B',
      atmosphere: compSpec === 'D' ? 'Вырожденная атмосфера белого карлика' : 'Звёздная корона компаньона B',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: ['Удалённый компаньон S-типа'],
      biosignature: null,
      color: compSpec === 'D' ? '#e0f2fe' : tempToColor(compTemp),
      resources: { ionRichness: 18, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    });

    if (compSpec === 'D') {
      // Disrupted debris ring around White Dwarf companion (like Sirius B / 40 Eri B)
      bodies.push({
        id: `${compId}-debris`,
        starId: star.id,
        parentBodyId: compId,
        name: `Диск обломков ${compName}`,
        kind: 'RING',
        orbitAu: 0.22,
        initialAngleRad: rnd() * Math.PI * 2,
        eccentricity: 0.03,
        ringComposition: 'METALLIC',
        ringInnerR: 1.5,
        ringOuterR: 3.1,
        radiusEarth: 0.06,
        massEarth: 0.0005,
        gravityG: 0.002,
        tempK: 540,
        atmosphere: 'Металлическая пыль предела Роша',
        waterPresence: 'Нет',
        inHabitableZone: false,
        trueEsi: 0,
        hazards: ['Богатый диск редких металлов и изотопов'],
        biosignature: null,
        color: '#fbbf24',
        resources: { ionRichness: 0, iceReserve: 0, oreReserve: 1100, rareReserve: 840, isoReserve: 220 },
      });
    } else {
      // 2..3 planets orbiting Companion B
      const compLumSqrt = Math.sqrt(Math.max(0.01, compLum));
      const subCount = 2 + Math.floor(rnd() * 2);
      let subAu = Math.max(0.25, 0.55 * compLumSqrt);
      for (let s = 0; s < subCount; s++) {
        const isSubGiant = s === subCount - 1;
        const eqT = Math.max(52, Math.round((278 * Math.pow(Math.max(0.01, compLum), 0.25)) / Math.sqrt(subAu)));
        const subId = `${compId}-p${s}`;
        const subBody: CelestialBody = isSubGiant
          ? {
              id: subId,
              starId: star.id,
              parentBodyId: compId,
              name: `${compName} ${ROMAN[s]}`,
              kind: 'ICE_GIANT',
              orbitAu: Number(subAu.toFixed(2)),
              initialAngleRad: rnd() * Math.PI * 2,
              eccentricity: 0.03,
              radiusEarth: Number((3.8 + rnd() * 2.6).toFixed(1)),
              massEarth: Math.round(16 + rnd() * 34),
              gravityG: 1.12,
              tempK: eqT,
              internalHeatK: eqT + 35,
              atmosphere: 'H2 / He / CH4',
              waterPresence: 'Плотная атмосфера',
              inHabitableZone: false,
              trueEsi: 0,
              hazards: ['Подсистема компаньона B'],
              biosignature: null,
              color: '#38bdf8',
              resources: { ionRichness: Math.round(68 + rnd() * 24), iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
            }
          : {
              id: subId,
              starId: star.id,
              parentBodyId: compId,
              name: `${compName} ${ROMAN[s]}`,
              kind: eqT > 245 && eqT < 320 && rnd() < 0.45 ? 'TERRESTRIAL' : 'ROCKY',
              orbitAu: Number(subAu.toFixed(2)),
              initialAngleRad: rnd() * Math.PI * 2,
              eccentricity: 0.03,
              radiusEarth: Number((0.65 + rnd() * 0.75).toFixed(2)),
              massEarth: Number((0.45 + rnd() * 1.4).toFixed(2)),
              gravityG: Number((0.42 + rnd() * 0.85).toFixed(2)),
              tempK: eqT,
              atmosphere: eqT > 245 && eqT < 320 ? '0.9 бар N2 / CO2' : '0.08 бар CO2 / Ar',
              waterPresence: eqT > 245 && eqT < 320 ? 'Жидкие океаны' : 'Следы льда',
              inHabitableZone: eqT > 245 && eqT < 320,
              trueEsi: eqT > 245 && eqT < 320 ? 0.72 : 0.34,
              hazards: ['Подсистема компаньона B'],
              biosignature: null,
              color: eqT > 245 && eqT < 320 ? '#2dd4bf' : '#d6a46d',
              resources: {
                ionRichness: 0,
                iceReserve: Math.round(180 + rnd() * 220),
                oreReserve: Math.round(320 + rnd() * 260),
                rareReserve: Math.round(90 + rnd() * 120),
                isoReserve: Math.round(18 + rnd() * 34),
              },
            };
        bodies.push(subBody);
        if (isSubGiant) {
          spawnGiantSubSystem(star, subBody, ROMAN[s], eqT, rnd, bodies, false);
        }
        subAu *= 2.1 + rnd() * 0.5;
      }
    }
  }

  // --- 0..2 HIGH-ECCENTRICITY COMETS (e = 0.68..0.91) ---
  const cometCount = rnd() < 0.3 ? 0 : rnd() < 0.78 ? 1 : 2;
  for (let c = 0; c < cometCount; c++) {
    const eComet = Number((0.68 + rnd() * 0.23).toFixed(2));
    const periAu = Number((Math.max(0.28, 0.55 * lumSqrt) * (0.7 + rnd() * 0.9)).toFixed(2));
    const aComet = Number(Math.min(isWideBinary ? maxAuCap * 0.8 : 42, periAu / (1 - eComet)).toFixed(2));
    const cName = COMET_NAMES[(Math.floor(rnd() * COMET_NAMES.length) + c) % COMET_NAMES.length];
    bodies.push({
      id: `${star.id}-comet-${c}`,
      starId: star.id,
      name: `${cName}-${(star.seed % 89) + 10 + c}`,
      kind: 'COMET',
      orbitAu: aComet,
      initialAngleRad: Number((0.05 + rnd() * 0.55).toFixed(2)),
      eccentricity: eComet,
      argPeriRad: Number((rnd() * Math.PI * 2).toFixed(2)),
      radiusEarth: 0.003,
      massEarth: 0.0000001,
      gravityG: 0.0005,
      tempK: 175,
      atmosphere: 'Ледяная кома + ионно-пылевой хвост',
      waterPresence: 'Следы льда',
      inHabitableZone: false,
      trueEsi: 0,
      hazards: [`Эксцентриситет e=${eComet.toFixed(2)}`, 'Вытянутая орбита перехвата'],
      biosignature: null,
      color: '#7dd3fc',
      resources: {
        ionRichness: 0,
        iceReserve: Math.round(780 + rnd() * 520),
        oreReserve: Math.round(30 + rnd() * 50),
        rareReserve: Math.round(55 + rnd() * 90),
        isoReserve: Math.round(95 + rnd() * 115),
      },
    });
  }

  const data: StarSystemData = {
    starId: star.id,
    hzInnerAu,
    hzOuterAu,
    bodies,
  };
  systemCache.set(star.id, data);
  return data;
}

function buildLandmarkSystem(star: StarNode): StarSystemData {
  const lm = star.landmark!;
  const rnd = mulberry32(star.seed);
  const starColor = lm.accentColor || tempToColor(star.tempK);

  const bodies: CelestialBody[] = [
    {
      id: `${star.id}-star`,
      starId: star.id,
      name: `${star.name} (центр наблюдения)`,
      kind: 'STAR',
      orbitAu: 0,
      initialAngleRad: 0,
      eccentricity: 0,
      radiusEarth: Math.max(2, Math.round(star.radiusSolar * 109)),
      massEarth: Math.round(star.massSolar * 333000),
      gravityG: lm.kind === 'PULSAR' ? 999 : 24,
      tempK: star.tempK,
      starMassSolar: star.massSolar,
      starRadiusSolar: star.radiusSolar,
      starLuminositySolar: star.luminositySolar,
      starTempK: star.tempK,
      starComponent: 'A',
      atmosphere:
        lm.kind === 'NEBULA'
          ? 'Ионизированная оболочка Hα / OIII'
          : lm.kind === 'PULSAR'
            ? 'Релятивистская электрон-позитронная магнитосфера'
            : 'Протяжённая конвективная корона',
      waterPresence: 'Нет',
      inHabitableZone: false,
      trueEsi: 0,
      hazards:
        lm.kind === 'PULSAR'
          ? ['Экстремальный синхротронный поток', 'Гамма-джеты']
          : lm.kind === 'SUPERGIANT'
            ? ['Колоссальный звёздный ветер', 'Инфракрасная пылевая завеса']
            : ['Усиленное ионизирующее излучение'],
      biosignature: null,
      color: starColor,
      resources: { ionRichness: 38, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
    },
  ];

  const scale = lm.kind === 'SUPERGIANT' ? 6.5 : lm.kind === 'NEBULA' ? 3.2 : lm.kind === 'CLUSTER' ? 2.4 : 1.0;

  bodies.push({
    id: `${star.id}-inner`,
    starId: star.id,
    name:
      lm.kind === 'PULSAR'
        ? 'Оплавленное ядро PSR-b'
        : lm.kind === 'NEBULA'
          ? 'Ионизированная глобула Альфа'
          : lm.kind === 'SUPERGIANT'
            ? 'Обожжённый остаток мантии'
            : `${star.name} b (внутренняя)`,
    kind: 'ROCKY',
    orbitAu: Number((1.4 * scale).toFixed(2)),
    initialAngleRad: rnd() * Math.PI * 2,
    eccentricity: 0.08,
    radiusEarth: 0.72,
    massEarth: 0.45,
    gravityG: 0.34,
    tempK: lm.kind === 'PULSAR' ? 620 : lm.kind === 'SUPERGIANT' ? 1180 : 480,
    internalHeatK: lm.kind === 'SUPERGIANT' ? 1180 : 620,
    atmosphere: lm.kind === 'NEBULA' ? 'Разрежённый ионизированный газ' : 'Силикатный пар / вакуум',
    waterPresence: 'Нет',
    inHabitableZone: false,
    trueEsi: 0.14,
    hazards: ['Повышенный радиационный фон'],
    biosignature: null,
    color: lm.kind === 'PULSAR' ? '#c084fc' : '#f97316',
    resources: {
      ionRichness: 0,
      iceReserve: 20,
      oreReserve: 620,
      rareReserve: 340,
      isoReserve: 95,
    },
  });

  bodies.push({
    id: `${star.id}-belt`,
    starId: star.id,
    name:
      lm.kind === 'PROTO_DISK'
        ? 'Главный протопланетный диск Веги'
        : lm.kind === 'NEBULA'
          ? 'Кольцо кометных узлов'
          : 'Внешний пылевой пояс',
    kind: 'ASTEROID_BELT',
    orbitAu: Number((3.6 * scale).toFixed(2)),
    initialAngleRad: rnd() * Math.PI * 2,
    eccentricity: 0.04,
    beltSpectralType: 'M',
    radiusEarth: 0.1,
    massEarth: 0.002,
    gravityG: 0.01,
    tempK: 145,
    atmosphere: 'Вакуум / межзвёздная пыль',
    waterPresence: 'Следы льда',
    inHabitableZone: false,
    trueEsi: 0,
    hazards: ['Высокая плотность микропыли'],
    biosignature: null,
    color: lm.accentColor,
    resources: {
      ionRichness: 0,
      iceReserve: 540,
      oreReserve: 780,
      rareReserve: 360,
      isoReserve: 120,
    },
  });

  const giantId = `${star.id}-giant`;
  const giantAu = Number((8.2 * scale).toFixed(2));
  const giantAngle = rnd() * Math.PI * 2;
  const giantBody: CelestialBody = {
    id: giantId,
    starId: star.id,
    name: lm.kind === 'NEBULA' ? 'Газовый сгусток (узел ION)' : `${star.name} c (гигант)`,
    kind: 'GAS_GIANT',
    orbitAu: giantAu,
    initialAngleRad: giantAngle,
    eccentricity: 0.03,
    radiusEarth: 11.4,
    massEarth: 290,
    gravityG: 2.1,
    tempK: 130,
    internalHeatK: 185,
    atmosphere: 'H2 / He / обогащённый He-3',
    waterPresence: 'Плотная атмосфера',
    inHabitableZone: false,
    trueEsi: 0,
    hazards: ['Магнитосферные бури'],
    biosignature: null,
    color: lm.kind === 'NEBULA' ? '#38bdf8' : '#eab308',
    resources: { ionRichness: 96, iceReserve: 0, oreReserve: 0, rareReserve: 0, isoReserve: 0 },
  };
  bodies.push(giantBody);
  spawnGiantSubSystem(star, giantBody, 'c', 95, rnd, bodies, false);

  bodies.push({
    id: `${star.id}-outer-ice`,
    starId: star.id,
    name: 'Внешнее облако комет',
    kind: 'ICE_BELT',
    orbitAu: Number((15.5 * scale).toFixed(2)),
    initialAngleRad: rnd() * Math.PI * 2,
    eccentricity: 0.07,
    beltSpectralType: 'C',
    radiusEarth: 0.09,
    massEarth: 0.001,
    gravityG: 0.01,
    tempK: 42,
    atmosphere: 'Вакуум',
    waterPresence: 'Следы льда',
    inHabitableZone: false,
    trueEsi: 0,
    hazards: [],
    biosignature: null,
    color: '#7dd3fc',
    resources: {
      ionRichness: 0,
      iceReserve: 1400,
      oreReserve: 260,
      rareReserve: 130,
      isoReserve: 85,
    },
  });

  const data: StarSystemData = {
    starId: star.id,
    hzInnerAu: Number((0.92 * Math.sqrt(Math.max(0.1, Math.min(200, star.luminositySolar)))).toFixed(2)),
    hzOuterAu: Number((1.62 * Math.sqrt(Math.max(0.1, Math.min(200, star.luminositySolar)))).toFixed(2)),
    bodies,
  };
  systemCache.set(star.id, data);
  return data;
}

/**
 * Computes long-range interferometer forecast with distance & tier uncertainty.
 */
export function computeLongRangeScan(
  target: StarNode,
  from: StarNode,
  interferometerTier: number,
  extraRangeLy = 0
): LongRangeScanResult {
  const sys = generateStarSystem(target);
  const dist = Math.max(0.5, starDistanceLy(target, from));
  const maxRange = 14 + interferometerTier * 18 + extraRangeLy;
  const ratio = dist / maxRange;
  const confidencePct = Math.round(clamp(98 - ratio * 52 + (interferometerTier - 1) * 4, 28, 98));
  const uncertainty = (100 - confidencePct) / 100;

  const rnd = mulberry32(target.seed ^ (interferometerTier * 7919));

  const gasGiants = sys.bodies.filter((b) => b.kind === 'GAS_GIANT' || b.kind === 'ICE_GIANT').length;
  const iceSources = sys.bodies.filter(
    (b) =>
      b.kind === 'ICE_MOON' ||
      b.kind === 'ICE_BELT' ||
      (b.kind === 'RING' && b.ringComposition === 'ICE') ||
      b.resources.iceReserve >= 200
  ).length;
  const hzBodies = sys.bodies.filter((b) => b.inHabitableZone && b.kind !== 'STAR');
  const maxTrueEsi = hzBodies.reduce((acc, b) => Math.max(acc, b.trueEsi), 0);

  const ggSpread = Math.ceil(uncertainty * 2);
  const estimatedGasGiants =
    confidencePct >= 82
      ? `${gasGiants} (подтверждено)`
      : `${Math.max(0, gasGiants - ggSpread)}–${gasGiants + ggSpread} (оценка)`;

  const iceSpread = Math.ceil(uncertainty * 2);
  const estimatedIceBodies =
    confidencePct >= 82
      ? `${iceSources} тел / колец`
      : `${Math.max(0, iceSources - iceSpread)}–${iceSources + iceSpread} источников`;

  let hzSignature: LongRangeScanResult['hzSignature'] = 'NONE';
  let estimatedEsiMin: number | null = null;
  let estimatedEsiMax: number | null = null;

  if (hzBodies.length > 0) {
    const err = Number((0.04 + uncertainty * 0.24).toFixed(2));
    const jitter = (rnd() * 2 - 1) * err * 0.45;
    const estCenter = clamp(maxTrueEsi + jitter, 0.15, 0.96);
    estimatedEsiMin = Number(clamp(estCenter - err, 0.1, 0.95).toFixed(2));
    estimatedEsiMax = Number(clamp(estCenter + err, estimatedEsiMin + 0.04, 0.99).toFixed(2));

    if (estCenter >= 0.74) hzSignature = 'STRONG';
    else if (estCenter >= 0.56) hzSignature = 'PROMISING';
    else hzSignature = 'WEAK';
  } else if (!target.landmark && !target.isRogue && uncertainty > 0.48 && rnd() < 0.22) {
    hzSignature = 'WEAK';
    estimatedEsiMin = 0.25;
    estimatedEsiMax = 0.55;
  }

  let scanNotes = 'Типовая звёздная система. ';
  if (target.isRogue) {
    scanNotes =
      target.rogueKind === 'BROWN_DWARF'
        ? 'Холодный коричневый карлик с компактной системой приливных лун. Вероятен подлёдный океан с хемосинтезом.'
        : target.rogueKind === 'FFP_GIANT'
          ? 'Тёмный блуждающий газовый гигант-сирота: идеальный межзвёздный узел дозаправки ION и льда.'
          : 'Блуждающая суперземля в тёмном космосе — богатые залежи редких металлов, изотопов и льда.';
  } else if (target.landmark) {
    scanNotes = `Астрофизическая достопримечательность: ${target.landmark.subtitle}. Оценка научной награды: +${target.landmark.scienceReward} Data и редкие изотопы.`;
  } else if (target.spectral === 'D') {
    scanNotes = 'Белый карлик с плотным кольцом обломков разорванных планет — экстремальные запасы Rare/Iso.';
  } else if (target.spectral === 'NS') {
    scanNotes = 'Пульсар / нейтронная звезда: опасный фон радиации, но уникальные изотопы на обожжённых ядрах.';
  } else if (hzSignature === 'STRONG') {
    scanNotes = 'Обнаружены выраженные линии H2O/O2 в зоне обитаемости — высокий приоритет экспедиции.';
  } else if (hzSignature === 'PROMISING') {
    scanNotes = 'Зафиксирован кандидат земной группы в зоне обитаемости; требуется орбитальная проверка.';
  } else if (target.binaryType === 'WIDE_S') {
    scanNotes = 'Широкая двойная S-типа: у звезды-компаньона B зафиксирована собственная подсистема орбит.';
  } else if (target.binaryType === 'CLOSE_P') {
    scanNotes = 'Тесная двойная P-типа: циркумбинарные планеты вращаются вокруг обеих звёзд сразу.';
  } else if (gasGiants >= 2) {
    scanNotes = 'Богатая система гигантов и спутников — перспективный узел дозаправки ION и льда.';
  } else if (iceSources >= 2) {
    scanNotes = 'Значительные запасы водного льда в спутниках, кольцах и поясах.';
  }

  return {
    scannedAtTier: interferometerTier,
    confidencePct,
    estimatedGasGiants,
    estimatedIceBodies,
    hzSignature,
    estimatedEsiMin,
    estimatedEsiMax,
    scanNotes,
  };
}
