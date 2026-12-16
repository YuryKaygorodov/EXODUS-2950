import { mulberry32, hashString, clamp } from './prng';
import { stateToKeplerElements, type BodyGravityInfo } from './orbitalPhysics';
import type {
  ActivePadState,
  BodyDssState,
  CelestialBody,
  CrewGroup,
  OrbitRegime,
  OrbitalShipState,
  ProbRange,
  ResourceFilterKey,
  SurfaceSite,
} from '../types/game';

export const MAX_LANDING_GRAVITY_G = 0.45;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export interface LandingEligibility {
  canLowOrbit: boolean;
  canLand: boolean;
  reason: string;
  lowOrbitBurnLox: number;
  landingBurnLox: number;
  liftoffBurnLox: number;
}

/**
 * Evaluates whether EXODUS-1 can descend to low orbit or land on the body surface,
 * and computes realistic LH2/LOX delta-v fuel costs based on surface gravity.
 */
export function evaluateOrbitAndLanding(body: CelestialBody, massFactor = 1.0): LandingEligibility {
  const mScale = Math.max(0.85, massFactor);

  if (body.kind === 'STAR') {
    return {
      canLowOrbit: true,
      canLand: false,
      reason: 'Звезда: посадка невозможна, доступна только корональная орбита сбора.',
      lowOrbitBurnLox: Math.round(8 * mScale),
      landingBurnLox: 0,
      liftoffBurnLox: 0,
    };
  }

  if (body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT') {
    const lowBurn = Math.round((6 + body.gravityG * 6) * mScale);
    return {
      canLowOrbit: true,
      canLand: false,
      reason: 'Газовый/ледяной гигант: твёрдая поверхность отсутствует. Спуск на низкую орбиту ускоряет скиммеры и зонды DSS.',
      lowOrbitBurnLox: lowBurn,
      landingBurnLox: 0,
      liftoffBurnLox: 0,
    };
  }

  if (body.kind === 'RING') {
    return {
      canLowOrbit: true,
      canLand: false,
      reason:
        body.ringComposition === 'ICE'
          ? 'Ледяные кольца в невесомости: посадка не требуется — собирайте глыбы льда бортовыми манипуляторами прямо с орбиты.'
          : 'Кольцо обломков в невесомости: собирайте силикатную руду и редкие металлы манипуляторами прямо с орбиты.',
      lowOrbitBurnLox: Math.max(2, Math.round(3 * mScale)),
      landingBurnLox: 0,
      liftoffBurnLox: 0,
    };
  }

  if (body.kind === 'COMET') {
    return {
      canLowOrbit: true,
      canLand: true,
      reason: 'Ядро кометы (микрогравитация): возможно якорение гарпунами и бурение сверхчистого льда и органо-изотопов.',
      lowOrbitBurnLox: Math.max(2, Math.round(3 * mScale)),
      landingBurnLox: Math.max(2, Math.round(3 * mScale)),
      liftoffBurnLox: Math.max(2, Math.round(3 * mScale)),
    };
  }

  if (body.kind === 'ASTEROID_BELT' || body.kind === 'ICE_BELT') {
    return {
      canLowOrbit: true,
      canLand: true,
      reason: 'Микрогравитация пояса: возможна стыковка (якорение) к крупному астероиду.',
      lowOrbitBurnLox: Math.max(2, Math.round(3 * mScale)),
      landingBurnLox: Math.max(3, Math.round(4 * mScale)),
      liftoffBurnLox: Math.max(2, Math.round(3 * mScale)),
    };
  }

  // Solid planet or moon
  const lowBurn = Math.max(4, Math.round((4 + body.gravityG * 10) * mScale));
  const crushingAtmo = body.atmosphere.includes('92 бар') || /\b([2-9]\d|\d{3,})\s*бар/.test(body.atmosphere);
  const extremeHeat = body.tempK > 680;

  if (body.id === 'sol-earth') {
    return {
      canLowOrbit: true,
      canLand: false,
      reason: 'Земля (Колыбель): посадка экспедиционного корпуса запрещена регламентом (1.00 g).',
      lowOrbitBurnLox: Math.round(14 * mScale),
      landingBurnLox: 0,
      liftoffBurnLox: 0,
    };
  }

  if (body.gravityG > MAX_LANDING_GRAVITY_G) {
    return {
      canLowOrbit: true,
      canLand: false,
      reason: `Гравитация ${body.gravityG.toFixed(2)} g превышает предел посадочных опор (${MAX_LANDING_GRAVITY_G} g). Доступна низкая орбита и челночные дроны.`,
      lowOrbitBurnLox: lowBurn,
      landingBurnLox: 0,
      liftoffBurnLox: 0,
    };
  }

  if (crushingAtmo || extremeHeat) {
    return {
      canLowOrbit: true,
      canLand: false,
      reason: 'Экстремальное давление или температура атмосферы: посадка корпуса невозможна.',
      lowOrbitBurnLox: lowBurn,
      landingBurnLox: 0,
      liftoffBurnLox: 0,
    };
  }

  const landingBurnLox = Math.max(5, Math.round((5 + body.gravityG * 38) * mScale));
  const liftoffBurnLox = Math.max(6, Math.round((6 + body.gravityG * 46) * mScale));

  return {
    canLowOrbit: true,
    canLand: true,
    reason: `Низкая гравитация (${body.gravityG.toFixed(2)} g ≤ ${MAX_LANDING_GRAVITY_G} g): разрешена посадка на просканированный регион.`,
    lowOrbitBurnLox: lowBurn,
    landingBurnLox,
    liftoffBurnLox,
  };
}

export function getOrbitYieldMultiplier(regime: OrbitRegime, isLandedSite: boolean): number {
  if (regime === 'SURFACE' && isLandedSite) return 2.25;
  if (regime === 'LOW_ORBIT') return 1.45;
  return 1.0;
}

const PROVINCE_PREFIXES = [
  'Разлом',
  'Плато',
  'Кратер',
  'Рифт',
  'Каньон',
  'Гряда',
  'Впадина',
  'Нагорье',
  'Равнина',
  'Аномалия',
  'Кальдера',
  'Шельф',
];

const PROVINCE_NAMES = [
  'Титания',
  'Керн',
  'Борея',
  'Аврора',
  'Гиперион',
  'Элизий',
  'Сирена',
  'Веста',
  'Океанида',
  'Аркадия',
  'Атакама',
  'Миранда',
  'Тарсис',
  'Геллада',
  'Оберон',
  'Каллисто',
  'Тетис',
  'Рея',
];

const SOLID_BIOME_TEMPLATES = [
  { focus: 'ICE' as const, biome: 'Ледниковая шапка / разлом', latBias: 'POLE' as const },
  { focus: 'ICE' as const, biome: 'Криовулканический бассейн', latBias: 'ANY' as const },
  { focus: 'RARE' as const, biome: 'Древний ударный кратер', latBias: 'ANY' as const },
  { focus: 'ORE' as const, biome: 'Базальтовое нагорье', latBias: 'EQ' as const },
  { focus: 'ISO' as const, biome: 'Глубинный тектонический рифт', latBias: 'ANY' as const },
  { focus: 'ORE' as const, biome: 'Силикатная равнина', latBias: 'EQ' as const },
  { focus: 'ICE' as const, biome: 'Мёрзлый каньон', latBias: 'MID' as const },
  { focus: 'RARE' as const, biome: 'Рудная магнитная жила', latBias: 'MID' as const },
  { focus: 'ORE' as const, biome: 'Щитовой массив коры', latBias: 'MID' as const },
  { focus: 'ISO' as const, biome: 'Радиогенный разлом', latBias: 'POLE' as const },
  { focus: 'RARE' as const, biome: 'Импактное кольцо', latBias: 'EQ' as const },
  { focus: 'ICE' as const, biome: 'Подлёдный карстовый сброс', latBias: 'ANY' as const },
];

const BELT_BIOMES = [
  { name: 'Сектор C-астероидов (ледяной)', focus: 'ICE' as const },
  { name: 'Сектор M-астероидов (никель-железо)', focus: 'ORE' as const },
  { name: 'Скопление осколков планетезимали', focus: 'RARE' as const },
  { name: 'Кометное ядро в дрейфе', focus: 'ICE' as const },
  { name: 'Радиогенный монолитный кластер', focus: 'ISO' as const },
  { name: 'Силикатный рой обломков', focus: 'ORE' as const },
  { name: 'Металло-рудный карман пояса', focus: 'RARE' as const },
  { name: 'Крио-облако микропланетезималей', focus: 'ICE' as const },
];

const GIANT_BANDS = [
  { name: 'Экваториальный струйный поток', lat: 2, hazard: 26, ionBonus: 1.42 },
  { name: 'Северный тропический пояс', lat: 22, hazard: 14, ionBonus: 1.15 },
  { name: 'Южный антициклонный пояс', lat: -24, hazard: 30, ionBonus: 1.55 },
  { name: 'Северный умеренный пояс', lat: 46, hazard: 11, ionBonus: 1.02 },
  { name: 'Южный штормовой фронт', lat: -48, hazard: 22, ionBonus: 1.28 },
  { name: 'Северный полярный вихрь', lat: 71, hazard: 18, ionBonus: 1.24 },
  { name: 'Южный полярный вихрь', lat: -72, hazard: 19, ionBonus: 1.26 },
];

const siteCache = new Map<string, SurfaceSite[]>();

/**
 * Generates 6-12 geological provinces (or 6-7 atmospheric belts for gas/ice giants,
 * or 6-8 sectors for asteroid/ice belts) with normalized resource potentials and richness ranges.
 * Planets are NEVER finitely depleted.
 */
export function getBodySurfaceSites(body: CelestialBody): SurfaceSite[] {
  const cached = siteCache.get(body.id);
  if (cached) return cached;

  const rnd = mulberry32(hashString(body.id) ^ 0x51a7b3);
  const sites: SurfaceSite[] = [];

  if (body.kind === 'STAR') {
    sites.push({
      id: `${body.id}-corona`,
      bodyId: body.id,
      name: 'Экваториальная корональная петля',
      biome: 'Звёздный ветер',
      latDeg: 8,
      lonDeg: 25,
      radiusDeg: 45,
      focus: 'ION',
      richnessLabel: 'Аварийный сбор',
      richnessMult: 1.0,
      minRichnessMult: 0.9,
      maxRichnessMult: 1.1,
      hazardPct: 18,
      iceWeight: 0,
      oreWeight: 0,
      rareWeight: 0,
      isoWeight: 0,
      ionRichness: 20,
      scienceBonus: 15,
    });
    siteCache.set(body.id, sites);
    return sites;
  }

  if (body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT') {
    const count = body.radiusEarth >= 6 ? 7 : 6;
    for (let i = 0; i < count; i++) {
      const band = GIANT_BANDS[i % GIANT_BANDS.length];
      const latDeg = clamp(Math.round(band.lat + (rnd() * 8 - 4)), -82, 82);
      const lonDeg = Math.round(((i * (360 / count) + rnd() * 34) % 360) - 180);
      const ionRichness = Math.round(
        clamp(body.resources.ionRichness * band.ionBonus * (0.9 + rnd() * 0.2), 25, 130)
      );
      sites.push({
        id: `${body.id}-band-${i}`,
        bodyId: body.id,
        name: band.name,
        biome: body.kind === 'ICE_GIANT' ? 'Криоатмосферный пояс' : 'Газовый широтный пояс',
        latDeg,
        lonDeg,
        radiusDeg: 32,
        focus: 'ION',
        richnessLabel: ionRichness >= 100 ? 'Высокая' : ionRichness >= 70 ? 'Средняя' : 'Умеренная',
        richnessMult: Number((ionRichness / 75).toFixed(2)),
        minRichnessMult: Number(clamp((ionRichness / 75) * 0.78, 0.55, 1.5).toFixed(2)),
        maxRichnessMult: Number(clamp((ionRichness / 75) * 1.45, 0.95, 2.25).toFixed(2)),
        hazardPct: band.hazard,
        iceWeight: 0,
        oreWeight: 0,
        rareWeight: 0,
        isoWeight: 0,
        ionRichness,
        scienceBonus: Math.round(14 + rnd() * 16),
      });
    }
    siteCache.set(body.id, sites);
    return sites;
  }

  if (body.kind === 'RING') {
    const isIceRing = body.ringComposition !== 'SILICATE' && body.ringComposition !== 'METALLIC';
    const isMetallic = body.ringComposition === 'METALLIC';
    const sectors = isIceRing
      ? [
          'Внешняя кромка кольца A (крупные глыбы льда)',
          'Щель Кассини (разрежённый коридор)',
          'Плотное ледяное кольцо B (богатая жила)',
          'Внутреннее кольцо C (пыле-ледяной пояс)',
          'Резонансный сектор спутника-пастуха',
          'Чистая криогенная полоса альбедо',
        ]
      : [
          'Внешняя кромка диска обломков',
          'Силикатная гряда разорванной мантии',
          'Ядро металлического роя (Fe/Ni/Pt)',
          'Изотопный карман приливного разрыва',
          'Внутренняя граница предела Роша',
          'Разрежённый сектор сбора',
        ];
    for (let i = 0; i < sectors.length; i++) {
      const latDeg = Math.round(rnd() * 30 - 15);
      const lonDeg = Math.round(((i * (360 / sectors.length) + rnd() * 24) % 360) - 180);
      const focus: SurfaceSite['focus'] = isIceRing
        ? i === 4
          ? 'ISO'
          : 'ICE'
        : isMetallic
          ? i % 2 === 0
            ? 'RARE'
            : 'ISO'
          : i % 2 === 0
            ? 'ORE'
            : 'RARE';
      const midRich = 1.15 + rnd() * 0.65;
      sites.push({
        id: `${body.id}-ring-${i}`,
        bodyId: body.id,
        name: sectors[i],
        biome: isIceRing ? 'Ледяное кольцо (невесомость)' : 'Кольцо обломков (невесомость)',
        latDeg,
        lonDeg,
        radiusDeg: 38,
        focus,
        richnessLabel: midRich >= 1.5 ? 'Клондайк' : 'Богатый сектор',
        richnessMult: Number(midRich.toFixed(2)),
        minRichnessMult: Number((midRich * 0.72).toFixed(2)),
        maxRichnessMult: Number((midRich * 1.45).toFixed(2)),
        hazardPct: Math.round(10 + rnd() * 18),
        iceWeight: isIceRing ? Number(clamp(0.84 + rnd() * 0.14, 0.7, 0.98).toFixed(3)) : 0.05,
        oreWeight: isIceRing ? 0.14 : Number(clamp(0.75 + rnd() * 0.2, 0.5, 0.96).toFixed(3)),
        rareWeight: isIceRing ? 0.12 : Number(clamp((isMetallic ? 0.85 : 0.65) + rnd() * 0.12, 0.4, 0.98).toFixed(3)),
        isoWeight: isMetallic ? Number(clamp(0.72 + rnd() * 0.2, 0.5, 0.95).toFixed(3)) : Number(clamp(0.28 + rnd() * 0.25, 0.1, 0.65).toFixed(3)),
        ionRichness: 0,
        scienceBonus: Math.round(16 + rnd() * 18),
      });
    }
    siteCache.set(body.id, sites);
    return sites;
  }

  if (body.kind === 'ASTEROID_BELT' || body.kind === 'ICE_BELT') {
    const count = 7;
    const spec = body.beltSpectralType ?? (body.kind === 'ICE_BELT' ? 'C' : 'MIXED');
    for (let i = 0; i < count; i++) {
      const tpl = BELT_BIOMES[i % BELT_BIOMES.length];
      const latDeg = Math.round(rnd() * 80 - 40);
      const lonDeg = Math.round(((i * (360 / count) + rnd() * 28) % 360) - 180);
      const isIceBelt = body.kind === 'ICE_BELT' || spec === 'C';
      const isMetalBelt = spec === 'M';

      const wIce = clamp(
        (tpl.focus === 'ICE' ? 0.84 : isIceBelt ? 0.65 : isMetalBelt ? 0.1 : 0.24) + (rnd() * 0.18 - 0.09),
        0.05,
        0.96
      );
      const wOre = clamp(
        (tpl.focus === 'ORE' ? 0.85 : spec === 'S' ? 0.76 : isIceBelt ? 0.32 : 0.56) + (rnd() * 0.18 - 0.09),
        0.08,
        0.96
      );
      const wRare = clamp(
        (tpl.focus === 'RARE' ? 0.8 : isMetalBelt ? 0.84 : 0.28) + (rnd() * 0.2 - 0.1),
        0.04,
        0.96
      );
      const wIso = clamp(
        (tpl.focus === 'ISO' ? 0.68 : isMetalBelt ? 0.62 : 0.14) + (rnd() * 0.16 - 0.08),
        0.02,
        0.9
      );

      const midRich = 0.85 + rnd() * 0.65;
      const minRichnessMult = Number(clamp(midRich * 0.58, 0.45, 1.15).toFixed(2));
      const maxRichnessMult = Number(clamp(midRich * 1.52, 1.15, 2.25).toFixed(2));

      sites.push({
        id: `${body.id}-ast-${i}`,
        bodyId: body.id,
        name: `${tpl.name} #${i + 1}`,
        biome: `Орбитальный кластер (${spec}-тип)`,
        latDeg,
        lonDeg,
        radiusDeg: 34,
        focus: tpl.focus,
        richnessLabel: maxRichnessMult >= 1.85 ? 'Высокий потенциал' : midRich >= 1.1 ? 'Перспективный' : 'Умеренный',
        richnessMult: Number(midRich.toFixed(2)),
        minRichnessMult,
        maxRichnessMult,
        hazardPct: Math.round(6 + rnd() * 14),
        iceWeight: Number(wIce.toFixed(3)),
        oreWeight: Number(wOre.toFixed(3)),
        rareWeight: Number(wRare.toFixed(3)),
        isoWeight: Number(wIso.toFixed(3)),
        ionRichness: 0,
        scienceBonus: Math.round(12 + rnd() * 18),
      });
    }
    siteCache.set(body.id, sites);
    return sites;
  }

  // Solid planets, dwarf planets, comets & moons: 5-12 geological provinces tiling the globe
  const count =
    body.kind === 'COMET'
      ? 5
      : body.kind === 'ICE_MOON' || body.kind === 'ROCKY_MOON' || body.kind === 'DWARF_PLANET'
        ? Math.round(6 + rnd() * 2) // 6..8
        : Math.round(8 + clamp(body.radiusEarth * 2.1, 0, 4)); // 8..12

  const hasIce = body.resources.iceReserve > 0 || body.kind === 'ICE_MOON' || body.waterPresence !== 'Нет';
  const bodyIceBias = body.kind === 'ICE_MOON' ? 0.35 : hasIce ? 0.12 : -0.25;
  const bodyRareBias = body.resources.rareReserve > 150 ? 0.14 : 0;
  const bodyIsoBias = body.resources.isoReserve > 35 ? 0.12 : 0;

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const usedNames = new Set<string>();

  for (let i = 0; i < count; i++) {
    const tpl = SOLID_BIOME_TEMPLATES[(i + Math.floor(rnd() * 3)) % SOLID_BIOME_TEMPLATES.length];

    // Even Fibonacci distribution with slight deterministic jitter
    const y = 1 - ((i + 0.5) / count) * 2;
    const baseLat = Math.asin(clamp(y, -0.94, 0.94)) * RAD2DEG;
    const baseLon = (((i * goldenAngle * RAD2DEG) % 360) + 540) % 360 - 180;
    const latDeg = clamp(Math.round(baseLat + (rnd() * 16 - 8)), -82, 82);
    const lonDeg = Math.round(((baseLon + (rnd() * 24 - 12) + 540) % 360) - 180);

    let fullName = '';
    for (let attempt = 0; attempt < 20; attempt++) {
      const pfx = PROVINCE_PREFIXES[Math.floor(rnd() * PROVINCE_PREFIXES.length)];
      const nm = PROVINCE_NAMES[Math.floor(rnd() * PROVINCE_NAMES.length)];
      const cand = `${pfx} ${nm}`;
      if (!usedNames.has(cand)) {
        usedNames.add(cand);
        fullName = cand;
        break;
      }
    }
    if (!fullName) fullName = `Провинция ${PROVINCE_NAMES[i % PROVINCE_NAMES.length]}-${i + 1}`;

    const latIceBonus = Math.abs(latDeg) > 52 ? 0.22 : 0;
    const iceWeight = hasIce
      ? clamp(
          (tpl.focus === 'ICE' ? 0.76 : 0.32) + bodyIceBias + latIceBonus + (rnd() * 0.22 - 0.11),
          0.06,
          0.96
        )
      : clamp((tpl.focus === 'ICE' ? 0.22 : 0.06) + rnd() * 0.1, 0.02, 0.35);

    const oreWeight = clamp(
      (tpl.focus === 'ORE' ? 0.82 : 0.44) + (body.kind === 'ICE_MOON' ? -0.18 : 0.08) + (rnd() * 0.22 - 0.11),
      0.12,
      0.96
    );
    const rareWeight = clamp(
      (tpl.focus === 'RARE' ? 0.76 : 0.26) + bodyRareBias + (rnd() * 0.24 - 0.12),
      0.04,
      0.94
    );
    const isoWeight = clamp(
      (tpl.focus === 'ISO' ? 0.64 : 0.14) + bodyIsoBias + (rnd() * 0.2 - 0.1),
      0.02,
      0.86
    );

    const midRich = 0.8 + rnd() * 0.72;
    const minRichnessMult = Number(clamp(midRich * 0.56, 0.45, 1.1).toFixed(2));
    const maxRichnessMult = Number(clamp(midRich * 1.56, 1.25, 2.3).toFixed(2));

    const baseHaz = body.tempK > 420 ? 22 : body.tempK < 90 ? 14 : 8;
    const hazardPct = Math.round(clamp(baseHaz + (tpl.focus === 'ISO' ? 10 : 0) + rnd() * 14, 4, 42));

    sites.push({
      id: `${body.id}-site-${i}`,
      bodyId: body.id,
      name: fullName,
      biome: tpl.biome,
      latDeg,
      lonDeg,
      radiusDeg: Math.round(clamp(165 / Math.sqrt(count), 32, 56)),
      focus: tpl.focus,
      richnessLabel:
        maxRichnessMult >= 1.9 ? 'Аномальный потенциал' : midRich >= 1.15 ? 'Высокий потенциал' : 'Средний потенциал',
      richnessMult: Number(midRich.toFixed(2)),
      minRichnessMult,
      maxRichnessMult,
      hazardPct,
      iceWeight: Number(iceWeight.toFixed(3)),
      oreWeight: Number(oreWeight.toFixed(3)),
      rareWeight: Number(rareWeight.toFixed(3)),
      isoWeight: Number(isoWeight.toFixed(3)),
      ionRichness: 0,
      scienceBonus: Math.round((body.inHabitableZone ? 24 : 12) + rnd() * 18),
    });
  }

  siteCache.set(body.id, sites);
  return sites;
}

// --- Fibonacci Sphere Grid (160 uniform points) for exact spherical coverage math ---
export interface SphereSamplePoint {
  latDeg: number;
  lonDeg: number;
  ux: number;
  uy: number;
  uz: number;
}

const SPHERE_GRID: SphereSamplePoint[] = (() => {
  const N = 160;
  const pts: SphereSamplePoint[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const uy = 1 - ((i + 0.5) / N) * 2;
    const r = Math.sqrt(Math.max(0, 1 - uy * uy));
    const phi = i * goldenAngle;
    const ux = Math.cos(phi) * r;
    const uz = Math.sin(phi) * r;
    const latDeg = Math.asin(uy) * RAD2DEG;
    const lonDeg = Math.atan2(ux, uz) * RAD2DEG;
    pts.push({ latDeg, lonDeg, ux, uy, uz });
  }
  return pts;
})();

export function latLonToUnit(latDeg: number, lonDeg: number): { ux: number; uy: number; uz: number } {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const cosLat = Math.cos(lat);
  return {
    ux: cosLat * Math.sin(lon),
    uy: Math.sin(lat),
    uz: cosLat * Math.cos(lon),
  };
}

export interface DssCoverageSummary {
  coveragePct: number;
  provinceCoverage: Record<string, number>;
}

/**
 * Evaluates total body surface coverage % and per-province coverage % from DSS probe impacts
 * combined with any free passive radar sweep progress.
 */
export function computeBodyDssCoverage(
  body: CelestialBody,
  sites: SurfaceSite[],
  dss: BodyDssState | undefined
): DssCoverageSummary {
  const impacts = dss?.impacts ?? [];
  const passivePct = clamp(dss?.passiveRadarPct ?? 0, 0, 100);

  if (sites.length === 0) {
    return { coveragePct: 0, provinceCoverage: {} };
  }

  const isBelt = body.kind === 'ASTEROID_BELT' || body.kind === 'ICE_BELT';

  const siteUnits = sites.map((s) => ({
    id: s.id,
    ...latLonToUnit(s.latDeg, s.lonDeg),
  }));

  const impactCaps = impacts.map((imp) => ({
    ...latLonToUnit(imp.latDeg, imp.lonDeg),
    cosR: Math.cos(clamp(imp.radiusDeg, 8, 85) * DEG2RAD),
  }));

  const provTotal: Record<string, number> = {};
  const provCovered: Record<string, number> = {};
  for (const s of sites) {
    provTotal[s.id] = 0;
    provCovered[s.id] = 0;
  }

  let totalCovered = 0;
  for (let i = 0; i < SPHERE_GRID.length; i++) {
    const pt = SPHERE_GRID[i];
    // Assign point to nearest province center (Voronoi cell)
    let bestId = siteUnits[0].id;
    let bestDot = -2;
    for (let k = 0; k < siteUnits.length; k++) {
      const su = siteUnits[k];
      const dot = pt.ux * su.ux + pt.uy * su.uy + pt.uz * su.uz;
      if (dot > bestDot) {
        bestDot = dot;
        bestId = su.id;
      }
    }
    provTotal[bestId] += 1;

    // Covered by any probe impact OR passive radar longitudinal band
    let covered = false;
    for (let j = 0; j < impactCaps.length; j++) {
      const ic = impactCaps[j];
      const dot = pt.ux * ic.ux + pt.uy * ic.uy + pt.uz * ic.uz;
      if (dot >= ic.cosR) {
        covered = true;
        break;
      }
    }
    if (!covered && passivePct > 0) {
      // Passive radar sweeps progressively across longitudes
      const normLon = (pt.lonDeg + 180) / 360; // 0..1
      if (normLon * 100 <= passivePct) {
        covered = true;
      }
    }

    if (covered) {
      totalCovered += 1;
      provCovered[bestId] += 1;
    }
  }

  // For asteroid belts, make each probe cover a generous angular arc around the belt ring
  let coveragePct = Math.round((totalCovered / SPHERE_GRID.length) * 100);
  if (isBelt && impacts.length > 0) {
    coveragePct = Math.min(100, Math.max(coveragePct, Math.round((totalCovered / SPHERE_GRID.length) * 105)));
  }

  const provinceCoverage: Record<string, number> = {};
  for (const s of sites) {
    const tot = provTotal[s.id] || 1;
    provinceCoverage[s.id] = Math.round((provCovered[s.id] / tot) * 100);
  }

  return {
    coveragePct: clamp(coveragePct, 0, 100),
    provinceCoverage,
  };
}

export interface OrbitalDssProfile {
  incDeg: number;
  periapsisAltKm: number;
  isLowOrbit: boolean;
  isPolarOrbit: boolean;
  probeRadiusDeg: number;
  efficiencyTarget: number;
  passiveRadarGainPct: number;
  baseUncertainty: number; // half-width fraction (e.g. 0.06 .. 0.22)
  confidenceLabel: 'Грубая' | 'Средняя' | 'Повышенная';
}

/**
 * Links Step 2 3D orbital mechanics (orbit height, inclination, crew) to Step 3 DSS probe
 * footprint radius, efficiency norm, passive radar speed, and probability confidence interval.
 */
export function getOrbitalDssProfile(
  body: CelestialBody,
  orbitRegime: OrbitRegime,
  orbital: OrbitalShipState | null,
  gravMap: Map<string, BodyGravityInfo>,
  crew: CrewGroup[],
  dssState?: BodyDssState
): OrbitalDssProfile {
  let incDeg = 0;
  let periapsisAltKm = 1200;
  let orbitalLow = false;

  if (orbital && orbital.parentId === body.id && orbitRegime !== 'SURFACE') {
    const info = gravMap.get(body.id);
    if (info) {
      const el = stateToKeplerElements(orbital.r, orbital.v, info.mu, info.radiusM);
      incDeg = (el.iRad * 180) / Math.PI;
      periapsisAltKm = Math.max(20, el.altPeKm);
      const altRatio = el.a > 0 ? el.a / Math.max(1000, info.radiusM) : 99;
      orbitalLow = el.e < 0.45 && altRatio <= 2.35;
    }
  }

  const isLowOrbit = orbitRegime === 'LOW_ORBIT' || orbitRegime === 'SURFACE' || orbitalLow;
  const isPolarOrbit = orbitRegime !== 'SURFACE' && incDeg >= 55 && incDeg <= 125;

  const astroAwake = crew.some((c) => c.id === 'ASTRO' && !c.inStasis);
  const engAwake = crew.some((c) => c.id === 'ENG' && !c.inStasis);

  const sizeFactor = clamp(Math.pow(Math.max(0.18, body.radiusEarth), 0.14), 0.78, 1.24);
  let probeRadiusDeg = 32 / sizeFactor;
  if (isLowOrbit) probeRadiusDeg *= 1.24;
  if (isPolarOrbit) probeRadiusDeg *= 1.18;
  if (astroAwake) probeRadiusDeg *= 1.08;
  probeRadiusDeg = Number(clamp(probeRadiusDeg, 24, 58).toFixed(1));

  const efficiencyTarget =
    body.kind === 'ICE_MOON' || body.kind === 'ROCKY_MOON' || body.kind === 'ASTEROID_BELT' || body.kind === 'ICE_BELT'
      ? 4
      : body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT'
        ? 6
        : clamp(Math.round(4.5 + body.radiusEarth * 1.4), 5, 8);

  let passiveRadarGainPct = 15;
  if (isLowOrbit) passiveRadarGainPct *= 1.42;
  if (isPolarOrbit) passiveRadarGainPct *= 1.45;
  if (astroAwake) passiveRadarGainPct *= 1.25;
  passiveRadarGainPct = Math.round(passiveRadarGainPct);

  let uncertainty = 0.22;
  if (isLowOrbit) uncertainty -= 0.05;
  if (isPolarOrbit) uncertainty -= 0.04;
  if (engAwake) uncertainty -= 0.04;
  if (astroAwake) uncertainty -= 0.03;
  if (dssState?.efficiencyBonusAwarded) uncertainty -= 0.03;
  uncertainty = Number(clamp(uncertainty, 0.06, 0.24).toFixed(2));

  const confidenceLabel: OrbitalDssProfile['confidenceLabel'] =
    uncertainty >= 0.16 ? 'Грубая' : uncertainty >= 0.11 ? 'Средняя' : 'Повышенная';

  return {
    incDeg,
    periapsisAltKm,
    isLowOrbit,
    isPolarOrbit,
    probeRadiusDeg,
    efficiencyTarget,
    passiveRadarGainPct,
    baseUncertainty: uncertainty,
    confidenceLabel,
  };
}

export interface ProvinceResourceEstimates {
  ice: ProbRange;
  ore: ProbRange;
  rare: ProbRange;
  iso: ProbRange;
  ion: ProbRange;
  turbulence: ProbRange;
  richnessMin: number;
  richnessMax: number;
  confidenceLabel: 'Грубая' | 'Средняя' | 'Повышенная';
}

function classifyProb(midPct: number): ProbRange['label'] {
  if (midPct <= 3) return 'Нет';
  if (midPct < 18) return 'Следы';
  if (midPct < 38) return 'Низкая';
  if (midPct < 65) return 'Средняя';
  if (midPct < 86) return 'Высокая';
  return 'Аномалия';
}

function buildProbRange(trueWeight: number, halfWidth: number, seedHash: number): ProbRange {
  const truePct = clamp(Math.round(trueWeight * 100), 0, 98);
  if (truePct <= 2) {
    return { minPct: 0, maxPct: Math.min(8, Math.round(halfWidth * 25)), label: 'Нет' };
  }
  const halfPts = Math.round(halfWidth * 100);
  // Deterministic offset so the true value stays somewhere inside [min, max] without revealing exact center
  const jitter = ((seedHash % 11) - 5) / 10; // -0.5 .. +0.5
  const offset = Math.round(jitter * halfPts * 0.65);
  const minPct = clamp(truePct - halfPts + offset, 1, 95);
  const maxPct = clamp(Math.max(minPct + 6, truePct + halfPts + offset), minPct + 6, 99);
  const mid = (minPct + maxPct) / 2;
  return { minPct, maxPct, label: classifyProb(mid) };
}

/**
 * Computes coarse probabilistic assessment ranges for a scanned geological province or giant band.
 */
export function getProvinceEstimates(
  site: SurfaceSite,
  profile: OrbitalDssProfile,
  provinceScanPct: number
): ProvinceResourceEstimates {
  const scanRefine = provinceScanPct >= 80 ? 0.02 : 0;
  const effHalf = clamp(profile.baseUncertainty - scanRefine, 0.05, 0.24);
  const h = hashString(site.id);

  const confidenceLabel: ProvinceResourceEstimates['confidenceLabel'] =
    effHalf >= 0.16 ? 'Грубая' : effHalf >= 0.11 ? 'Средняя' : 'Повышенная';

  return {
    ice: buildProbRange(site.iceWeight, effHalf, h ^ 0x11),
    ore: buildProbRange(site.oreWeight, effHalf, h ^ 0x22),
    rare: buildProbRange(site.rareWeight, effHalf, h ^ 0x33),
    iso: buildProbRange(site.isoWeight, effHalf, h ^ 0x44),
    ion: buildProbRange(clamp(site.ionRichness / 125, 0.15, 0.96), effHalf, h ^ 0x55),
    turbulence: buildProbRange(clamp(site.hazardPct / 45, 0.1, 0.92), effHalf * 0.85, h ^ 0x66),
    richnessMin: Number(clamp(site.minRichnessMult * (1 - effHalf * 0.25), 0.45, 1.3).toFixed(2)),
    richnessMax: Number(clamp(site.maxRichnessMult * (1 + effHalf * 0.25), 1.15, 2.35).toFixed(2)),
    confidenceLabel,
  };
}

export interface GiantJetStream {
  id: string;
  latDeg: number;
  lonDeg: number;
  radiusDeg: number;
  ionMult: number; // 1.35 .. 1.95
  turbBoost: number; // +8 .. +18%
}

/**
 * Generates slowly migrating atmospheric jet streams on gas/ice giants as a function of systemDay.
 * Giant atmospheres are infinite, and these rich currents migrate across bands over weeks.
 */
export function getGiantJetStreams(body: CelestialBody, systemDay: number): GiantJetStream[] {
  if (body.kind !== 'GAS_GIANT' && body.kind !== 'ICE_GIANT') return [];
  const rnd = mulberry32(hashString(body.id) ^ 0x77b21);
  const streams: GiantJetStream[] = [];
  for (let i = 0; i < 3; i++) {
    const baseLat = (rnd() * 116 - 58);
    const baseLon = rnd() * 360 - 180;
    const driftDegPerDay = (i % 2 === 0 ? 1 : -1) * (4.5 + rnd() * 6.5);
    const latOsc = Math.sin(systemDay * 0.08 + i * 2.1) * 9;
    const latDeg = clamp(baseLat + latOsc, -76, 76);
    const lonDeg = ((((baseLon + driftDegPerDay * systemDay) % 360) + 540) % 360) - 180;
    streams.push({
      id: `${body.id}-jet-${i}`,
      latDeg,
      lonDeg,
      radiusDeg: 28 + rnd() * 10,
      ionMult: Number((1.42 + rnd() * 0.48).toFixed(2)),
      turbBoost: Math.round(8 + rnd() * 11),
    });
  }
  return streams;
}

export function getGiantBandLiveConditions(
  site: SurfaceSite,
  body: CelestialBody,
  systemDay: number
): { ionMult: number; liveHazardPct: number; activeJet: boolean } {
  const streams = getGiantJetStreams(body, systemDay);
  const su = latLonToUnit(site.latDeg, site.lonDeg);
  let maxMult = 1.0;
  let extraTurb = 0;

  for (const js of streams) {
    const ju = latLonToUnit(js.latDeg, js.lonDeg);
    const angDeg = Math.acos(clamp(su.ux * ju.ux + su.uy * ju.uy + su.uz * ju.uz, -1, 1)) * RAD2DEG;
    if (angDeg <= js.radiusDeg * 1.15) {
      const falloff = 1 - angDeg / (js.radiusDeg * 1.15);
      const boost = 1 + (js.ionMult - 1) * falloff;
      if (boost > maxMult) maxMult = boost;
      extraTurb = Math.max(extraTurb, Math.round(js.turbBoost * falloff));
    }
  }

  return {
    ionMult: Number(maxMult.toFixed(2)),
    liveHazardPct: Math.min(60, site.hazardPct + extraTurb),
    activeJet: maxMult >= 1.16,
  };
}

/**
 * Computes scouting & deployment duration (strictly 6-18 game hours) and minimal LH2/LOX flight cost.
 */
export function getDroneDeploySpecs(
  body: CelestialBody,
  orbitRegime: OrbitRegime,
  droneSynthetics: number
): { durationDays: number; lh2Cost: number } {
  const isGiant = body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT';
  const baseHours = isGiant ? 8.5 : 10.5;
  const gravHours = Math.min(5.5, body.gravityG * 3.8);
  const orbitFactor = orbitRegime === 'SURFACE' ? 0.65 : orbitRegime === 'LOW_ORBIT' ? 0.85 : 1.12;
  const synDiv = 1 + Math.min(20, droneSynthetics) * 0.03;

  const hours = clamp(((baseHours + gravHours) * orbitFactor) / synDiv, 6.0, 18.0);
  const durationDays = Number((hours / 24).toFixed(3));

  const orbFuel = orbitRegime === 'SURFACE' ? 0.35 : orbitRegime === 'LOW_ORBIT' ? 0.72 : 1.0;
  const lh2Cost = Number(Math.max(0.8, (1.1 + body.gravityG * 2.1) * orbFuel).toFixed(1));

  return { durationDays, lh2Cost };
}

/**
 * Rolls actual vein concentration & mineral composition when scouting a new drill pad in a province.
 */
export function rollPadVein(site: SurfaceSite, body: CelestialBody, padIndex: number): ActivePadState {
  const offsetLat = (Math.random() - 0.5) * 16;
  const offsetLon = (Math.random() - 0.5) * 20;
  const latDeg = clamp(Math.round((site.latDeg + offsetLat) * 10) / 10, -86, 86);
  const lonDeg = Math.round((((site.lonDeg + offsetLon + 540) % 360) - 180) * 10) / 10;

  // Triangular-ish roll with occasional extreme anomaly (0.50x .. 2.25x)
  const u = (Math.random() + Math.random()) / 2;
  let veinRichnessMult = site.minRichnessMult + u * (site.maxRichnessMult - site.minRichnessMult);
  if (Math.random() < 0.1) {
    veinRichnessMult = Math.min(2.3, veinRichnessMult * 1.25);
  } else if (Math.random() < 0.08) {
    veinRichnessMult = Math.max(0.48, veinRichnessMult * 0.75);
  }
  veinRichnessMult = Number(clamp(veinRichnessMult, 0.48, 2.3).toFixed(2));

  const veinLabel =
    veinRichnessMult >= 1.8
      ? 'Аномальная жила'
      : veinRichnessMult >= 1.25
        ? 'Богатая жила'
        : veinRichnessMult >= 0.85
          ? 'Стандартная жила'
          : 'Бедный участок';

  const isGiant = body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT';
  if (isGiant) {
    return {
      padIndex,
      latDeg,
      lonDeg,
      veinRichnessMult,
      veinLabel,
      iceShare: 0,
      oreShare: 0,
      rareShare: 0,
      isoShare: 0,
      wellWearDays: 0,
    };
  }

  const wIce = Math.max(0.01, site.iceWeight * (0.65 + Math.random() * 0.75));
  const wOre = Math.max(0.02, site.oreWeight * (0.65 + Math.random() * 0.75));
  const wRare = Math.max(0.01, site.rareWeight * (0.55 + Math.random() * 0.95));
  const wIso = Math.max(0.005, site.isoWeight * (0.5 + Math.random() * 1.1));
  const sum = wIce + wOre + wRare + wIso;

  return {
    padIndex,
    latDeg,
    lonDeg,
    veinRichnessMult,
    veinLabel,
    iceShare: Number((wIce / sum).toFixed(3)),
    oreShare: Number((wOre / sum).toFixed(3)),
    rareShare: Number((wRare / sum).toFixed(3)),
    isoShare: Number((wIso / sum).toFixed(3)),
    wellWearDays: 0,
  };
}

/**
 * Soft "well-deepening" efficiency curve: starts at 100% (1.0) and smoothly decays
 * over weeks/months toward a permanent floor of 40% (0.40) — never hits zero.
 */
export function getWellEfficiency(wellWearDays: number): number {
  return Number((0.4 + 0.6 * Math.exp(-Math.max(0, wellWearDays) / 42)).toFixed(3));
}

/**
 * Evaluates smooth continuous heatmap intensity [0..1] at a spherical coordinate (latDeg, lonDeg)
 * for a given ResourceFilterKey. Used by PlanetaryGlobe to render contour isolines and heatmaps.
 */
export function sampleGlobeResourceField(
  ux: number,
  uy: number,
  uz: number,
  nearestSite: SurfaceSite,
  body: CelestialBody,
  filter: ResourceFilterKey,
  jetStreams: GiantJetStream[]
): number {
  if (filter === 'COVERAGE') return 0.5;

  const isGiant = body.kind === 'GAS_GIANT' || body.kind === 'ICE_GIANT';
  if (isGiant) {
    const latDeg = Math.asin(clamp(uy, -1, 1)) * RAD2DEG;
    const lonDeg = Math.atan2(ux, uz) * RAD2DEG;
    const bandWave = 0.5 + 0.5 * Math.sin(latDeg * 0.16 + Math.cos(lonDeg * 0.05) * 0.8);

    if (filter === 'TURB') {
      let base = clamp(nearestSite.hazardPct / 45, 0.1, 0.85) * 0.7 + bandWave * 0.2;
      for (const js of jetStreams) {
        const ju = latLonToUnit(js.latDeg, js.lonDeg);
        const ang = Math.acos(clamp(ux * ju.ux + uy * ju.uy + uz * ju.uz, -1, 1)) * RAD2DEG;
        if (ang < js.radiusDeg * 1.25) {
          base += (1 - ang / (js.radiusDeg * 1.25)) * 0.45;
        }
      }
      return clamp(base, 0.05, 0.99);
    }

    // ION density
    let base = clamp(nearestSite.ionRichness / 120, 0.15, 0.85) * 0.68 + bandWave * 0.18;
    for (const js of jetStreams) {
      const ju = latLonToUnit(js.latDeg, js.lonDeg);
      const ang = Math.acos(clamp(ux * ju.ux + uy * ju.uy + uz * ju.uz, -1, 1)) * RAD2DEG;
      if (ang < js.radiusDeg * 1.2) {
        base += (1 - ang / (js.radiusDeg * 1.2)) * 0.48;
      }
    }
    return clamp(base, 0.05, 0.99);
  }

  let baseW = nearestSite.iceWeight;
  if (filter === 'ORE') baseW = nearestSite.oreWeight;
  else if (filter === 'RARE') baseW = nearestSite.rareWeight;
  else if (filter === 'ISO') baseW = nearestSite.isoWeight;

  // Deterministic multi-octave trigonometric spherical noise for realistic geological isolines
  const seedPhase = (hashString(body.id) % 997) * 0.017;
  const n1 = Math.sin(ux * 5.2 + uy * 4.1 + seedPhase) * Math.cos(uz * 5.7 - ux * 2.8);
  const n2 = Math.sin((ux + uz) * 10.4 - uy * 7.3 + seedPhase * 2.1) * 0.5;
  const noise = clamp(0.5 + n1 * 0.34 + n2 * 0.18, 0.08, 0.96);

  return clamp(baseW * 0.68 + noise * 0.32, 0.02, 0.99);
}
