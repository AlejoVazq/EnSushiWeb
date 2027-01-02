import { randomUUID } from 'node:crypto';

import { COST_DAYS, COST_ITEM_DEFAULTS, DEFAULT_COST_GOAL, DEFAULT_STEPS, RECIPE_SUGGESTIONS } from '@/config/costs';
import {
  changeOf,
  costOf,
  costProduct,
  currentPrice,
  formsOf,
  isCircular,
  needsWeighing,
  weeklyUseOf,
  type BookRecipe,
  type CostBook,
} from '@/lib/costs/calc';
import { catalogProducts, catalogRecipes } from '@/lib/costs/catalog';
import { soldUnits } from '@/lib/costs/sold';
import { shareOf } from '@/lib/costs/weighing';
import { loadOrders, nightOf } from '@/lib/prep/load';
import { buildCombos } from '@/lib/prep/units';
import { getShopDate } from '@/lib/schedule';
import {
  SUPPLIES,
  type CostItem,
  type CostPrice,
  type CostRecipe,
  type CostRecipeLine,
  type CostStep,
  type CostUnit,
  type CostWeighing,
  type StaffCosts,
  type SupplyId,
} from '@/types/pedidos';

import { insertPrice, isTotal, TOTAL_ERROR } from './costPrices';
import { getDb, type Queryable } from './db';
import { getPrepSettings } from './prep';
import { addPurchase } from './stock';

/**
 * "Costos" (only the admin): what each dish costs, from what was paid (`cost_prices`), what was weighed
 * (`cost_weighings`) and its recipe (`cost_recipes`). The sums are in `src/lib/costs/`; the goal lives in `shop_settings`.
 */

export const ADMIN_ONLY_COSTS = 'Costos es solo para el administrador.';

const SETTINGS_KEY = 'costos';
const NAME_MAX = 40;
const SUPPLIER_MAX = 60;
const NOTE_MAX = 120;
const MAX_QUANTITY = 10_000_000;
const MAX_LINES = 30;
const MAX_LINE_QUANTITY = 1_000_000;
const MAX_STEPS = 6;
const GOAL_MIN = 10;
const GOAL_MAX = 90;
const PRICES_SHOWN = 20;
const WEIGHINGS_SHOWN = 10;
const DAY_MS = 86_400_000;

interface ItemRow {
  id: string;
  name: string;
  unit: CostUnit;
}

interface RecipeRow {
  id: string;
  name: string;
  unit: CostUnit | null;
  makes: number | null;
  lines: CostRecipeLine[];
}

type PriceRow = CostPrice & { item_id: string };
type WeighingRow = Omit<CostWeighing, 'steps'> & { item_id: string; steps: CostStep[] | string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isUnit = (value: unknown): value is CostUnit => value === 'g' || value === 'ml' || value === 'u';
const isSupply = (value: unknown): value is SupplyId => SUPPLIES.some((supply) => supply.id === value);
const isDay = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T12:00:00Z`);
  // "2026-02-31" parses as a day of March
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
};
const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const clean = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max).trim() : '');
const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase('es') === b.toLocaleLowerCase('es');
const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, 'es');

/** pg parses jsonb; keep working if a driver hands it back as text */
const jsonColumn = <T>(value: T | string): T => (typeof value === 'string' ? (JSON.parse(value) as T) : value);

/** What both reading and saving need: the menu's recipes (as the combos are today), the ingredients and what was saved */
const loadData = async (db: Queryable) => {
  const settings = await getPrepSettings(db);
  const combos = buildCombos(settings.combos);
  const [items, rows] = await Promise.all([
    db.query<ItemRow>('SELECT id, name, unit FROM cost_items'),
    db.query<Omit<RecipeRow, 'lines'> & { lines: CostRecipeLine[] | string }>('SELECT id, name, unit, makes, lines FROM cost_recipes'),
  ]);
  const recipes = rows.map((row): RecipeRow => ({ ...row, lines: jsonColumn(row.lines) }));
  const catalog = catalogRecipes(combos, settings.piecesPerRoll);
  const saved = new Map(recipes.map((row) => [row.id, row]));
  const inCatalog = new Set(catalog.map((recipe) => recipe.id));
  return {
    settings,
    combos,
    catalog,
    saved,
    items: items.sort(byName),
    preparations: recipes.filter((row) => row.id.startsWith('prep:')).sort(byName),
    retired: recipes.filter((row) => !row.id.startsWith('prep:') && !inCatalog.has(row.id) && row.lines.length > 0).sort(byName),
  };
};

type CostData = Awaited<ReturnType<typeof loadData>>;

/** Names of the recipes that take `ref`; the retired ones don't count */
const usersOf = (data: CostData, ref: string): string[] =>
  [...data.preparations, ...data.catalog.map(({ id, name }) => ({ name, lines: data.saved.get(id)?.lines ?? [] }))]
    .filter((recipe) => recipe.lines.some((line) => line.ref === ref))
    .map((recipe) => recipe.name);

const getGoal = async (db: Queryable): Promise<number> => {
  const [row] = await db.query<{ value: string }>('SELECT value FROM shop_settings WHERE key = $1', [SETTINGS_KEY]);
  const saved: unknown = row ? JSON.parse(row.value) : null;
  return isRecord(saved) && isWhole(saved.goal, GOAL_MIN, GOAL_MAX) ? saved.goal : DEFAULT_COST_GOAL;
};

const groupByItem = <T extends { item_id: string }>(rows: readonly T[]): Map<string, Omit<T, 'item_id'>[]> => {
  const groups = new Map<string, Omit<T, 'item_id'>[]>();
  for (const { item_id, ...row } of rows) {
    const group = groups.get(item_id) ?? [];
    group.push(row);
    groups.set(item_id, group);
  }
  return groups;
};

const ingredientOf = (item: ItemRow, prices: CostPrice[], weighings: CostWeighing[], weeklyUse: number | null): CostItem => {
  const defaults = COST_ITEM_DEFAULTS[item.id];
  const forms = formsOf(prices, weighings, defaults?.references ?? {}, weeklyUse);
  const current = currentPrice(prices);
  const form = current ? forms.find((candidate) => candidate.form === current.form) : undefined;
  const usual = defaults?.forms ?? [];
  const used = [...new Set([...prices, ...weighings].map((entry) => entry.form))];
  const others = used.filter((name) => name !== '' && !usual.includes(name));
  return {
    id: item.id,
    name: item.name,
    unit: item.unit,
    supply: false,
    forms,
    current,
    usableCost: current && form ? current.total / current.quantity / form.share : null,
    change: changeOf(prices),
    toWeigh: needsWeighing(defaults?.steps !== undefined, form),
    weeklyUse,
    prices: prices.slice(0, PRICES_SHOWN),
    weighings: weighings.slice(0, WEIGHINGS_SHOWN),
    formOptions: [...(used.includes('') || usual.length + others.length === 0 ? [''] : []), ...usual, ...others],
    stepLabels: item.unit === 'u' ? [] : [...(defaults?.steps ?? DEFAULT_STEPS)],
  };
};

const supplyOf = (supply: (typeof SUPPLIES)[number], prices: CostPrice[]): CostItem => {
  const current = currentPrice(prices);
  return {
    id: supply.id,
    name: supply.name,
    unit: 'u',
    supply: true,
    forms: [],
    current,
    usableCost: current ? current.total / current.quantity : null,
    change: changeOf(prices),
    toWeigh: false,
    weeklyUse: null,
    prices: prices.slice(0, PRICES_SHOWN),
    weighings: [],
    formOptions: [],
    stepLabels: [],
  };
};

/** GET /api/local/costos */
export const getCosts = async (date: Date): Promise<StaffCosts> => {
  const db = await getDb();
  const data = await loadData(db);
  const { settings, combos, catalog, saved, preparations } = data;
  const products = catalogProducts(combos, settings.piecesPerRoll);
  const [priceRows, weighingRows, goal, orders] = await Promise.all([
    db.query<PriceRow>(
      `SELECT id, item_id, kind, form, day, quantity, total, supplier, note, staff FROM cost_prices
       ORDER BY day DESC, created_at DESC`,
    ),
    db.query<WeighingRow>('SELECT id, item_id, form, day, steps, note, staff FROM cost_weighings ORDER BY day DESC, created_at DESC'),
    getGoal(db),
    loadOrders(db.query.bind(db), date),
  ]);
  const prices = groupByItem(priceRows);
  const weighings = groupByItem(weighingRows.map((row) => ({ ...row, steps: jsonColumn(row.steps) })));

  const recipes = new Map<string, BookRecipe>([
    ...preparations.map((row): [string, BookRecipe] => [
      row.id,
      { id: row.id, name: row.name, group: 'preparaciones', unit: row.unit ?? 'u', makes: row.makes ?? 0, lines: row.lines, optional: false },
    ]),
    ...catalog.map(({ id, name, group, optional }): [string, BookRecipe] => [
      id,
      { id, name, group, unit: 'u', makes: 1, lines: saved.get(id)?.lines ?? [], optional },
    ]),
  ]);

  // The last COST_DAYS nights, tonight included
  const since = new Date(Date.parse(`${nightOf(date).day}T12:00:00Z`) - (COST_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  const sold = soldUnits(
    orders.filter((order) => order.status === 'confirmado' && order.day >= since),
    new Set(products.map((product) => product.id)),
  );
  const weeklyUse = weeklyUseOf(products, sold.units, recipes, COST_DAYS);

  const items: CostItem[] = [
    ...data.items.map((item) => ingredientOf(item, prices.get(item.id) ?? [], weighings.get(item.id) ?? [], weeklyUse.get(item.id) ?? null)),
    ...SUPPLIES.map((supply) => supplyOf(supply, prices.get(supply.id) ?? [])),
  ];
  const book: CostBook = { items: new Map(items.map((item) => [item.id, item])), recipes };

  const exists = new Set([...data.items.map((item) => `item:${item.id}`), ...preparations.map((row) => row.id)]);
  const selling = new Set(products.filter((product) => product.onSale).flatMap((product) => product.takes.map(({ ref }) => ref)));
  const recipeOf = (
    recipe: Pick<CostRecipe, 'id' | 'name' | 'group' | 'makes' | 'unit' | 'makesLabel' | 'lines'>,
    suggested: readonly string[],
    usedIn: string[] = [],
  ): CostRecipe => {
    const costed = recipe.lines.length > 0 ? costOf(recipe.lines, book, [recipe.id]) : null;
    return {
      ...recipe,
      suggested: suggested.filter((ref) => exists.has(ref)),
      cost: costed?.cost ?? null,
      missing: costed?.missing ?? [],
      usedIn,
      onSale: recipe.group === 'preparaciones' || selling.has(recipe.id),
    };
  };

  return {
    goal,
    days: COST_DAYS,
    products: products.map((product) => costProduct(product, book, goal, sold.units.get(product.id) ?? 0)),
    items,
    recipes: [
      ...preparations.map((row) =>
        recipeOf(
          { id: row.id, name: row.name, group: 'preparaciones', makes: row.makes, unit: row.unit ?? 'u', makesLabel: '', lines: row.lines },
          RECIPE_SUGGESTIONS[row.id] ?? [],
          usersOf(data, row.id),
        ),
      ),
      ...catalog.map(({ id, name, group, makesLabel, suggested }) =>
        recipeOf({ id, name, group, makes: 1, unit: 'u', makesLabel, lines: saved.get(id)?.lines ?? [] }, suggested),
      ),
      ...data.retired.map(({ id, name, lines }) =>
        recipeOf({ id, name, group: 'retiradas', makes: 1, unit: 'u', makesLabel: '', lines }, []),
      ),
    ],
    unmatched: sold.unmatched,
    combosSaved: combos.every((combo) => combo.id in settings.combos),
    piecesPerRoll: settings.piecesPerRoll,
  };
};

// ─── Saving ─────────────────────────────────────────────────────────────────

interface Failure {
  ok: false;
  status: number;
  error: string;
}

export type CostSaveResult = { ok: true; costs: StaffCosts } | Failure;

const fail = (error: string, status = 400): Failure => ({ ok: false, status, error });
const INVALID = 'Datos inválidos.';
const NO_ITEM = 'Ese insumo no existe.';
const NO_RECIPE = 'Esa receta no existe.';
const GONE = 'Eso ya no está.';

const readDay = (value: unknown, date: Date): string | Failure => {
  if (!isDay(value)) return fail('Revisá la fecha.');
  return value > getShopDate(date) ? fail('La fecha no puede ser de más adelante.') : value;
};

const readLines = (raw: unknown, data: CostData): CostRecipeLine[] | Failure => {
  if (!Array.isArray(raw) || raw.length > MAX_LINES) return fail(INVALID);
  const allowed = new Set([...data.items.map((item) => `item:${item.id}`), ...data.preparations.map((row) => row.id)]);
  const lines: CostRecipeLine[] = [];
  for (const line of raw) {
    if (!isRecord(line)) return fail(INVALID);
    const { ref, quantity } = line;
    if (typeof ref !== 'string' || !allowed.has(ref)) return fail('Un ingrediente ya no existe. Volvé a abrir la receta.');
    if (lines.some((other) => other.ref === ref)) return fail('Un ingrediente está dos veces.');
    const twoDecimals = typeof quantity === 'number' && Math.abs(quantity * 100 - Math.round(quantity * 100)) < 1e-6;
    if (typeof quantity !== 'number' || !twoDecimals || quantity <= 0 || quantity > MAX_LINE_QUANTITY) {
      return fail('Revisá las cantidades.');
    }
    lines.push({ ref, quantity });
  }
  return lines;
};

const saveItem = async (db: Queryable, body: Record<string, unknown>): Promise<Failure | null> => {
  const items = await db.query<ItemRow>('SELECT id, name, unit FROM cost_items');
  const { id, unit } = body;
  if (id !== null && !items.some((item) => item.id === id)) return fail(NO_ITEM, 404);
  const name = clean(body.name, NAME_MAX);
  if (!name) return fail('Poné el nombre del insumo.');
  if (items.some((item) => item.id !== id && sameName(item.name, name))) return fail('Ya hay un insumo con ese nombre.', 409);
  // The unit is chosen when it's created: everything loaded since is in it
  if (id !== null) await db.query('UPDATE cost_items SET name = $2 WHERE id = $1', [id, name]);
  else if (isUnit(unit)) await db.query('INSERT INTO cost_items (id, name, unit) VALUES ($1, $2, $3)', [randomUUID(), name, unit]);
  else return fail(INVALID);
  return null;
};

const deleteItem = async (body: Record<string, unknown>): Promise<Failure | null> => {
  const db = await getDb();
  const data = await loadData(db);
  const item = data.items.find((candidate) => candidate.id === body.id);
  if (!item) return fail(NO_ITEM, 404);
  const users = usersOf(data, `item:${item.id}`);
  if (users.length > 0) return fail(`Se usa en: ${users.join(', ')}. Sacalo de ahí primero.`, 409);
  await db.transaction(async (tx) => {
    await tx.query('DELETE FROM cost_prices WHERE item_id = $1', [item.id]);
    await tx.query('DELETE FROM cost_weighings WHERE item_id = $1', [item.id]);
    await tx.query('DELETE FROM cost_items WHERE id = $1', [item.id]);
  });
  return null;
};

const savePrice = async (body: Record<string, unknown>, staff: string, date: Date): Promise<Failure | null> => {
  const db = await getDb();
  const { itemId, kind, quantity, total } = body;
  const supply = isSupply(itemId) ? itemId : null;
  const [item] = supply ? [] : await db.query<{ id: string }>('SELECT id FROM cost_items WHERE id = $1', [itemId]);
  const id = supply ?? item?.id;
  if (!id) return fail(NO_ITEM, 404);
  if (kind !== 'compra' && kind !== 'precio') return fail(INVALID);
  if (!isWhole(quantity, 1, MAX_QUANTITY)) return fail('Revisá la cantidad.');
  if (!isTotal(total)) return fail(TOTAL_ERROR);
  const day = readDay(body.day, date);
  if (typeof day !== 'string') return day;
  const note = clean(body.note, NOTE_MAX);
  const form = supply ? '' : clean(body.form, NAME_MAX);
  await db.transaction(async (tx) => {
    await insertPrice(tx, { itemId: id, kind, form, day, quantity, total, supplier: clean(body.supplier, SUPPLIER_MAX), note }, staff);
    // Packaging bought is packaging in the shop
    if (supply && kind === 'compra' && body.addToStock !== false) await addPurchase(tx, supply, quantity, staff, note);
  });
  return null;
};

const saveWeighing = async (body: Record<string, unknown>, staff: string, date: Date): Promise<Failure | null> => {
  const db = await getDb();
  const { itemId, steps } = body;
  if (isSupply(itemId)) return fail('El empaque no se pesa.');
  const [item] = await db.query<ItemRow>('SELECT id, name, unit FROM cost_items WHERE id = $1', [itemId]);
  if (!item) return fail(NO_ITEM, 404);
  if (item.unit === 'u') return fail('Lo que se cuenta por unidad no se pesa.');
  const day = readDay(body.day, date);
  if (typeof day !== 'string') return day;
  if (!Array.isArray(steps) || steps.length > MAX_STEPS) return fail(INVALID);
  if (steps.length < 2) return fail('Cargá al menos dos pesos: cómo vino y lo que quedó.');
  const read: CostStep[] = [];
  for (const step of steps) {
    if (!isRecord(step)) return fail(INVALID);
    const label = clean(step.label, NAME_MAX);
    if (!label) return fail(INVALID);
    if (!isWhole(step.quantity, 1, MAX_QUANTITY)) return fail('Revisá la cantidad.');
    read.push({ label, quantity: step.quantity });
  }
  const share = shareOf([{ steps: read }]);
  if (share === null) return fail('Cargá también cuánto pesaba antes de empanar: al freír suma panko y aceite.');
  // Something that soaks up water gets heavier; anything further off is a typo
  if (share < 0.05 || share > 3) return fail('Revisá los pesos: el último no puede ser tan distinto del primero.');
  await db.query('INSERT INTO cost_weighings (id, item_id, form, day, steps, note, staff) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
    randomUUID(),
    item.id,
    clean(body.form, NAME_MAX),
    day,
    JSON.stringify(read),
    clean(body.note, NOTE_MAX),
    staff,
  ]);
  return null;
};

const saveRecipe = async (db: Queryable, body: Record<string, unknown>, staff: string): Promise<Failure | null> => {
  const data = await loadData(db);
  const recipe = data.catalog.find((candidate) => candidate.id === body.id);
  if (!recipe) return fail(NO_RECIPE, 404);
  const lines = readLines(body.lines, data);
  if (!Array.isArray(lines)) return lines;
  if (lines.length === 0) {
    await db.query('DELETE FROM cost_recipes WHERE id = $1', [recipe.id]);
    return null;
  }
  await db.query(
    `INSERT INTO cost_recipes (id, name, lines, updated_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, lines = EXCLUDED.lines, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [recipe.id, recipe.name, JSON.stringify(lines), staff],
  );
  return null;
};

const savePreparation = async (db: Queryable, body: Record<string, unknown>, staff: string): Promise<Failure | null> => {
  const data = await loadData(db);
  const { id, unit, makes } = body;
  const current = data.preparations.find((row) => row.id === id);
  if (id !== null && !current) return fail(NO_RECIPE, 404);
  const name = clean(body.name, NAME_MAX);
  if (!name) return fail('Poné el nombre de la preparación.');
  if (data.preparations.some((row) => row !== current && sameName(row.name, name))) return fail('Ya hay una preparación con ese nombre.', 409);
  if (!isUnit(unit)) return fail(INVALID);
  if (!isWhole(makes, 1, MAX_QUANTITY)) return fail('Poné cuánto rinde.');
  const lines = readLines(body.lines, data);
  if (!Array.isArray(lines)) return lines;
  const key = current?.id ?? `prep:${randomUUID()}`;
  if (isCircular(key, lines, new Map(data.preparations.map((row) => [row.id, row])))) {
    return fail('Una preparación no puede llevarse a sí misma.', 409);
  }
  const users = current && current.unit !== unit ? usersOf(data, current.id) : [];
  if (users.length > 0) return fail(`Se usa en: ${users.join(', ')}. Por eso no se puede cambiar la unidad.`, 409);
  await db.query(
    `INSERT INTO cost_recipes (id, name, unit, makes, lines, updated_by) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, unit = EXCLUDED.unit, makes = EXCLUDED.makes, lines = EXCLUDED.lines,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, name, unit, makes, JSON.stringify(lines), staff],
  );
  return null;
};

const deletePreparation = async (db: Queryable, body: Record<string, unknown>): Promise<Failure | null> => {
  const data = await loadData(db);
  const preparation = data.preparations.find((row) => row.id === body.id);
  if (!preparation) return fail(NO_RECIPE, 404);
  const users = usersOf(data, preparation.id);
  if (users.length > 0) return fail(`Se usa en: ${users.join(', ')}. Sacala de ahí primero.`, 409);
  await db.query('DELETE FROM cost_recipes WHERE id = $1', [preparation.id]);
  return null;
};

const deleteRow = async (db: Queryable, table: 'cost_prices' | 'cost_weighings', id: unknown): Promise<Failure | null> => {
  const rows = await db.query(`DELETE FROM ${table} WHERE id = $1 RETURNING id`, [typeof id === 'string' ? id : '']);
  return rows.length > 0 ? null : fail(GONE, 404);
};

const saveGoal = async (db: Queryable, goal: unknown): Promise<Failure | null> => {
  if (!isWhole(goal, GOAL_MIN, GOAL_MAX)) return fail(`La meta va entre ${GOAL_MIN} y ${GOAL_MAX} %.`);
  await db.query(
    `INSERT INTO shop_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify({ goal })],
  );
  return null;
};

const apply = async (body: Record<string, unknown>, staff: string, date: Date): Promise<Failure | null> => {
  const db = await getDb();
  switch (body.action) {
    case 'insumo':
      return saveItem(db, body);
    case 'borrar-insumo':
      return deleteItem(body);
    case 'precio':
      return savePrice(body, staff, date);
    case 'borrar-precio':
      return deleteRow(db, 'cost_prices', body.id);
    case 'pesada':
      return saveWeighing(body, staff, date);
    case 'borrar-pesada':
      return deleteRow(db, 'cost_weighings', body.id);
    case 'receta':
      return saveRecipe(db, body, staff);
    case 'preparacion':
      return savePreparation(db, body, staff);
    case 'borrar-preparacion':
      return deletePreparation(db, body);
    case 'meta':
      return saveGoal(db, body.goal);
    default:
      return fail(INVALID);
  }
};

/** POST /api/local/costos: one `CostAction`; answers with everything worked out again */
export const saveCosts = async (body: unknown, staff: string, date: Date): Promise<CostSaveResult> => {
  if (!isRecord(body)) return fail(INVALID);
  return (await apply(body, staff, date)) ?? { ok: true, costs: await getCosts(date) };
};
