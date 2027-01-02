import { BUSINESS } from '@/config/business';
import { DEFAULT_PIECES_PER_ROLL } from '@/config/prep';
import { BUNS_ID, buildPrep, groupOf, type SavedForecast, type SavedNight } from '@/lib/prep';
import { HISTORY_DAYS, loadMarks, loadOrders, nightOf } from '@/lib/prep/load';
import { toMinutes } from '@/lib/prep/nights';
import { buildCombos, burgerVarieties, knownRolls, rollId } from '@/lib/prep/units';
import { getNextOpeningDays } from '@/lib/schedule';
import {
  PREP_ADJUSTMENTS,
  PREP_LEVELS,
  type PrepGroup,
  type PrepItem,
  type PrepLevel,
  type PrepRoll,
  type StaffPrep,
} from '@/types/pedidos';

import { getDb, type Queryable } from './db';
import { getLiveMenu } from './liveMenu';

/**
 * "Adelantar" (only the admin): what to make ahead, worked out from the saved orders (`src/lib/prep/`). What each
 * combo brings, what a roll yields and the levels live in `shop_settings`; each night's suggestion, correction and
 * closing in `prep_nights`.
 */

export const ADMIN_ONLY_PREP = 'Adelantar es solo para el administrador.';

const SETTINGS_KEY = 'adelantar';
/** Opening days to pick from */
const DAYS_AHEAD = 4;
const MAX_ROLLS = 8;
const ROLL_NAME_MAX = 40;
const NOTE_MAX = 200;
const MAX_UNITS = 999;
/** From opening time on, tonight's suggestion is kept as it was (it's what the kitchen made) */
const OPEN = toMinutes(BUSINESS.schedule.operatingHours.open) ?? 17 * 60;

interface PrepSettings {
  piecesPerRoll: number;
  combos: Record<string, PrepRoll[]>;
  levels: Record<PrepGroup, PrepLevel>;
}

const DEFAULT_LEVELS: Record<PrepGroup, PrepLevel> = { burgers: 'prudente', rolls: 'prudente' };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isLevel = (value: unknown): value is PrepLevel => PREP_LEVELS.some((level) => level.id === value);
const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));

/** pg parses jsonb; keep working if a driver hands it back as text */
const jsonColumn = <T>(value: T | string | null): T | null => (typeof value === 'string' ? (JSON.parse(value) as T) : value);

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

/** The combos the app sent (or that were saved): each size has to add up, or it says which one doesn't */
const readCombos = (raw: unknown): Read<Record<string, PrepRoll[]>> => {
  if (!Array.isArray(raw)) return { ok: false, error: 'Datos inválidos.' };
  const combos: Record<string, PrepRoll[]> = {};
  for (const menuCombo of buildCombos({})) {
    const sent = raw.find((candidate) => isRecord(candidate) && candidate.id === menuCombo.id);
    if (!isRecord(sent) || !Array.isArray(sent.rolls)) continue;
    const rolls: PrepRoll[] = [];
    for (const roll of sent.rolls) {
      if (!isRecord(roll) || typeof roll.name !== 'string' || !isRecord(roll.counts)) return { ok: false, error: 'Datos inválidos.' };
      const { counts } = roll;
      const name = roll.name.trim().replace(/\s+/g, ' ').slice(0, ROLL_NAME_MAX);
      if (!name) return { ok: false, error: `${menuCombo.name}: falta el nombre de un roll.` };
      if (rolls.some((other) => rollId(other.name) === rollId(name))) return { ok: false, error: `${menuCombo.name}: "${name}" está dos veces.` };
      const read = menuCombo.sizes.map((size) => [String(size), counts[String(size)] ?? 0] as const);
      if (!read.every((entry): entry is readonly [string, number] => typeof entry[1] === 'number' && Number.isInteger(entry[1]) && entry[1] >= 0)) {
        return { ok: false, error: `${menuCombo.name}: las piezas van en números enteros.` };
      }
      rolls.push({ name, counts: Object.fromEntries(read) });
    }
    if (rolls.length === 0 || rolls.length > MAX_ROLLS) return { ok: false, error: `${menuCombo.name}: cargá entre 1 y ${MAX_ROLLS} rolls.` };
    for (const size of menuCombo.sizes) {
      const total = rolls.reduce((sum, roll) => sum + (roll.counts[String(size)] ?? 0), 0);
      if (total !== size) return { ok: false, error: `${menuCombo.name} de ${size}: los rolls suman ${total} piezas.` };
    }
    combos[menuCombo.id] = rolls;
  }
  return { ok: true, value: combos };
};

const readSettings = (raw: unknown): Read<PrepSettings> => {
  if (!isRecord(raw)) return { ok: false, error: 'Datos inválidos.' };
  const { piecesPerRoll, levels } = raw;
  if (typeof piecesPerRoll !== 'number' || !Number.isInteger(piecesPerRoll) || piecesPerRoll < 4 || piecesPerRoll > 16) {
    return { ok: false, error: 'Un roll entero rinde entre 4 y 16 piezas.' };
  }
  if (!isRecord(levels) || !isLevel(levels.burgers) || !isLevel(levels.rolls)) return { ok: false, error: 'Elegí un nivel para burgers y otro para rolls.' };
  const combos = readCombos(raw.combos);
  if (!combos.ok) return combos;
  return { ok: true, value: { piecesPerRoll, combos: combos.value, levels: { burgers: levels.burgers, rolls: levels.rolls } } };
};

/** What the owner saved. A combo whose sizes changed on the menu since then doesn't add up any more: it has to be loaded again */
export const getPrepSettings = async (db: Queryable): Promise<PrepSettings> => {
  const settings: PrepSettings = { piecesPerRoll: DEFAULT_PIECES_PER_ROLL, combos: {}, levels: { ...DEFAULT_LEVELS } };
  const [row] = await db.query<{ value: string }>('SELECT value FROM shop_settings WHERE key = $1', [SETTINGS_KEY]);
  const saved: unknown = row ? JSON.parse(row.value) : null;
  if (!isRecord(saved)) return settings;
  if (typeof saved.piecesPerRoll === 'number' && Number.isInteger(saved.piecesPerRoll)) settings.piecesPerRoll = saved.piecesPerRoll;
  if (isRecord(saved.levels)) {
    if (isLevel(saved.levels.burgers)) settings.levels.burgers = saved.levels.burgers;
    if (isLevel(saved.levels.rolls)) settings.levels.rolls = saved.levels.rolls;
  }
  if (Array.isArray(saved.combos)) {
    for (const combo of saved.combos) {
      const read = readCombos([combo]);
      if (read.ok) Object.assign(settings.combos, read.value);
    }
  }
  return settings;
};

interface NightRow {
  day: string;
  forecast: SavedForecast | string | null;
  frozen_at: Date | string | null;
  adjustment: number;
  excluded: boolean;
  note: string;
  made: Record<string, number> | string | null;
  leftover: Record<string, number> | string | null;
  closed_at: Date | string | null;
  closed_by: string | null;
}

const iso = (value: Date | string | null): string | null => (value === null ? null : new Date(value).toISOString());

const getSavedNights = async (db: Queryable, date: Date): Promise<{ saved: Map<string, SavedNight>; frozen: Map<string, string | null> }> => {
  const rows = await db.query<NightRow>(
    `SELECT day::text AS day, forecast, frozen_at, adjustment, excluded, note, made, leftover, closed_at, closed_by FROM prep_nights
     WHERE day > ($1::timestamptz - make_interval(days => $2))::date`,
    [date.toISOString(), HISTORY_DAYS + 14],
  );
  const saved = new Map<string, SavedNight>();
  const frozen = new Map<string, string | null>();
  for (const row of rows) {
    saved.set(row.day, {
      day: row.day,
      forecast: jsonColumn(row.forecast),
      adjustment: row.adjustment,
      excluded: row.excluded,
      note: row.note,
      made: jsonColumn(row.made),
      leftover: jsonColumn(row.leftover),
      closedBy: row.closed_by,
      closedAt: iso(row.closed_at),
    });
    frozen.set(row.day, iso(row.frozen_at));
  }
  return { saved, frozen };
};

/** Everything for one night, as `buildPrep` needs it */
const workOut = async (db: Queryable, date: Date, day: string, settings: PrepSettings) => {
  const { day: today, minutes } = nightOf(date);
  const [orders, marks, { saved, frozen }, live] = await Promise.all([
    loadOrders(db.query.bind(db), date),
    loadMarks(db.query.bind(db)),
    getSavedNights(db, date),
    getLiveMenu(date),
  ]);
  const combos = buildCombos(settings.combos);
  const built = buildPrep({
    day,
    today,
    nowMinutes: minutes,
    openNow: day === today && minutes >= OPEN,
    orders: orders.filter((order) => order.day <= today),
    marks,
    saved,
    combos,
    combosSaved: combos.every((combo) => combo.id in settings.combos),
    piecesPerRoll: settings.piecesPerRoll,
    levels: settings.levels,
    soldOut: new Set(day === today ? live.soldOut : []),
  });
  return { built, combos, today, minutes, frozen, saved };
};

/** GET /api/local/adelantar?dia=AAAA-MM-DD: `requested` is one of the next opening days; anything else shows the next one */
export const getPrep = async (date: Date, requested: string | null): Promise<StaffPrep> => {
  const db = await getDb();
  const settings = await getPrepSettings(db);
  const days = getNextOpeningDays(DAYS_AHEAD, date);
  const { day: today } = nightOf(date);
  const day = requested && (days.includes(requested) || requested === today) ? requested : (days[0] ?? today);
  const { built, combos, minutes, frozen, saved } = await workOut(db, date, day, settings);
  const { snapshot, ...prep } = built;

  // Tonight's suggestion is saved until opening time, then kept: it's what the closing is checked against
  let frozenAt = frozen.get(day) ?? null;
  if (day === today && snapshot && !frozenAt) {
    const freeze = minutes >= OPEN;
    await db.query(
      `INSERT INTO prep_nights (day, forecast, frozen_at) VALUES ($1, $2, ${freeze ? 'now()' : 'NULL'})
       ON CONFLICT (day) DO UPDATE SET forecast = EXCLUDED.forecast, frozen_at = EXCLUDED.frozen_at, updated_at = now()`,
      [day, JSON.stringify(snapshot)],
    );
    if (freeze) frozenAt = date.toISOString();
  }

  // Once frozen, tonight shows what was suggested then (what the kitchen made), whatever changed since
  const kept = frozen.get(day) ? saved.get(day)?.forecast : null;
  const keep = (items: PrepItem[]): PrepItem[] => items.map((item) => ({ ...item, make: kept?.make[item.id] ?? item.make }));
  return {
    ...prep,
    ...(kept && {
      levels: kept.levels,
      adjustment: kept.adjustment,
      burgers: keep(prep.burgers),
      rolls: keep(prep.rolls),
      buns: { ...prep.buns, make: kept.buns },
    }),
    days,
    frozenAt,
    piecesPerRoll: settings.piecesPerRoll,
    combos,
    combosSaved: combos.every((combo) => combo.id in settings.combos),
  };
};

export type PrepSaveResult = { ok: true } | { ok: false; status: number; error: string };

/** PUT /api/local/adelantar: combos and pieces per roll, and/or levels; what's left out stays as it was */
export const savePrepSettings = async (body: unknown): Promise<PrepSaveResult> => {
  if (!isRecord(body)) return { ok: false, status: 400, error: 'Datos inválidos.' };
  const db = await getDb();
  const current = await getPrepSettings(db);
  const read = readSettings({
    piecesPerRoll: body.piecesPerRoll ?? current.piecesPerRoll,
    levels: body.levels ?? current.levels,
    combos: body.combos ?? Object.entries(current.combos).map(([id, rolls]) => ({ id, rolls })),
  });
  if (!read.ok) return { ok: false, status: 400, error: read.error };
  const { piecesPerRoll, combos, levels } = read.value;
  await db.query(
    `INSERT INTO shop_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify({ piecesPerRoll, levels, combos: Object.entries(combos).map(([id, rolls]) => ({ id, rolls })) })],
  );
  return { ok: true };
};

/** Every id a closing can have: buns, each sushiburger variety and each kind of roll */
const closingIds = (combos: Record<string, PrepRoll[]>): Set<string> =>
  new Set([
    BUNS_ID,
    ...[0, 1, 2, 3, 4, 5, 6].flatMap((weekday) => burgerVarieties(weekday).map((variety) => variety.id)),
    ...knownRolls(buildCombos(combos)).keys(),
  ]);

/** id → whole units, from what the app sent */
const readUnits = (raw: unknown, allowed: ReadonlySet<string>): Record<string, number> | null => {
  if (!isRecord(raw)) return null;
  const units: Record<string, number> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!allowed.has(id)) return null;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_UNITS) return null;
    units[id] = value;
  }
  return units;
};

/** PATCH /api/local/adelantar/noche: a night's correction, whether it counts, its note and its closing */
export const saveNight = async (body: unknown, staff: string, date: Date): Promise<PrepSaveResult> => {
  if (!isRecord(body) || !isDay(body.day)) return { ok: false, status: 400, error: 'Falta la noche.' };
  const { day } = body;
  const { day: today } = nightOf(date);
  const changes: string[] = [];
  const values: unknown[] = [day];
  const set = (column: string, value: unknown) => {
    values.push(value);
    changes.push(`${column} = $${values.length}`);
  };

  if (body.adjustment !== undefined) {
    if (!PREP_ADJUSTMENTS.some((adjustment) => adjustment === body.adjustment)) return { ok: false, status: 400, error: 'Ajuste inválido.' };
    set('adjustment', body.adjustment);
  }
  if (body.excluded !== undefined) {
    if (typeof body.excluded !== 'boolean') return { ok: false, status: 400, error: 'Datos inválidos.' };
    set('excluded', body.excluded);
  }
  if (body.note !== undefined) {
    if (typeof body.note !== 'string') return { ok: false, status: 400, error: 'Datos inválidos.' };
    set('note', body.note.trim().slice(0, NOTE_MAX));
  }

  const db = await getDb();
  if (body.close !== undefined) {
    if (day > today) return { ok: false, status: 400, error: 'Esa noche todavía no pasó.' };
    if (!isRecord(body.close)) return { ok: false, status: 400, error: 'Datos inválidos.' };
    const settings = await getPrepSettings(db);
    const allowed = closingIds(settings.combos);
    const made = readUnits(body.close.made, allowed);
    const leftover = readUnits(body.close.leftover, allowed);
    if (!made || !leftover) return { ok: false, status: 400, error: 'Las cantidades van en números enteros, de 0 a 999.' };
    for (const [id, left] of Object.entries(leftover)) {
      if (left > (made[id] ?? 0)) return { ok: false, status: 400, error: 'No puede sobrar más de lo que se adelantó.' };
      if (groupOf(id) === 'panes' && made[id] === undefined) return { ok: false, status: 400, error: 'Datos inválidos.' };
    }
    set('made', JSON.stringify(made));
    set('leftover', JSON.stringify(leftover));
    set('closed_at', new Date().toISOString());
    set('closed_by', staff);
    // A night closed without a saved suggestion gets the one it would have had (worked out with the nights before it)
    const [row] = await db.query<{ forecast: unknown }>('SELECT forecast FROM prep_nights WHERE day = $1', [day]);
    if (!row?.forecast) {
      const { built } = await workOut(db, date, day, settings);
      if (built.snapshot) set('forecast', JSON.stringify(built.snapshot));
    }
  }
  if (changes.length === 0) return { ok: false, status: 400, error: 'No hay nada para guardar.' };

  const columns = changes.map((change) => change.split(' = ')[0]);
  const placeholders = changes.map((change) => change.split(' = ')[1]);
  await db.query(
    `INSERT INTO prep_nights (day, ${columns.join(', ')}) VALUES ($1, ${placeholders.join(', ')})
     ON CONFLICT (day) DO UPDATE SET ${columns.map((column) => `${column} = EXCLUDED.${column}`).join(', ')}, updated_at = now()`,
    values,
  );
  // A correction changes tonight's suggestion until opening: the next GET saves it again
  return { ok: true };
};
