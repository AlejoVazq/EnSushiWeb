import { type Night, daysBetween, isFeriado, weekdayOf } from './nights';
import type { SushiUnit } from './units';

/**
 * The forecast: how big a night like that one gets (from the nights that look like it) and what it's made of (from
 * every night), simulated thousands of times. What to make ahead comes out of those simulated nights.
 */

export interface ForecastParams {
  /** A night this many days old weighs half as much as tonight's would */
  halfLifeDays: number;
  sims: number;
  /** Night size drawn around each reference night (Poisson), or exactly its size */
  poisson: boolean;
  /** Latest nights of the same weekday it looks at */
  maxRefs: number;
  /** With fewer of its own, a weekday borrows from the others */
  minRefs: number;
  /** How far back the borrowed nights go */
  pooledDays: number;
  /** Burgers of made-up history each variety starts with, so a new one isn't taken as never ordered */
  mixPrior: number;
}

/** The calculation in use; `npm run adelantar-prueba` compares it with others before changing it */
export const PREP_ALGO = 'v1';

export const V1_PARAMS: ForecastParams = {
  halfLifeDays: 28,
  sims: 4000,
  poisson: false,
  maxRefs: 8,
  minRefs: 3,
  pooledDays: 42,
  mixPrior: 2,
};

export interface ForecastInput {
  day: string;
  /** Every night that counts, before `day` */
  nights: readonly Night[];
  /** Burgers on sale that night: variety id → product id */
  varieties: ReadonlyMap<string, string>;
  rolls: readonly string[];
  /** Whether a burger product or a sushi unit's source (combo id, "box", "custom") can be ordered that night */
  onSale: (source: string) => boolean;
  /** The owner's correction, percent */
  adjustment: number;
  params?: ForecastParams;
}

export interface Reference {
  night: Night;
  weight: number;
}

export interface Forecast {
  basis: { kind: 'weekday' | 'pooled' | 'feriado'; weekday: number; nights: number };
  refs: Reference[];
  /** Size multiplier: the weekday against the borrowed nights, times the owner's correction */
  scale: number;
  /** Simulated nights: burgers by variety, every burger, and pieces by roll */
  burgers: Map<string, Float64Array>;
  totalBurgers: Float64Array;
  pieces: Map<string, Float64Array>;
}

// ─── Random numbers, the same ones for the same night ───────────────────────

const seedOf = (text: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return hash >>> 0;
};

/** mulberry32 */
const randomFrom = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

const poisson = (lambda: number, random: () => number): number => {
  if (lambda <= 0) return 0;
  if (lambda > 30) {
    const gauss = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * gauss));
  }
  const limit = Math.exp(-lambda);
  let count = 0;
  for (let product = random(); product > limit; product *= random()) count += 1;
  return count;
};

/** Draws an index with the given weights (cumulative, last = total) */
const pick = (cumulative: readonly number[], random: () => number): number => {
  const target = random() * (cumulative.at(-1) ?? 0);
  let low = 0;
  let high = cumulative.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((cumulative[middle] ?? 0) > target) high = middle;
    else low = middle + 1;
  }
  return low;
};

const cumulate = (weights: readonly number[]): number[] => {
  let total = 0;
  return weights.map((weight) => (total += weight));
};

const sum = (values: Iterable<number>): number => {
  let total = 0;
  for (const value of values) total += value;
  return total;
};

// ─── Which nights it looks like ─────────────────────────────────────────────

const weightOf = (night: Night, day: string, halfLifeDays: number): number => 0.5 ** (daysBetween(night.day, day) / halfLifeDays);

/** Nights good for telling how big a night gets: no discount, no early pause */
const usable = (night: Night): boolean => !night.special && !night.pausedEarly;

const meanOrders = (nights: readonly Night[]): number => (nights.length > 0 ? sum(nights.map((night) => night.orders)) / nights.length : 0);

export const pickReferences = (
  day: string,
  nights: readonly Night[],
  params: ForecastParams,
): { kind: Forecast['basis']['kind']; weekday: number; picked: Night[]; scale: number } | null => {
  const good = nights.filter(usable);
  const weekday = weekdayOf(day);
  if (isFeriado(day)) {
    const holidays = good.filter((night) => night.feriado).slice(-params.maxRefs);
    if (holidays.length >= 2) return { kind: 'feriado', weekday, picked: holidays, scale: 1 };
  }
  // A holiday with too few holidays before goes like a Sunday
  const asWeekday = isFeriado(day) ? 0 : weekday;
  const regular = good.filter((night) => !night.feriado);
  const own = regular.filter((night) => night.weekday === asWeekday).slice(-params.maxRefs);
  if (own.length >= params.minRefs) return { kind: isFeriado(day) ? 'feriado' : 'weekday', weekday: asWeekday, picked: own, scale: 1 };

  const recent = regular.filter((night) => daysBetween(night.day, day) <= params.pooledDays);
  const pool = recent.length >= params.minRefs ? recent : regular.slice(-params.maxRefs);
  if (pool.length === 0) return null;
  // The weekday's own nights say how it compares with the rest; with only one or two, that's taken with a grain of salt
  const others = pool.filter((night) => night.weekday !== asWeekday);
  const ratio = own.length > 0 && others.length > 0 && meanOrders(others) > 0 ? meanOrders(own) / meanOrders(others) : 1;
  const scale = 1 + ((ratio - 1) * own.length) / (own.length + 2);
  return { kind: isFeriado(day) ? 'feriado' : 'pooled', weekday: asWeekday, picked: pool, scale };
};

// ─── The mix ────────────────────────────────────────────────────────────────

/**
 * Share of each variety among the burgers. A variety counts only on the nights it was on sale: from the first night it
 * sold, and not when it ran out early. Each one starts with `mixPrior` made-up burgers so a new one isn't zero.
 */
export const burgerMix = (day: string, nights: readonly Night[], varieties: ReadonlyMap<string, string>, params: ForecastParams): Map<string, number> => {
  const rates = new Map<string, number>();
  const evenShare = 1 / Math.max(1, varieties.size);
  for (const [variety, productId] of varieties) {
    const first = nights.findIndex((night) => (night.burgers.get(variety) ?? 0) > 0);
    let sold = params.mixPrior * evenShare;
    let burgers = params.mixPrior;
    if (first >= 0) {
      for (const night of nights.slice(first)) {
        if (night.soldOutEarly.has(productId)) continue;
        const weight = weightOf(night, day, params.halfLifeDays);
        sold += weight * (night.burgers.get(variety) ?? 0);
        burgers += weight * night.burgerCount;
      }
    }
    rates.set(variety, sold / burgers);
  }
  const total = sum(rates.values());
  return new Map([...rates].map(([variety, rate]) => [variety, total > 0 ? rate / total : evenShare]));
};

/** Every sushi unit sold that can be ordered that night, with its weight and its pieces by roll (a "mix" spread by the usual mix) */
const sushiPool = (day: string, nights: readonly Night[], rolls: readonly string[], input: ForecastInput, params: ForecastParams) => {
  const units: { unit: SushiUnit; weight: number }[] = [];
  for (const night of nights) {
    const weight = weightOf(night, day, params.halfLifeDays);
    for (const unit of night.sushi) if (input.onSale(unit.source)) units.push({ unit, weight });
  }
  const index = new Map(rolls.map((id, position) => [id, position]));
  const usual = new Float64Array(rolls.length);
  for (const { unit, weight } of units) {
    for (const [id, pieces] of Object.entries(unit.pieces)) {
      const position = index.get(id);
      if (position !== undefined) usual[position] = (usual[position] ?? 0) + weight * pieces;
    }
  }
  const usualTotal = sum(usual);
  const vectors = units.map(({ unit }) => {
    const vector = new Float64Array(rolls.length);
    for (const [id, pieces] of Object.entries(unit.pieces)) {
      const position = index.get(id);
      if (position !== undefined) vector[position] = (vector[position] ?? 0) + pieces;
    }
    if (unit.mixPieces > 0 && usualTotal > 0) for (let position = 0; position < rolls.length; position++) vector[position] = (vector[position] ?? 0) + (unit.mixPieces * (usual[position] ?? 0)) / usualTotal;
    return vector;
  });
  return { vectors, cumulative: cumulate(units.map(({ weight }) => weight)) };
};

// ─── The simulation ─────────────────────────────────────────────────────────

export const forecast = (input: ForecastInput): Forecast | null => {
  const params = input.params ?? V1_PARAMS;
  const { day, nights, varieties, rolls } = input;
  const reference = pickReferences(day, nights, params);
  if (!reference) return null;

  const refs = reference.picked.map((night) => ({ night, weight: weightOf(night, day, params.halfLifeDays) }));
  const scale = reference.scale * (1 + input.adjustment / 100);
  const refCumulative = cumulate(refs.map((ref) => ref.weight));

  const onSaleVarieties = new Map([...varieties].filter(([, productId]) => input.onSale(productId)));
  const mix = burgerMix(day, nights, onSaleVarieties, params);
  const varietyIds = [...mix.keys()];
  const mixCumulative = cumulate(varietyIds.map((id) => mix.get(id) ?? 0));
  const pool = sushiPool(day, nights, rolls, input, params);

  const random = randomFrom(seedOf(`${PREP_ALGO}:${day}`));
  const burgerSims = varietyIds.map(() => new Float64Array(params.sims));
  const totalBurgers = new Float64Array(params.sims);
  const pieceSims = rolls.map(() => new Float64Array(params.sims));

  for (let sim = 0; sim < params.sims; sim++) {
    const night = refs[pick(refCumulative, random)]?.night;
    if (!night) continue;
    const draw = (size: number): number => (params.poisson ? poisson(size * scale, random) : Math.round(size * scale));
    const burgers = varietyIds.length > 0 ? draw(night.burgerCount) : 0;
    for (let burger = 0; burger < burgers; burger++) {
      const sims = burgerSims[pick(mixCumulative, random)];
      if (sims) sims[sim] = (sims[sim] ?? 0) + 1;
    }
    totalBurgers[sim] = burgers;
    const sushi = pool.vectors.length > 0 ? draw(night.sushi.length) : 0;
    for (let unit = 0; unit < sushi; unit++) {
      const vector = pool.vectors[pick(pool.cumulative, random)];
      if (!vector) continue;
      for (let position = 0; position < rolls.length; position++) {
        const sims = pieceSims[position];
        if (sims) sims[sim] = (sims[sim] ?? 0) + (vector[position] ?? 0);
      }
    }
  }

  return {
    basis: { kind: reference.kind, weekday: reference.weekday, nights: refs.length },
    refs,
    scale,
    burgers: new Map(varietyIds.map((id, position) => [id, burgerSims[position] ?? new Float64Array(params.sims)])),
    totalBurgers,
    pieces: new Map(rolls.map((id, position) => [id, pieceSims[position] ?? new Float64Array(params.sims)])),
  };
};

// ─── From simulated nights to what to make ──────────────────────────────────

/**
 * Whole units worth making ahead: the k-th one is made if, on average, at least `share` of it sells. A burger
 * (`unit` 1): it sells in that share of the nights. A roll (`unit` = its pieces): that share of its pieces sells.
 */
export const makeAhead = (samples: Float64Array, unit: number, share: number): number => {
  const count = samples.length;
  if (count === 0) return 0;
  let made = 0;
  for (;;) {
    const from = made * unit;
    let sold = 0;
    for (const value of samples) sold += Math.min(Math.max(value - from, 0), unit);
    if (sold / count < share * unit - 1e-9) return made;
    made += 1;
  }
};

/** Mean and the range two of every three nights fall in */
export const summarize = (samples: Float64Array): { mean: number; low: number; high: number } => {
  if (samples.length === 0) return { mean: 0, low: 0, high: 0 };
  const sorted = Float64Array.from(samples).sort();
  const at = (share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0;
  return { mean: sum(samples) / samples.length, low: at(1 / 6), high: at(5 / 6) };
};

// ─── During the night ───────────────────────────────────────────────────────

/** Orders a night like that one gets, after the owner's correction */
export const expectedOrders = ({ refs, scale }: Pick<Forecast, 'refs' | 'scale'>): number => {
  const weights = sum(refs.map((ref) => ref.weight));
  return weights > 0 ? (sum(refs.map((ref) => ref.weight * ref.night.orders)) / weights) * scale : 0;
};

/** Share of a usual night's orders already in by `minutes` */
export const shareBy = (refs: readonly Reference[], minutes: number): number => {
  const weights = sum(refs.map((ref) => ref.weight));
  if (weights === 0) return 0;
  return sum(refs.map(({ night, weight }) => (weight * night.arrivals.filter((arrival) => arrival < minutes).length) / Math.max(1, night.orders))) / weights;
};

const SLOT = 30;
const RUSH_SLOTS = 3;
const MIN_ETAS = 15;

const clock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** When orders leave (their confirmed time) per half hour, per night; and the hour and a half with the most */
export const rushOf = (refs: readonly Reference[], nights: readonly Night[]): { from: string; to: string; slots: { time: string; orders: number }[] } | null => {
  const fromRefs = refs.map((ref) => ref.night);
  const source = sum(fromRefs.map((night) => night.etas.length)) >= MIN_ETAS ? fromRefs : nights.slice(-12);
  const etas = source.flatMap((night) => night.etas);
  if (etas.length < MIN_ETAS) return null;
  const first = Math.floor(Math.min(...etas) / SLOT) * SLOT;
  const last = Math.floor(Math.max(...etas) / SLOT) * SLOT;
  const slots: { time: string; orders: number }[] = [];
  for (let start = first; start <= last; start += SLOT) {
    const orders = etas.filter((eta) => eta >= start && eta < start + SLOT).length / source.length;
    slots.push({ time: clock(start), orders: Math.round(orders * 10) / 10 });
  }
  let best = 0;
  for (let index = 0; index + RUSH_SLOTS <= slots.length; index++) {
    const window = (from: number) => sum(slots.slice(from, from + RUSH_SLOTS).map((slot) => slot.orders));
    if (window(index) > window(best)) best = index;
  }
  return { from: clock(first + best * SLOT), to: clock(first + (best + Math.min(RUSH_SLOTS, slots.length)) * SLOT), slots };
};
