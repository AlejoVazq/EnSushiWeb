/**
 * npm run adelantar-prueba [-- --noches 12]
 *
 * Tries the "Adelantar" calculation on the orders already saved: for each of the last nights it works out what to make
 * ahead with only the nights before, and compares it with what sold. Prints each variant of the calculation, so a
 * change (a new `PREP_ALGO`) is kept only if it does better than the one in use.
 *
 * Runs on a local database: PGlite in `.data/pglite` (or `PGLITE_DIR`, e.g. a copy of the real one), or `DATABASE_URL`.
 * Never run it against production: copy the database first.
 */
import { buildCombos, burgerVarieties, knownRolls } from '@/lib/prep/units';
import { V1_PARAMS, type ForecastParams } from '@/lib/prep/forecast';
import { backtest, soldOn, score, type Outcome } from '@/lib/prep/evaluate';
import { buildNights, type Night } from '@/lib/prep/nights';
import { loadMarks, loadOrders, type Query } from '@/lib/prep/load';
import { DEFAULT_PIECES_PER_ROLL } from '@/config/prep';
import { PREP_LEVELS, type PrepScore } from '@/types/pedidos';

const args = process.argv.slice(2);
const option = (name: string, fallback: number): number => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? Number(args[index + 1]) : fallback;
};
const NIGHTS = option('noches', 12);
const PIECES = option('piezas', DEFAULT_PIECES_PER_ROLL);

const connect = async (): Promise<{ query: Query; close: () => Promise<void> }> => {
  if (process.env.DATABASE_URL) {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    return { query: async (sql, params = []) => (await pool.query(sql, [...params])).rows, close: () => pool.end() };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = await PGlite.create(process.env.PGLITE_DIR ?? '.data/pglite');
  return { query: async (sql, params = []) => (await lite.query(sql, [...params])).rows as never, close: () => lite.close() };
};

const db = await connect();
const now = new Date();
const [orders, marks] = await Promise.all([loadOrders(db.query, now), loadMarks(db.query)]);
const excludedRows = await db.query<{ day: string }>("SELECT day::text AS day FROM prep_nights WHERE excluded").catch(() => []);
await db.close();

const combos = buildCombos({});
const comboMap = new Map(combos.map((combo) => [combo.id, combo]));
const rollNames = knownRolls(combos);
const rolls = [...rollNames.keys()];
const nights = buildNights({
  orders: orders.filter((order) => order.status === 'confirmado'),
  combos: comboMap,
  rolls: rollNames,
  marks,
  excluded: new Set(excludedRows.map((row) => row.day)),
});

console.log(`\n${nights.length} noches que cuentan (${nights[0]?.day} a ${nights.at(-1)?.day}), ${PIECES} piezas por roll\n`);
for (const night of nights) {
  const pieces = [...soldOn(night, rolls).pieces.values()].reduce((total, count) => total + count, 0);
  const flags = [night.feriado && 'feriado', night.special && 'especial', night.pausedEarly && 'pausa temprana', night.soldOutEarly.size > 0 && 'agotado temprano'].filter(Boolean).join(', ');
  console.log(`  ${night.day} ${'dlmmjvs'[night.weekday]}  ${String(night.orders).padStart(2)} pedidos  ${String(night.burgerCount).padStart(2)} burgers  ${String(Math.round(pieces)).padStart(3)} piezas${flags ? `  (${flags})` : ''}`);
}

const inputFor = (night: Night) => ({
  varieties: new Map(burgerVarieties(night.weekday).map((variety) => [variety.id, variety.productId])),
  rolls,
  onSale: () => true,
  adjustment: 0,
});

const cell = (result: PrepScore): string => `${String(result.covered).padStart(3)}% ${String(result.waste).padStart(3)}% ${String(result.soldAll).padStart(3)}%`;

const show = (name: string, scores: Record<'burgers' | 'rolls', Record<string, PrepScore>>, error?: { burgers: number; pieces: number }) => {
  const levels = PREP_LEVELS.map((level) => `${cell(scores.burgers[level.id]!)} | ${cell(scores.rolls[level.id]!)}`);
  console.log(`${name.padEnd(26)} ${levels.join('   ')}${error ? `   err ${error.burgers} b / ${error.pieces} p` : ''}`);
};

console.log(`\nÚltimas ${NIGHTS} noches. Por nivel (Prudente · Medio · Jugado): burgers | rolls, cada uno "cubierto  sobró  se vendió entero"\n`);

const variants: [string, Partial<ForecastParams>][] = [
  ['en uso', {}],
  ['con Poisson', { poisson: true }],
  ['vida media 14 días', { halfLifeDays: 14 }],
  ['vida media 56 días', { halfLifeDays: 56 }],
  ['sin vida media', { halfLifeDays: 100_000 }],
  ['mezcla piso 0,3', { mixPrior: 0.3 }],
  ['mezcla piso 6', { mixPrior: 6 }],
  ['4 noches por día', { maxRefs: 4 }],
  ['mínimo 2 propias', { minRefs: 2 }],
  ['mínimo 5 propias', { minRefs: 5 }],
  ['prestadas 28 días', { pooledDays: 28 }],
]
for (const [name, change] of variants) {
  const result = backtest(nights, inputFor, { count: NIGHTS, piecesPerRoll: PIECES, params: { ...V1_PARAMS, sims: 3000, ...change } });
  if (result) show(name, result.scores, result.error);
}

// The first draft, for comparison: a share (40 / 60 / 80 %) of the mean of the last 8 nights of the weekday, per item
const draft = (percents: Record<string, number>) => {
  const tested = nights.slice(-NIGHTS);
  const outcomes = (group: 'burgers' | 'rolls', percent: number): Outcome[] =>
    tested.flatMap((night) => {
      const index = nights.indexOf(night);
      const same = nights.slice(0, index).filter((other) => other.weekday === night.weekday).slice(-8);
      if (same.length === 0) return [];
      const sold = soldOn(night, rolls);
      const ids = group === 'burgers' ? [...new Set(nights.flatMap((other) => [...other.burgers.keys()]))] : rolls;
      return ids.map((id) => {
        const amounts = same.map((other) => (group === 'burgers' ? (other.burgers.get(id) ?? 0) : (soldOn(other, rolls).pieces.get(id) ?? 0)));
        const mean = amounts.reduce((total, value) => total + value, 0) / same.length;
        const usual = amounts.filter((value) => value > 0).length * 2 >= same.length;
        const unit = group === 'burgers' ? 1 : PIECES;
        const made = usual ? Math.min(Math.round((mean * percent) / 100 / unit), Math.floor(mean / unit)) * unit : 0;
        return { made, sold: group === 'burgers' ? (sold.burgers.get(id) ?? 0) : (sold.pieces.get(id) ?? 0), unit };
      });
    });
  const levels = (group: 'burgers' | 'rolls') => Object.fromEntries(PREP_LEVELS.map((level) => [level.id, score(outcomes(group, percents[level.id] ?? 0), NIGHTS)]));
  show('borrador (40/60/80 %)', { burgers: levels('burgers'), rolls: levels('rolls') });
};
draft({ prudente: 40, medio: 60, jugado: 80 });
console.log('');
