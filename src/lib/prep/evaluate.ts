import { PREP_LEVELS, type PrepGroup, type PrepLevel, type PrepScore } from '@/types/pedidos';

import { type Forecast, type ForecastInput, type ForecastParams, forecast, makeAhead } from './forecast';
import type { Night } from './nights';

/**
 * How good the suggestions are: over past nights (each worked out only with the ones before it), and over the
 * nights the owner wrote down at closing.
 */

/** One thing on one night: made ahead and sold, in the thing's base unit (burgers, or pieces), and its unit size */
export interface Outcome {
  made: number;
  sold: number;
  unit: number;
  /** Written down at closing; when missing, made − sold */
  leftover?: number;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

export const score = (outcomes: readonly Outcome[], nights: number): PrepScore => {
  let made = 0;
  let sold = 0;
  let used = 0;
  let leftoverUnits = 0;
  let withMade = 0;
  let allSold = 0;
  for (const outcome of outcomes) {
    const left = outcome.leftover ?? Math.max(0, outcome.made - outcome.sold);
    made += outcome.made;
    sold += outcome.sold;
    used += Math.max(0, Math.min(outcome.made - left, outcome.sold));
    leftoverUnits += left / outcome.unit;
    if (outcome.made > 0) {
      withMade += 1;
      if (left <= 0) allSold += 1;
    }
  }
  return {
    nights,
    covered: sold > 0 ? Math.round((100 * used) / sold) : 0,
    waste: made > 0 ? Math.round((100 * (made - used)) / made) : 0,
    leftover: nights > 0 ? round1(leftoverUnits / nights) : 0,
    soldAll: withMade > 0 ? Math.round((100 * allSold) / withMade) : 0,
  };
};

export interface Sold {
  burgers: ReadonlyMap<string, number>;
  pieces: ReadonlyMap<string, number>;
}

/** What a night really sold, by thing */
export const soldOn = (night: Night, rolls: readonly string[]): Sold => {
  const pieces = new Map<string, number>(rolls.map((id) => [id, 0]));
  for (const unit of night.sushi) for (const [id, count] of Object.entries(unit.pieces)) pieces.set(id, (pieces.get(id) ?? 0) + count);
  // A "mix" line goes by the night's own mix (only for scoring)
  const mixPieces = night.sushi.reduce((total, unit) => total + unit.mixPieces, 0);
  const known = [...pieces.values()].reduce((total, count) => total + count, 0);
  if (mixPieces > 0 && known > 0) for (const [id, count] of pieces) pieces.set(id, count + (mixPieces * count) / known);
  return { burgers: night.burgers, pieces };
};

export interface Backtest {
  nights: number;
  scores: Record<PrepGroup, Record<PrepLevel, PrepScore>>;
  /** Mean absolute error of the mean forecast, per night: burgers in total and pieces in total */
  error: { burgers: number; pieces: number };
}

/** Each level over the last `count` nights, each worked out only with the nights before it */
export const backtest = (
  nights: readonly Night[],
  inputFor: (night: Night, before: readonly Night[]) => Omit<ForecastInput, 'nights' | 'day' | 'params'>,
  { count, piecesPerRoll, params, shares }: { count: number; piecesPerRoll: number; params: ForecastParams; shares?: Record<PrepLevel, number> },
): Backtest | null => {
  const tested: { night: Night; result: Forecast; rolls: readonly string[] }[] = [];
  for (let index = nights.length - 1; index >= 0 && tested.length < count; index--) {
    const night = nights[index];
    if (!night) continue;
    const before = nights.slice(0, index);
    const input = inputFor(night, before);
    const result = forecast({ ...input, day: night.day, nights: before, params });
    if (result) tested.push({ night, result, rolls: input.rolls });
  }
  if (tested.length === 0) return null;

  const outcomes = (group: PrepGroup, share: number): Outcome[] =>
    tested.flatMap(({ night, result, rolls }) => {
      const sold = soldOn(night, rolls);
      if (group === 'burgers') {
        return [...result.burgers].map(([id, samples]) => ({ made: makeAhead(samples, 1, share), sold: sold.burgers.get(id) ?? 0, unit: 1 }));
      }
      return [...result.pieces].map(([id, samples]) => ({
        made: makeAhead(samples, piecesPerRoll, share) * piecesPerRoll,
        sold: sold.pieces.get(id) ?? 0,
        unit: piecesPerRoll,
      }));
    });
  const perLevel = (group: PrepGroup): Record<PrepLevel, PrepScore> =>
    Object.fromEntries(PREP_LEVELS.map((level) => [level.id, score(outcomes(group, shares?.[level.id] ?? level.share), tested.length)])) as Record<PrepLevel, PrepScore>;

  const meanOf = (samples: Float64Array): number => samples.reduce((total, value) => total + value, 0) / Math.max(1, samples.length);
  let burgerError = 0;
  let pieceError = 0;
  for (const { night, result, rolls } of tested) {
    const sold = soldOn(night, rolls);
    burgerError += Math.abs(meanOf(result.totalBurgers) - night.burgerCount);
    const predicted = [...result.pieces.values()].reduce((total, samples) => total + meanOf(samples), 0);
    pieceError += Math.abs(predicted - [...sold.pieces.values()].reduce((total, count) => total + count, 0));
  }
  return {
    nights: tested.length,
    scores: { burgers: perLevel('burgers'), rolls: perLevel('rolls') },
    error: { burgers: round1(burgerError / tested.length), pieces: round1(pieceError / tested.length) },
  };
};
