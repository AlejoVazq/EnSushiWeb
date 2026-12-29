import { BUILD_CATEGORY_ID, getProductById, isCategoryOpen } from '@/data/menu';
import {
  PREP_BUNS_SHARE,
  PREP_LEVELS,
  type PrepCloseLine,
  type PrepCloseNight,
  type PrepCombo,
  type PrepGroup,
  type PrepItem,
  type PrepLevel,
  type PrepNightResult,
  type StaffPrep,
} from '@/types/pedidos';

import { backtest, score, type Outcome } from './evaluate';
import { PREP_ALGO, V1_PARAMS, expectedOrders, forecast, makeAhead, rushOf, shareBy, summarize } from './forecast';
import type { LoadedOrder } from './load';
import { buildNights, isSpecialDay, weekdayOf, type DayMarks, type Night } from './nights';
import { burgerVarieties, knownRolls, unitsOfOrder, type PrepOrder } from './units';

/**
 * "Adelantar", put together: tonight's suggestion, the night's closing, and how the suggestions have been doing.
 * Everything is worked out from the orders and what the owner saved; `src/server/prep.ts` reads and writes those.
 */

/** What the app suggested for a night, saved so it can be checked against what happened */
export interface SavedForecast {
  algo: string;
  levels: Record<PrepGroup, PrepLevel>;
  adjustment: number;
  /** Item id → whole units per level */
  make: Record<string, Record<PrepLevel, number>>;
  buns: number;
}

/** A row of `prep_nights` */
export interface SavedNight {
  day: string;
  forecast: SavedForecast | null;
  adjustment: number;
  excluded: boolean;
  note: string;
  made: Record<string, number> | null;
  leftover: Record<string, number> | null;
  closedBy: string | null;
  closedAt: string | null;
}

export interface BuildPrepInput {
  day: string;
  today: string;
  /** Minutes since midnight now (shop's time zone) */
  nowMinutes: number;
  /** The shop opened tonight already (orders are coming in) */
  openNow: boolean;
  orders: readonly LoadedOrder[];
  marks: ReadonlyMap<string, DayMarks>;
  saved: ReadonlyMap<string, SavedNight>;
  combos: readonly PrepCombo[];
  combosSaved: boolean;
  piecesPerRoll: number;
  levels: Record<PrepGroup, PrepLevel>;
  /** Marked sold out for `day` */
  soldOut: ReadonlySet<string>;
}

export type BuiltPrep = Omit<StaffPrep, 'days' | 'frozenAt' | 'combos' | 'combosSaved' | 'piecesPerRoll'> & { snapshot: SavedForecast | null };

/** Nights listed for closing */
const CLOSE_NIGHTS = 8;
/** Closed nights listed and added up */
const RESULT_NIGHTS = 12;
/** Last nights checked when giving advice */
const ADVICE_NIGHTS = 4;
const CHECK_NIGHTS = 8;
const CHECK_SIMS = 1500;

export const BUNS_ID = 'panes';

const DAY_MS = 86_400_000;
const previousDay = (day: string): string => new Date(Date.parse(`${day}T12:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

const round1 = (value: number): number => Math.round(value * 10) / 10;

const WEEKDAYS_PLURAL = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'] as const;

const perLevel = <T>(value: (share: number) => T): Record<PrepLevel, T> =>
  Object.fromEntries(PREP_LEVELS.map((level) => [level.id, value(level.share)])) as Record<PrepLevel, T>;

export const groupOf = (id: string): PrepGroup | 'panes' => (id === BUNS_ID ? 'panes' : id.startsWith('roll:') ? 'rolls' : 'burgers');

/** What some orders took, by thing: burgers by variety and pieces by roll (a "mix" spread by those orders' own mix) */
const takenBy = (orders: readonly PrepOrder[], combos: ReadonlyMap<string, PrepCombo>, rolls: ReadonlyMap<string, string>) => {
  const burgers = new Map<string, number>();
  const pieces = new Map<string, number>();
  let mix = 0;
  for (const order of orders) {
    const units = unitsOfOrder(order, combos, rolls);
    for (const [id, quantity] of units.burgers) burgers.set(id, (burgers.get(id) ?? 0) + quantity);
    for (const unit of units.sushi) {
      mix += unit.mixPieces;
      for (const [id, count] of Object.entries(unit.pieces)) pieces.set(id, (pieces.get(id) ?? 0) + count);
    }
  }
  const known = [...pieces.values()].reduce((total, count) => total + count, 0);
  if (mix > 0 && known > 0) for (const [id, count] of pieces) pieces.set(id, count + (mix * count) / known);
  const totalBurgers = [...burgers.values()].reduce((total, count) => total + count, 0);
  return { burgers, pieces, totalBurgers };
};

/** Scores of the nights written down at closing */
const closedResults = (
  saved: ReadonlyMap<string, SavedNight>,
  soldByDay: (day: string) => ReturnType<typeof takenBy>,
  piecesPerRoll: number,
): PrepNightResult[] =>
  [...saved.values()]
    .filter((night) => night.made && night.closedAt)
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, RESULT_NIGHTS)
    .map((night) => {
      const sold = soldByDay(night.day);
      const outcomes = (group: PrepGroup): Outcome[] =>
        Object.entries(night.made ?? {})
          .filter(([id]) => groupOf(id) === group)
          .map(([id, made]) => {
            const unit = group === 'rolls' ? piecesPerRoll : 1;
            const left = night.leftover?.[id];
            return {
              made: made * unit,
              sold: group === 'rolls' ? (sold.pieces.get(id) ?? 0) : (sold.burgers.get(id) ?? 0),
              unit,
              ...(left !== undefined && { leftover: left * unit }),
            };
          });
      return { day: night.day, levels: night.forecast?.levels ?? null, burgers: score(outcomes('burgers'), 1), rolls: score(outcomes('rolls'), 1) };
    });

const LEVEL_ORDER: readonly PrepLevel[] = ['prudente', 'medio', 'jugado'];
const GROUP_NAMES: Record<PrepGroup, string> = { burgers: 'las burgers', rolls: 'los rolls' };

/** Plain advice from the last nights written down */
const adviceFrom = (input: BuildPrepInput, saved: ReadonlyMap<string, SavedNight>, soldByDay: (day: string) => ReturnType<typeof takenBy>, basis: StaffPrep['basis']): string[] => {
  const advice: string[] = [];
  if (!input.combosSaved) {
    advice.push('Cargá qué rolls trae cada combo (pestaña "Combos"): mientras tanto cada combo se reparte en partes iguales entre los rolls de su descripción, y los rolls pueden salir errados.');
  }
  if (basis?.kind === 'pooled') {
    advice.push(`Todavía hay pocos ${WEEKDAYS_PLURAL[basis.weekday] ?? 'días así'} para calcular solo con ellos: se usan todas las noches, ajustadas a ese día. Los números se van a mover más que de costumbre.`);
  }
  const recent = closedResults(saved, soldByDay, input.piecesPerRoll).slice(0, ADVICE_NIGHTS);
  if (recent.length === 0) {
    advice.push('Anotá el cierre de cada noche (pestaña "Cierre"): con lo que adelantaste y lo que sobró, la app mide cuánto le erra y te dice si conviene cambiar de nivel.');
    return advice;
  }
  if (recent.length < 3) return advice;
  for (const group of ['burgers', 'rolls'] as const) {
    const made = recent.filter((night) => night[group].covered > 0 || night[group].waste > 0);
    if (made.length < 3) continue;
    const waste = Math.round(made.reduce((total, night) => total + night[group].waste, 0) / made.length);
    const covered = Math.round(made.reduce((total, night) => total + night[group].covered, 0) / made.length);
    const level = input.levels[group];
    const position = LEVEL_ORDER.indexOf(level);
    if (waste > 20) {
      advice.push(
        position > 0
          ? `En las últimas ${made.length} noches sobró el ${waste}% de ${GROUP_NAMES[group]} adelantadas: probá un nivel más abajo (${PREP_LEVELS[position - 1]?.label}).`
          : `Aun en Prudente sobró el ${waste}% de ${GROUP_NAMES[group]} adelantadas en las últimas ${made.length} noches: en las noches que esperes flojas, poné "Esta noche espero" en −10 % o −20 %.`,
      );
    } else if (waste <= 5 && covered < 50 && position < LEVEL_ORDER.length - 1) {
      advice.push(`Casi no sobró nada de ${GROUP_NAMES[group]} (${waste}%) y solo el ${covered}% ya estaba hecho al pedirlo: podés probar ${PREP_LEVELS[position + 1]?.label}.`);
    }
  }
  return advice;
};

export const buildPrep = (input: BuildPrepInput): BuiltPrep => {
  const { day, today, saved, piecesPerRoll, levels, soldOut } = input;
  const combos = new Map(input.combos.map((combo) => [combo.id, combo]));
  const rollNames = knownRolls(input.combos);
  const rollIds = [...rollNames.keys()];
  const excluded = new Set([...saved.values()].filter((night) => night.excluded).map((night) => night.day));
  const confirmed = input.orders.filter((order) => order.status === 'confirmado');
  const nights = buildNights({ orders: confirmed, combos, rolls: rollNames, marks: input.marks, excluded });
  const before = nights.filter((night) => night.day < day);
  const savedNight = saved.get(day);
  const adjustment = savedNight?.adjustment ?? 0;

  const onSale = (source: string): boolean => {
    if (source === 'custom') return true;
    if (source === 'box') return isCategoryOpen(BUILD_CATEGORY_ID);
    return getProductById(source)?.available === true && !soldOut.has(source);
  };
  const varieties = burgerVarieties(weekdayOf(day));
  const result = forecast({
    day,
    nights: before,
    varieties: new Map(varieties.map((variety) => [variety.id, variety.productId])),
    rolls: rollIds,
    onSale,
    adjustment,
  });

  // Already ordered that night (not rejected, confirmed or not)
  const ordered = takenBy(
    input.orders.filter((order) => order.day === day),
    combos,
    rollNames,
  );

  const empty = new Float64Array(0);
  const burgers: PrepItem[] = varieties.map((variety) => {
    const samples = result?.burgers.get(variety.id) ?? empty;
    const out = !onSale(variety.productId);
    const { mean, low, high } = summarize(samples);
    return {
      id: variety.id,
      name: variety.name,
      group: 'burgers',
      make: out ? perLevel(() => 0) : perLevel((share) => makeAhead(samples, 1, share)),
      mean: round1(mean),
      low,
      high,
      ordered: ordered.burgers.get(variety.id) ?? 0,
      soldOut: out,
    };
  });
  const rolls: PrepItem[] = rollIds.flatMap((id) => {
    const samples = result?.pieces.get(id) ?? empty;
    const { mean, low, high } = summarize(samples);
    const already = Math.round(ordered.pieces.get(id) ?? 0);
    if (mean < 1 && already === 0) return [];
    return [
      {
        id,
        name: rollNames.get(id) ?? id,
        group: 'rolls' as const,
        make: perLevel((share) => makeAhead(samples, piecesPerRoll, share)),
        mean: round1(mean),
        low: Math.round(low),
        high: Math.round(high),
        ordered: already,
        soldOut: false,
      },
    ];
  });
  const byMean = (a: PrepItem, b: PrepItem): number => b.mean - a.mean || a.name.localeCompare(b.name, 'es');
  burgers.sort(byMean);
  rolls.sort(byMean);

  // Buns keep: what's left from last night (if that was yesterday and it was written down) is taken off
  const totals = summarize(result?.totalBurgers ?? empty);
  const needed = result ? makeAhead(result.totalBurgers, 1, PREP_BUNS_SHARE) : 0;
  const yesterday = saved.get(previousDay(day));
  const fromYesterday = yesterday?.closedAt ? (yesterday.leftover?.[BUNS_ID] ?? null) : null;
  const buns = {
    make: Math.max(0, needed - (fromYesterday ?? 0)),
    needed,
    fromYesterday,
    mean: round1(totals.mean),
    low: totals.low,
    high: totals.high,
    ordered: ordered.totalBurgers,
  };

  const basis = result && result.basis;
  const pace = (() => {
    if (!result || day !== today || !input.openNow) return null;
    const share = shareBy(result.refs, input.nowMinutes);
    if (share < 0.25 || share > 0.97) return null;
    return { orders: input.orders.filter((order) => order.day === day).length, expected: round1(expectedOrders(result) * share) };
  })();

  // Each level over the last nights, each one worked out only with the ones before it
  const pastNights = nights.filter((night) => night.day < today);
  const checked = backtest(
    pastNights,
    (night: Night) => ({
      varieties: new Map(burgerVarieties(night.weekday).map((variety) => [variety.id, variety.productId])),
      rolls: rollIds,
      onSale: () => true,
      adjustment: 0,
    }),
    { count: CHECK_NIGHTS, piecesPerRoll, params: { ...V1_PARAMS, sims: CHECK_SIMS } },
  );

  // Nights to close: tonight once it opened, and the last ones with orders
  const soldCache = new Map<string, ReturnType<typeof takenBy>>();
  const soldByDay = (night: string) => {
    const cached = soldCache.get(night);
    if (cached) return cached;
    const sold = takenBy(
      confirmed.filter((order) => order.day === night),
      combos,
      rollNames,
    );
    soldCache.set(night, sold);
    return sold;
  };
  const biggest = (a: PrepCloseLine, b: PrepCloseLine): number => (b.suggested ?? 0) - (a.suggested ?? 0) || b.sold - a.sold;
  const orderDays = [...new Set(input.orders.map((order) => order.day))].filter((night) => night < today || (night === today && input.openNow));
  if (input.openNow && !orderDays.includes(today)) orderDays.push(today);
  const closeNights: PrepCloseNight[] = orderDays
    .sort((a, b) => b.localeCompare(a))
    .slice(0, CLOSE_NIGHTS)
    .map((night) => {
      const row = saved.get(night);
      const sold = soldByDay(night);
      const suggestion = row?.forecast;
      const level = (id: string): PrepLevel => (groupOf(id) === 'rolls' ? (suggestion?.levels.rolls ?? levels.rolls) : (suggestion?.levels.burgers ?? levels.burgers));
      const line = (id: string, name: string, soldAmount: number): PrepCloseLine => ({
        id,
        name,
        group: groupOf(id),
        suggested: id === BUNS_ID ? (suggestion?.buns ?? null) : (suggestion?.make[id]?.[level(id)] ?? null),
        sold: Math.round(soldAmount),
        made: row?.made?.[id] ?? null,
        leftover: row?.leftover?.[id] ?? null,
      });
      const names = new Map([...burgerVarieties(weekdayOf(night)).map((variety) => [variety.id, variety.name] as const)]);
      const burgerIds = new Set([...names.keys(), ...sold.burgers.keys(), ...Object.keys(suggestion?.make ?? {}).filter((id) => groupOf(id) === 'burgers')]);
      const rollLines = new Set([
        ...[...sold.pieces].filter(([, count]) => count >= 1).map(([id]) => id),
        ...Object.entries(suggestion?.make ?? {})
          .filter(([id, make]) => groupOf(id) === 'rolls' && make[level(id)] > 0)
          .map(([id]) => id),
        ...Object.keys(row?.made ?? {}).filter((id) => groupOf(id) === 'rolls'),
      ]);
      return {
        day: night,
        orders: input.orders.filter((order) => order.day === night).length,
        closed: Boolean(row?.closedAt),
        closedBy: row?.closedBy ?? null,
        excluded: row?.excluded ?? false,
        note: row?.note ?? '',
        lines: [
          line(BUNS_ID, 'Panes', sold.totalBurgers),
          ...[...burgerIds].map((id) => line(id, names.get(id) ?? id, sold.burgers.get(id) ?? 0)).sort(biggest),
          ...[...rollLines].map((id) => line(id, rollNames.get(id) ?? id, sold.pieces.get(id) ?? 0)).sort(biggest),
        ],
      };
    });

  const results = closedResults(saved, soldByDay, piecesPerRoll);
  const allOutcomes = (group: PrepGroup): Outcome[] =>
    results.length === 0
      ? []
      : [...saved.values()]
          .filter((night) => night.made && night.closedAt && results.some((result) => result.day === night.day))
          .flatMap((night) =>
            Object.entries(night.made ?? {})
              .filter(([id]) => groupOf(id) === group)
              .map(([id, made]) => {
                const unit = group === 'rolls' ? piecesPerRoll : 1;
                const left = night.leftover?.[id];
                const sold = soldByDay(night.day);
                return {
                  made: made * unit,
                  sold: group === 'rolls' ? (sold.pieces.get(id) ?? 0) : (sold.burgers.get(id) ?? 0),
                  unit,
                  ...(left !== undefined && { leftover: left * unit }),
                };
              }),
          );

  const snapshot: SavedForecast | null = result && {
    algo: PREP_ALGO,
    levels,
    adjustment,
    make: Object.fromEntries([...burgers, ...rolls].map((item) => [item.id, item.make])),
    buns: buns.make,
  };

  return {
    day,
    algo: PREP_ALGO,
    levels,
    adjustment,
    basis,
    special: isSpecialDay(day) ? 'Ese día hay descuento en los Combos: suelen entrar más pedidos y el cálculo no sabe cuántos. Ajustalo con "Esta noche espero".' : null,
    burgers,
    rolls,
    buns,
    pace,
    rush: rushOf(result?.refs ?? [], before),
    check: checked && { nights: checked.nights, burgers: checked.scores.burgers, rolls: checked.scores.rolls },
    results,
    totals: results.length > 0 ? { burgers: score(allOutcomes('burgers'), results.length), rolls: score(allOutcomes('rolls'), results.length) } : null,
    advice: adviceFrom(input, saved, soldByDay, basis),
    nights: closeNights,
    snapshot,
  };
};

