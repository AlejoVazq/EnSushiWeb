import { getCosts, saveCosts } from '@/server/costs';
import { getDb } from '@/server/db';
import type { CostAction, CostPriceKind, CostRecipeLine, CostUnit, StaffCosts } from '@/types/pedidos';

/**
 * The first load of Costos, from a private file (docs/privado/, never in git). Ingredients and preparations go by id or
 * by name. Goes through the same checks as the app.
 */
export interface CostsFile {
  /** Ingredients to add: name and unit */
  insumos?: [string, CostUnit][];
  /** Packaging bought is taken as already counted in the stock: only its price is saved */
  precios?: {
    insumo: string;
    kind: CostPriceKind;
    form?: string;
    day: string;
    quantity: number;
    total: number;
    supplier?: string;
    note?: string;
  }[];
  pesadas?: { insumo: string; form?: string; day: string; steps: [label: string, quantity: number][]; note?: string }[];
  /** One that takes another goes after it */
  preparaciones?: { name: string; unit: CostUnit; makes: number; lines: Record<string, number> }[];
  /** By recipe id ("sb-salmon#crudo", "roll:salmón") */
  recetas?: Record<string, Record<string, number>>;
}

export interface CostsFileResult {
  loaded: Record<'insumos' | 'precios' | 'pesadas' | 'preparaciones' | 'recetas', number>;
  /** Recipes and preparations that already had something loaded: they stay as they are */
  kept: string[];
  costs: StaffCosts;
}

const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase('es') === b.toLocaleLowerCase('es');

/** Run again, it adds only what's missing */
export const loadCostsFile = async (file: CostsFile, staff: string, date: Date): Promise<CostsFileResult> => {
  const db = await getDb();
  let costs = await getCosts(date);
  const loaded: CostsFileResult['loaded'] = { insumos: 0, precios: 0, pesadas: 0, preparaciones: 0, recetas: 0 };
  const kept: string[] = [];

  const save = async (what: keyof typeof loaded, label: string, action: CostAction): Promise<void> => {
    const result = await saveCosts(action, staff, date);
    if (!result.ok) throw new Error(`${label}: ${result.error}`);
    costs = result.costs;
    loaded[what]++;
  };
  const findItem = (key: string) => costs.items.find((item) => item.id === key || sameName(item.name, key));
  const findPreparation = (key: string) =>
    costs.recipes.find((recipe) => recipe.group === 'preparaciones' && (recipe.id === key || sameName(recipe.name, key)));
  const itemId = (key: string): string => {
    const id = findItem(key)?.id;
    if (!id) throw new Error(`No existe "${key}".`);
    return id;
  };
  const linesOf = (lines: Record<string, number>): CostRecipeLine[] =>
    Object.entries(lines).map(([key, quantity]) => ({ ref: findPreparation(key)?.id ?? `item:${itemId(key)}`, quantity }));

  for (const [name, unit] of file.insumos ?? []) {
    if (!findItem(name)) await save('insumos', name, { action: 'insumo', id: null, name, unit });
  }

  for (const { insumo, kind, form = '', day, quantity, total, supplier = '', note = '' } of file.precios ?? []) {
    const id = itemId(insumo);
    const [same] = await db.query(
      'SELECT id FROM cost_prices WHERE item_id = $1 AND kind = $2 AND form = $3 AND day = $4 AND quantity = $5 AND total = $6',
      [id, kind, form, day, quantity, total],
    );
    if (same) continue;
    await save('precios', insumo, { action: 'precio', itemId: id, kind, form, day, quantity, total, supplier, note, addToStock: false });
  }

  for (const { insumo, form = '', day, steps, note = '' } of file.pesadas ?? []) {
    const id = itemId(insumo);
    const read = steps.map(([label, quantity]) => ({ label, quantity }));
    const [same] = await db.query('SELECT id FROM cost_weighings WHERE item_id = $1 AND form = $2 AND day = $3 AND steps = $4::jsonb', [
      id,
      form,
      day,
      JSON.stringify(read),
    ]);
    if (!same) await save('pesadas', insumo, { action: 'pesada', itemId: id, form, day, steps: read, note });
  }

  for (const { name, unit, makes, lines } of file.preparaciones ?? []) {
    const current = findPreparation(name);
    if (current && current.lines.length > 0) kept.push(current.name);
    else await save('preparaciones', name, { action: 'preparacion', id: current?.id ?? null, name, unit, makes, lines: linesOf(lines) });
  }

  for (const [id, lines] of Object.entries(file.recetas ?? {})) {
    const recipe = costs.recipes.find((candidate) => candidate.id === id && candidate.group !== 'retiradas');
    if (!recipe) throw new Error(`No existe la receta "${id}".`);
    if (recipe.lines.length > 0) kept.push(recipe.name);
    else await save('recetas', recipe.name, { action: 'receta', id, lines: linesOf(lines) });
  }

  return { loaded, kept, costs };
};
