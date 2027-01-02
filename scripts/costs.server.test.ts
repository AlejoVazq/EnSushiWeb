// Tests of the costs on the server (src/server/costs.ts), with an empty temporary database. Run: npm run test:costos
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { getCosts, saveCosts } from '@/server/costs';
import { getDb } from '@/server/db';
import { getStock, loadStock } from '@/server/stock';
import type { CostAction, CostItem, CostProduct, StaffCosts } from '@/types/pedidos';

// Never a real database, whatever this terminal has set
delete process.env.DATABASE_URL;
const dir = mkdtempSync(join(tmpdir(), 'ensushi-costos-'));
process.env.PGLITE_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = new Date('2027-01-02T18:00:00-03:00');

const save = async (action: CostAction): Promise<StaffCosts> => {
  const result = await saveCosts(action, 'alejo', NOW);
  if (!result.ok) throw new Error(result.error);
  return result.costs;
};
const fails = async (action: unknown, status: number, error: string): Promise<void> => {
  assert.deepEqual(await saveCosts(action, 'alejo', NOW), { ok: false, status, error });
};
const itemOf = (costs: StaffCosts, id: string): CostItem => {
  const found = costs.items.find((item) => item.id === id);
  if (!found) throw new Error(`no está ${id}`);
  return found;
};
const productOf = (costs: StaffCosts, id: string): CostProduct => {
  const found = costs.products.find((product) => product.id === id);
  if (!found) throw new Error(`no está ${id}`);
  return found;
};
const stockOf = async (id: string): Promise<number | undefined> => (await getStock()).supplies.find((supply) => supply.id === id)?.quantity;

const bought = (itemId: string, quantity: number, total: number, form = ''): Extract<CostAction, { action: 'precio' }> => ({
  action: 'precio',
  itemId,
  kind: 'compra',
  form,
  day: '2026-12-30',
  quantity,
  total,
  supplier: '',
  note: '',
});

test('starts empty: nothing has a cost, and everything says what is missing', async () => {
  const costs = await getCosts(NOW);
  assert.equal(costs.goal, 35);
  assert.equal(costs.combosSaved, false);
  // 21 ingredients and 12 packaging supplies
  assert.equal(costs.items.length, 33);
  for (const product of costs.products) assert.ok(product.cost === null && product.missing.length > 0, product.id);
  assert.deepEqual(itemOf(costs, 'salmon').formOptions, ['Filet con piel', 'Filet limpio', 'Entero']);
  assert.deepEqual(itemOf(costs, 'mango').formOptions, ['']);
  // What loses weight asks to be weighed; what is counted doesn't, and has no steps
  assert.deepEqual(costs.items.filter((item) => item.toWeigh).map(({ id }) => id), ['atun', 'langostino', 'salmon']);
  assert.deepEqual(itemOf(costs, 'palta').stepLabels, []);
  // A recipe is on sale when something on sale takes it
  const onSale = (id: string) => costs.recipes.find((recipe) => recipe.id === id)?.onSale;
  assert.deepEqual([onSale('roll:salmón'), onSale('sb-salmon#crudo'), onSale('prep:arroz')], [true, true, true]);
  assert.equal(onSale('nigiri-salmon'), productOf(costs, 'nigiri-salmon').onSale);
});

test('a burger gets its cost from what was paid, what ends up used and its recipe', async () => {
  await save(bought('salmon', 3000, 120000, 'Filet con piel'));
  await save({
    action: 'pesada',
    itemId: 'salmon',
    form: 'Filet con piel',
    day: '2026-12-30',
    steps: [{ label: 'Como vino', quantity: 3000 }, { label: 'Porcionado', quantity: 2400 }],
    note: '',
  });
  for (const supply of ['clamshell', 'caja-nachos', 'guacamole', 'fm8']) await save(bought(supply, 100, 10000));
  const burger = productOf(await save({ action: 'receta', id: 'sb-salmon#crudo', lines: [{ ref: 'item:salmon', quantity: 80 }] }), 'sb-salmon#crudo');
  // 80 g at $ 50 the usable gram ($ 40 ÷ 0,8), and four things of $ 100
  assert.equal(burger.food, 4000);
  assert.equal(burger.packaging, 400);
  assert.equal(burger.margin, 11600);
  assert.equal(burger.share, 28);
  assert.deepEqual(burger.unweighed, []);
});

test('packaging counts in the stock and in the costs, whichever screen it is loaded from', async () => {
  assert.equal(await stockOf('clamshell'), 100);
  const loaded = await loadStock({ supply: 'soja', kind: 'compra', quantity: 200, total: 24000, supplier: 'Proveedor B' }, 'alejo');
  assert.equal(loaded.ok, true);
  const soja = itemOf(await getCosts(NOW), 'soja');
  assert.equal(soja.usableCost, 120);
  assert.equal(soja.current?.supplier, 'Proveedor B');
  const wrong = await loadStock({ supply: 'soja', kind: 'compra', quantity: 10, total: 0 }, 'alejo');
  assert.deepEqual(wrong, { ok: false, status: 400, error: 'Poné cuánto costó, en pesos y sin centavos.' });
  // Without a price it's only stock, as always
  await loadStock({ supply: 'soja', kind: 'compra', quantity: 50 }, 'alejo');
  assert.equal(await stockOf('soja'), 250);
  assert.equal(itemOf(await getCosts(NOW), 'soja').prices.length, 1);
  // A price only asked for never reaches the stock, and the cost keeps using the purchase
  const asked = itemOf(await save({ ...bought('clamshell', 100, 9000), kind: 'precio' }), 'clamshell');
  assert.equal(asked.usableCost, 100);
  assert.equal(await stockOf('clamshell'), 100);
});

test('packaging that was already counted in the shop only saves its price', async () => {
  const costs = await save({ ...bought('palitos', 100, 8000), addToStock: false });
  assert.equal(itemOf(costs, 'palitos').usableCost, 80);
  assert.equal(itemOf(costs, 'palitos').current?.kind, 'compra');
  assert.equal(await stockOf('palitos'), 0);
});

test('a preparation is used by the gram, and never goes inside itself', async () => {
  await save(bought('palta', 80, 80000, 'Cajón grande'));
  const guacamole = { action: 'preparacion', id: 'prep:guacamole', name: 'Guacamole', unit: 'g', makes: 1000 } as const;
  const costs = await save({ ...guacamole, lines: [{ ref: 'item:palta', quantity: 7.5 }] });
  // Seven avocados and a half, of $ 1.000
  assert.equal(costs.recipes.find(({ id }) => id === 'prep:guacamole')?.cost, 7500);
  await fails({ ...guacamole, lines: [{ ref: 'prep:guacamole', quantity: 1 }] }, 409, 'Una preparación no puede llevarse a sí misma.');
  const dip = { action: 'preparacion', id: null, name: 'Dip', unit: 'u', makes: 20, lines: [{ ref: 'prep:guacamole', quantity: 10 }] } as const;
  const dipId = (await save({ ...dip, lines: [...dip.lines] })).recipes.find(({ name }) => name === 'Dip')?.id ?? '';
  assert.match(dipId, /^prep:/);
  await fails({ ...guacamole, lines: [{ ref: dipId, quantity: 1 }] }, 409, 'Una preparación no puede llevarse a sí misma.');
  await fails({ ...guacamole, unit: 'u', lines: [] }, 409, 'Se usa en: Dip. Por eso no se puede cambiar la unidad.');
  await fails({ action: 'borrar-preparacion', id: 'prep:guacamole' }, 409, 'Se usa en: Dip. Sacala de ahí primero.');
  await fails({ ...guacamole, id: null, lines: [] }, 409, 'Ya hay una preparación con ese nombre.');
});

test('what sold in the last 28 days gives the weekly use and how long a purchase lasts', async () => {
  const db = await getDb();
  const sell = async (day: string, status: string, quantity: number) => {
    const line = { name: 'SushiBurger Salmón · Crudo', detail: null, quantity, unitPrice: 16000, subtotal: 16000 * quantity };
    const item = { kind: 'product', productId: 'sb-salmon', optionId: 'crudo', quantity };
    await db.query(
      `INSERT INTO orders (id, created_at, customer_name, phone, delivery_method, payment_method, lines, items, subtotal, delivery_fee, total, status)
       VALUES ($1, $2, 'Prueba', '5492478000000', 'pickup', 'cash', $3, $4, 0, 0, 0, $5)`,
      [randomUUID(), `${day}T22:00:00-03:00`, JSON.stringify([line]), JSON.stringify([item]), status],
    );
  };
  await sell('2026-12-30', 'confirmado', 8);
  await sell('2026-12-30', 'nuevo', 5);
  await sell('2026-12-01', 'confirmado', 7);
  const costs = await getCosts(NOW);
  assert.equal(productOf(costs, 'sb-salmon#crudo').sold, 8);
  // 8 burgers × 80 g in 4 weeks; 3 kg bought leave 2,4 kg: 15 weeks
  assert.equal(itemOf(costs, 'salmon').weeklyUse, 160);
  assert.equal(itemOf(costs, 'salmon').forms[0]?.lastsDays, 105);
});

test('the recipe of a renamed roll is kept to copy from, and holds nothing back', async () => {
  const db = await getDb();
  const lines = [{ ref: 'item:mango', quantity: 0.4 }, { ref: 'prep:arroz', quantity: 130 }];
  await db.query(`INSERT INTO cost_recipes (id, name, lines, updated_by) VALUES ('roll:viejo', 'Roll Viejo', $1, 'alejo')`, [JSON.stringify(lines)]);
  const before = await getCosts(NOW);
  const old = before.recipes.find(({ id }) => id === 'roll:viejo');
  assert.equal(old?.group, 'retiradas');
  assert.equal(old?.name, 'Roll Viejo');
  assert.deepEqual(old?.lines, lines);
  assert.deepEqual(before.recipes.find(({ id }) => id === 'prep:arroz')?.usedIn, []);

  await save({ action: 'borrar-insumo', id: 'mango' });
  const costs = await save({ action: 'borrar-preparacion', id: 'prep:arroz' });
  assert.equal(costs.items.some(({ id }) => id === 'mango'), false);
  // What's gone isn't suggested anymore
  const suggested = costs.recipes.flatMap((recipe) => recipe.suggested);
  assert.equal(suggested.includes('item:mango') || suggested.includes('prep:arroz'), false);
});

test('ingredients: added, renamed, not twice, and not deleted while in use', async () => {
  const added = (await save({ action: 'insumo', id: null, name: '  Queso   crema ', unit: 'g' })).items.find(({ name }) => name === 'Queso crema');
  assert.ok(added);
  await fails({ action: 'insumo', id: null, name: 'queso CREMA', unit: 'g' }, 409, 'Ya hay un insumo con ese nombre.');
  await fails({ action: 'insumo', id: null, name: ' ', unit: 'g' }, 400, 'Poné el nombre del insumo.');
  assert.equal(itemOf(await save({ action: 'insumo', id: added.id, name: 'Queso untable', unit: 'g' }), added.id).name, 'Queso untable');
  await save(bought(added.id, 1000, 9000));
  const asked = await save({ ...bought(added.id, 1000, 8000, 'Barra'), kind: 'precio' });
  assert.deepEqual(itemOf(asked, added.id).formOptions, ['', 'Barra']);
  // Its prices go with it
  assert.equal((await save({ action: 'borrar-insumo', id: added.id })).items.some(({ id }) => id === added.id), false);
  await fails({ action: 'borrar-insumo', id: 'salmon' }, 409, 'Se usa en: Salmón · Crudo. Sacalo de ahí primero.');
  await fails({ action: 'borrar-insumo', id: 'caja-grande' }, 404, 'Ese insumo no existe.');
});

test('deleting the last purchase goes back to the one before', async () => {
  const costs = await save({ ...bought('salmon', 1000, 44000, 'Filet con piel'), day: '2027-01-02' });
  const last = itemOf(costs, 'salmon').current;
  assert.equal(last?.total, 44000);
  assert.equal(itemOf(costs, 'salmon').change, 10);
  assert.equal(itemOf(await save({ action: 'borrar-precio', id: last?.id ?? '' }), 'salmon').current?.total, 120000);
  await fails({ action: 'borrar-precio', id: last?.id ?? '' }, 404, 'Eso ya no está.');
});

test('the goal changes the price each product would need', async () => {
  const burger = productOf(await save({ action: 'meta', goal: 20 }), 'sb-salmon#crudo');
  assert.equal(burger.goalPrice, 22000);
  await fails({ action: 'meta', goal: 5 }, 400, 'La meta va entre 10 y 90 %.');
});

test('what cannot be saved says why', async () => {
  const salmon = bought('salmon', 4000, 100000, 'Entero');
  await fails({ ...salmon, itemId: 'nada' }, 404, 'Ese insumo no existe.');
  await fails({ ...salmon, quantity: 0 }, 400, 'Revisá la cantidad.');
  await fails({ ...salmon, total: 1.5 }, 400, 'Poné cuánto costó, en pesos y sin centavos.');
  await fails({ ...salmon, total: 200_000_000 }, 400, 'Poné cuánto costó, en pesos y sin centavos.');
  await fails({ ...salmon, day: '2027-01-03' }, 400, 'La fecha no puede ser de más adelante.');
  await fails({ ...salmon, day: 'ayer' }, 400, 'Revisá la fecha.');

  const weighing = { action: 'pesada', itemId: 'salmon', form: 'Entero', day: '2027-01-02', note: '' };
  const steps = (...quantities: number[]) => quantities.map((quantity, index) => ({ label: `Paso ${index + 1}`, quantity }));
  await fails({ ...weighing, itemId: 'caja-grande', steps: steps(10, 9) }, 400, 'El empaque no se pesa.');
  await fails({ ...weighing, itemId: 'palta', steps: steps(10, 9) }, 400, 'Lo que se cuenta por unidad no se pesa.');
  await fails({ ...weighing, steps: steps(1000) }, 400, 'Cargá al menos dos pesos: cómo vino y lo que quedó.');
  await fails({ ...weighing, steps: steps(1000, 20) }, 400, 'Revisá los pesos: el último no puede ser tan distinto del primero.');
  await fails({ ...weighing, steps: steps(1000, 4000) }, 400, 'Revisá los pesos: el último no puede ser tan distinto del primero.');
  const fried = [{ label: 'Congelado', quantity: 1000 }, { label: 'Frito', quantity: 1150 }];
  await fails({ ...weighing, itemId: 'langostino', steps: fried }, 400, 'Cargá también cuánto pesaba antes de empanar: al freír suma panko y aceite.');

  const recipe = (lines: unknown) => ({ action: 'receta', id: 'sb-langostinos', lines });
  await fails({ action: 'receta', id: 'sb-nada', lines: [] }, 404, 'Esa receta no existe.');
  await fails(recipe([{ ref: 'item:nada', quantity: 10 }]), 400, 'Un ingrediente ya no existe. Volvé a abrir la receta.');
  await fails(recipe([{ ref: 'item:caja-grande', quantity: 1 }]), 400, 'Un ingrediente ya no existe. Volvé a abrir la receta.');
  await fails(recipe([{ ref: 'item:salmon', quantity: 10 }, { ref: 'item:salmon', quantity: 5 }]), 400, 'Un ingrediente está dos veces.');
  await fails(recipe([{ ref: 'item:salmon', quantity: -1 }]), 400, 'Revisá las cantidades.');
  await fails(recipe([{ ref: 'item:salmon', quantity: 1.234 }]), 400, 'Revisá las cantidades.');

  await fails(null, 400, 'Datos inválidos.');
  await fails({ action: 'otra' }, 400, 'Datos inválidos.');
});
