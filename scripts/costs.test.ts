// Tests of the costs (src/lib/costs/, src/config/costs.ts). Run: npm run test:costos
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { COST_ITEM_DEFAULTS, RECIPE_SUGGESTIONS } from '@/config/costs';
import {
  changeOf,
  costOf,
  costProduct,
  currentPrice,
  formsOf,
  goalPriceOf,
  ingredientsOf,
  isCircular,
  lastsDaysOf,
  needsWeighing,
  weeklyUseOf,
  type BookRecipe,
  type CostBook,
} from '@/lib/costs/calc';
import { catalogProducts, catalogRecipes } from '@/lib/costs/catalog';
import { formatQuantity, perBigUnit, readPesos, readQuantity, readRecipeQuantity } from '@/lib/costs/quantity';
import { soldUnits } from '@/lib/costs/sold';
import { shareOf } from '@/lib/costs/weighing';
import { buildCombos } from '@/lib/prep/units';
import { MIGRATIONS } from '@/server/schema';
import type { CostPrice, CostRecipeLine, CostWeighing } from '@/types/pedidos';

const price = (fields: Partial<CostPrice>): CostPrice => ({
  id: 'p',
  kind: 'compra',
  form: '',
  day: '2027-01-02',
  quantity: 1000,
  total: 1000,
  supplier: '',
  note: '',
  staff: 'alejo',
  ...fields,
});
const weighing = (form: string, ...quantities: number[]): CostWeighing => ({
  id: 'w',
  form,
  day: '2027-01-02',
  note: '',
  staff: 'alejo',
  steps: quantities.map((quantity, index) => ({ label: `paso ${index}`, quantity })),
});

// ─── Quantities ─────────────────────────────────────────────────────────────

test('reads kilos as a scale shows them, and grams with thousands', () => {
  assert.equal(readQuantity('4,35', 'kg'), 4350);
  assert.equal(readQuantity('1.250', 'kg'), 1250);
  assert.equal(readQuantity('1,250', 'kg'), 1250);
  assert.equal(readQuantity('10', 'kg'), 10000);
  assert.equal(readQuantity('0,5', 'l'), 500);
  assert.equal(readQuantity('1.250', 'g'), 1250);
  assert.equal(readQuantity('350', 'g'), 350);
  const wrong = [['', 'kg'], ['0', 'kg'], ['-2', 'kg'], ['1,2,3', 'kg'], ['4,35', 'g'], ['diez', 'g'], ['1.25', 'g'], ['1,5', 'u']] as const;
  for (const [text, input] of wrong) assert.equal(readQuantity(text, input), null, `"${text}" ${input}`);
});

test('a recipe takes halves (a sheet of nori) and thousands', () => {
  const cases = [['0,5', 0.5], ['0.5', 0.5], ['60', 60], ['1.200', 1200], ['12,25', 12.25], ['', null], ['0', null], ['1,2,3', null], ['-1', null]] as const;
  for (const [text, value] of cases) assert.equal(readRecipeQuantity(text), value, `"${text}"`);
});

test('an amount is read as an invoice writes it, with the cents rounded', () => {
  const cases: [string, number | null][] = [
    ['140000', 140000],
    ['140.000', 140000],
    ['1.234.567,50', 1234568],
    ['1234,4', 1234],
    ['99.50', 100],
    ['1.250', 1250],
    ['0', null],
    ['', null],
    ['12.3456', null],
    ['1,2,3', null],
  ];
  for (const [text, value] of cases) assert.equal(readPesos(text), value, `"${text}"`);
});

test('shows quantities and prices the way people say them', () => {
  assert.equal(formatQuantity(4350, 'g'), '4,35 kg');
  assert.equal(formatQuantity(350, 'g'), '350 g');
  assert.equal(formatQuantity(1500, 'ml'), '1,5 l');
  assert.equal(formatQuantity(0.5, 'u'), '0,5 u.');
  assert.deepEqual(perBigUnit(40, 'g'), { amount: 40000, per: 'el kilo' });
  assert.deepEqual(perBigUnit(1666.67, 'u'), { amount: 1667, per: 'la unidad' });
});

// ─── Prices and weighings ───────────────────────────────────────────────────

test('what ends up used comes from all the weighings together, not from averaging percentages', () => {
  // 1000 → 900 and 4000 → 2400: 3300 of 5000
  assert.equal(shareOf([weighing('', 1000, 950, 900), weighing('', 4000, 2400)]), 0.66);
  assert.equal(shareOf([]), null);
  // Only the last 5 count (latest first)
  assert.equal(shareOf([...Array.from({ length: 5 }, () => weighing('', 100, 50)), weighing('', 100, 100)]), 0.5);
});

test('what a langostino gains in the fryer is breading and oil, not langostino', () => {
  const night = (...list: [string, number][]) => ({ steps: list.map(([label, quantity]) => ({ label, quantity })) });
  const shown = (...weighings: ReturnType<typeof night>[]) => Math.round((shareOf(weighings) ?? 0) * 1000) / 1000;
  const whole = night(['Congelado', 1000], ['Descongelado', 900], ['Frito', 1200], ['Usado en la noche', 1080]);
  // 90 % after thawing, and 90 % of what was fried went out
  assert.equal(shown(whole), 0.81);
  assert.equal(shown(night(['Congelado', 1000], ['Descongelado', 900], ['Frito', 1200])), 0.9);
  // Each stretch adds up on its own: 2000 → 1700, and 1200 → 1080
  assert.equal(shown(whole, night(['Congelado', 1000], ['Descongelado', 800])), 0.765);
  // Straight from frozen to fried there's no telling what was lost
  assert.equal(shareOf([night(['Congelado', 1000], ['Frito', 1150])]), null);
});

test('the cost uses the last purchase; a price only asked for counts when it was never bought', () => {
  const bought = price({ id: 'a', day: '2026-12-20', total: 40000 });
  const older = price({ id: 'b', day: '2026-12-01', total: 30000 });
  const asked = price({ id: 'c', kind: 'precio', day: '2027-01-02', total: 27000 });
  assert.equal(currentPrice([asked, bought, older])?.id, 'a');
  assert.equal(currentPrice([asked])?.id, 'c');
  assert.equal(currentPrice([]), null);
});

test('how much it went up compares the same form only', () => {
  const prices = [
    price({ day: '2027-01-02', form: 'Filet con piel', total: 40000 }),
    price({ day: '2026-12-26', form: 'Entero', total: 20000 }),
    price({ day: '2026-12-19', form: 'Filet con piel', quantity: 2000, total: 68000 }),
  ];
  assert.equal(changeOf(prices), 18);
  assert.equal(changeOf(prices.slice(0, 2)), null);
});

test('whole salmon against fillet: the usable kilo decides', () => {
  const forms = formsOf(
    [price({ form: 'Filet con piel', total: 36000 }), price({ kind: 'precio', form: 'Entero', total: 30000 })],
    [],
    COST_ITEM_DEFAULTS.salmon?.references ?? {},
    null,
  );
  assert.deepEqual(forms.map((form) => form.form), ['Filet con piel', 'Entero']);
  assert.deepEqual(forms.map((form) => Math.round((form.usableCost ?? 0) * 1000)), [39560, 46875]);
  assert.equal(forms[1]?.shareFrom, 'referencia');
  // The whole one pays under $ 25.319 a kilo
  assert.equal(Math.round((forms[1]?.worthBelow ?? 0) * 1000), 25319);
});

test('own weighings beat the published share, and a form nobody weighed counts whole', () => {
  const [entero] = formsOf([price({ form: 'Entero', total: 20000 })], [weighing('Entero', 4000, 2800)], { Entero: 0.64 }, null);
  assert.equal(entero?.share, 0.7);
  assert.equal(entero?.shareFrom, 'pesadas');
  const [barritas] = formsOf([price({ form: 'Barritas', total: 24000 })], [], {}, null);
  assert.equal(barritas?.share, 1);
  assert.equal(barritas?.shareFrom, 'nada');
  assert.equal(barritas?.worthBelow, null);
});

test('what loses weight asks to be weighed until it is, unless the table says nothing is lost', () => {
  const formOf = (form: string, weighings: CostWeighing[] = []) => formsOf([price({ form })], weighings, { Lomo: 0.8, Lata: 1 }, null)[0];
  assert.equal(needsWeighing(true, formOf('Lomo')), true);
  assert.equal(needsWeighing(true, formOf('Otra')), true);
  assert.equal(needsWeighing(true, formOf('Lata')), false);
  assert.equal(needsWeighing(true, formOf('Lomo', [weighing('Lomo', 1000, 790)])), false);
  assert.equal(needsWeighing(false, formOf('Otra')), false);
  assert.equal(needsWeighing(true, undefined), true);
});

test('a form that was weighed but never priced goes last, without a cost', () => {
  const forms = formsOf([price({ form: 'Lomo' })], [weighing('Cubos', 1000, 950)], {}, null);
  assert.deepEqual(forms.map((form) => [form.form, form.usableCost === null]), [['Lomo', false], ['Cubos', true]]);
});

test('how long a box lasts at the pace of the last weeks', () => {
  // 10 kg of avocados, 72 % pulp, 3,75 kg of pulp a week: 13 days
  assert.equal(lastsDaysOf(10000, 0.72, 3750), 13);
  assert.equal(lastsDaysOf(10000, 0.72, null), null);
});

// ─── Recipes ────────────────────────────────────────────────────────────────

const recipe = (id: string, name: string, lines: CostRecipeLine[], fields: Partial<BookRecipe> = {}): [string, BookRecipe] => [
  id,
  { id, name, group: 'sushiburgers', unit: 'u', makes: 1, lines, optional: false, ...fields },
];
const item = (id: string, name: string, usableCost: number | null, toWeigh = false, unit: 'g' | 'u' = 'g') => [id, { id, name, unit, usableCost, toWeigh }] as const;

const book: CostBook = {
  items: new Map([
    item('salmon', 'Salmón', 40),
    item('palta', 'Palta', 10, true),
    item('philly', 'Queso philly', null),
    item('caja-grande', 'Caja grande', 400, false, 'u'),
    item('soja', 'Salsa de soja', 50, false, 'u'),
    item('palitos', 'Palitos', 60, false, 'u'),
    item('fm9', 'Bolsa FM9', 90, false, 'u'),
  ]),
  recipes: new Map([
    recipe('prep:guacamole', 'Guacamole', [{ ref: 'item:palta', quantity: 900 }], { group: 'preparaciones', unit: 'g', makes: 1000 }),
    recipe('prep:pan', 'Pan de arroz', [], { group: 'preparaciones', makes: 0 }),
    recipe('fill:soja', 'Salsa de soja (blister)', [], { group: 'salsas', optional: true }),
    recipe('roll:salmón', 'Roll Salmón', [{ ref: 'item:salmon', quantity: 100 }], { group: 'rolls' }),
    recipe('sb', 'Salmón · Crudo', [{ ref: 'item:salmon', quantity: 60 }, { ref: 'prep:guacamole', quantity: 50 }]),
  ]),
};

test('a recipe adds up its ingredients and its preparations', () => {
  // 60 × 40 + 50 × (900 × 10 ÷ 1000) = 2400 + 450
  assert.deepEqual(costOf([{ ref: 'sb', quantity: 1 }], book), { cost: 2850, missing: [], unweighed: ['Palta'] });
});

test('something missing says what, instead of giving a cost that is too low', () => {
  const lines = [{ ref: 'item:salmon', quantity: 60 }, { ref: 'item:philly', quantity: 20 }, { ref: 'prep:pan', quantity: 2 }];
  assert.deepEqual(costOf(lines, book), {
    cost: null,
    missing: [
      { kind: 'precio', ref: 'item:philly', name: 'Queso philly' },
      { kind: 'receta', ref: 'prep:pan', name: 'Pan de arroz' },
    ],
    unweighed: [],
  });
  assert.equal(costOf([{ ref: 'item:borrado', quantity: 1 }], book).cost, null);
});

test('a blister without a recipe was bought filled: it adds nothing', () => {
  assert.deepEqual(costOf([{ ref: 'fill:soja', quantity: 2 }], book), { cost: 0, missing: [], unweighed: [] });
});

test('a preparation cannot end up inside itself', () => {
  assert.equal(isCircular('prep:guacamole', [{ ref: 'prep:guacamole', quantity: 1 }], book.recipes), true);
  const recipes = new Map([...book.recipes, recipe('prep:pan', 'Pan', [{ ref: 'prep:guacamole', quantity: 1 }], { makes: 10 })]);
  assert.equal(isCircular('prep:guacamole', [{ ref: 'prep:pan', quantity: 1 }], recipes), true);
  assert.equal(isCircular('prep:pan', [{ ref: 'prep:guacamole', quantity: 1 }], book.recipes), false);
});

test('the ingredients inside a burger, through its preparations', () => {
  assert.deepEqual([...ingredientsOf('sb', 10, book.recipes)], [['salmon', 600], ['palta', 450]]);
});

test('what is used a week comes from what sold', () => {
  const products = [{ id: 'sb-x', takes: [{ ref: 'sb', quantity: 1 }] }, { id: 'combo', takes: [{ ref: 'roll:salmón', quantity: 2.4 }] }];
  // 56 burgers and 5 combos in 4 weeks: (56 × 60 + 5 × 240) ÷ 4 of salmon, 56 × 45 ÷ 4 of avocado
  const use = weeklyUseOf(products, new Map([['sb-x', 56], ['combo', 5], ['otro', 9]]), book.recipes, 28);
  assert.deepEqual(Object.fromEntries([...use].map(([id, grams]) => [id, Math.round(grams)])), { salmon: 1140, palta: 630 });
});

// ─── Products ───────────────────────────────────────────────────────────────

test('the price for a goal goes up to the next $ 500', () => {
  assert.equal(goalPriceOf(5600, 35), 16000);
  assert.equal(goalPriceOf(5601, 35), 16500);
});

const burger = { id: 'sb-x', name: 'Salmón · Crudo', section: 'sushiburgers', onSale: true, takes: [{ ref: 'sb', quantity: 1 }], packaging: [] } as const;

test('a burger over the goal: what it leaves, its share, the price it needs and its ingredients', () => {
  const product = costProduct({ ...burger, price: 5000 }, book, 35, 12);
  assert.equal(product.cost, 2850);
  assert.equal(product.margin, 2150);
  assert.equal(product.share, 57);
  assert.equal(product.goalPrice, 8500);
  assert.equal(product.sold, 12);
  assert.deepEqual(product.parts, [
    { name: 'Salmón', detail: '60 g', cost: 2400 },
    { name: 'Guacamole', detail: '50 g', cost: 450 },
  ]);
  assert.equal(costProduct({ ...burger, price: 9000 }, book, 35, 0).goalPrice, null);
});

test('a combo shows its rolls and its packaging, and hides the sauces bought filled', () => {
  const combo = {
    id: 'combo-salmon@24',
    name: 'Combo Salmón · 24 piezas',
    section: 'combos',
    price: 53000,
    onSale: true,
    takes: [{ ref: 'roll:salmón', quantity: 2.4 }, { ref: 'fill:soja', quantity: 2 }],
    packaging: [{ supply: 'caja-grande', quantity: 1 }, { supply: 'soja', quantity: 2 }, { supply: 'palitos', quantity: 2 }, { supply: 'fm9', quantity: 1 }],
  } as const;
  const product = costProduct(combo, book, 35, 0);
  assert.deepEqual(product.parts, [
    { name: 'Roll Salmón', detail: '2,4 rolls', cost: 9600 },
    { name: 'Empaque', detail: '1 caja grande · 2 soja · 2 palitos · 1 FM9', cost: 710 },
  ]);
  assert.equal(product.cost, 10310);
});

test('a product with something missing has no cost, margin or goal price', () => {
  const product = costProduct({ ...burger, price: 5000, packaging: [{ supply: 'clamshell', quantity: 1 }] }, book, 35, 0);
  assert.equal(product.food, 2850);
  assert.deepEqual([product.packaging, product.cost, product.margin, product.share, product.goalPrice], [null, null, null, null, null]);
  assert.equal(product.missing.length, 1);
});

// ─── The menu ───────────────────────────────────────────────────────────────

const combos = buildCombos({});

test('every product on the menu takes recipes that exist', () => {
  const recipes = new Set(catalogRecipes(combos, 10).map(({ id }) => id));
  for (const product of catalogProducts(combos, 10)) for (const take of product.takes) assert.ok(recipes.has(take.ref), `${product.id} → ${take.ref}`);
});

test('every burger, roll and nigiri suggests ingredients, and they all come with the migration', () => {
  for (const { id, group, suggested } of catalogRecipes(combos, 10)) assert.ok(group === 'salsas' || suggested.length > 0, id);
  const starters = new Set([...(MIGRATIONS[19] ?? '').matchAll(/\('([^']+)', '[^']+', '(?:g|ml|u)'/g)].map((match) => match[1]));
  const refs = [...Object.keys(RECIPE_SUGGESTIONS).filter((id) => id.startsWith('prep:')), ...Object.values(RECIPE_SUGGESTIONS).flat()];
  for (const ref of refs) assert.ok(starters.has(ref.replace(/^item:/, '')), ref);
  for (const id of Object.keys(COST_ITEM_DEFAULTS)) assert.ok(starters.has(id), id);
});

test('a combo takes its rolls, its sauces and its packaging; a burger, one recipe', () => {
  const products = new Map(catalogProducts(combos, 10).map((product) => [product.id, product]));
  assert.deepEqual(products.get('combo-salmon@24')?.takes, [{ ref: 'roll:salmón', quantity: 2.4 }, { ref: 'fill:soja', quantity: 2 }]);
  assert.deepEqual(products.get('combo-salmon@24')?.packaging, [
    { supply: 'caja-grande', quantity: 1 },
    { supply: 'soja', quantity: 2 },
    { supply: 'palitos', quantity: 2 },
    { supply: 'fm9', quantity: 1 },
  ]);
  assert.deepEqual(products.get('sb-salmon#crudo')?.takes, [{ ref: 'sb-salmon#crudo', quantity: 1 }]);
  assert.deepEqual(products.get('roll-new-york')?.takes, [{ ref: 'roll:new york', quantity: 0.5 }]);
  assert.deepEqual(products.get('salsa-soja')?.takes, [{ ref: 'fill:soja', quantity: 1 }]);
  assert.deepEqual(products.get('palitos')?.takes, []);
});

test('what sold: menu lines, lines kept as text and boxes; what is typed by hand is counted apart', () => {
  const known = new Set(catalogProducts(combos, 10).map(({ id }) => id));
  const line = (name: string, quantity: number) => ({ name, detail: null, quantity, unitPrice: 0, subtotal: 0 });
  const { units, unmatched } = soldUnits(
    [
      { items: [{ kind: 'product', productId: 'sb-salmon', optionId: 'crudo', quantity: 2 }], lines: [line('SushiBurger Salmón · Crudo', 2)] },
      { items: null, lines: [line('Combo Kanituna · 24 piezas', 1), line('Combo Kanituna · 25 piezas', 1), line('Mix 40 piezas', 1)] },
      { items: [{ kind: 'box', size: 'chica', steps: { 'roll-new-york': 2, 'nigiri-salmon': 3 }, quantity: 1 }], lines: [line('Arma tu combo · Caja chica', 1)] },
    ],
    known,
  );
  assert.deepEqual(Object.fromEntries(units), { 'sb-salmon#crudo': 2, 'combo-kanituna@24': 1, 'roll-new-york': 2, 'nigiri-salmon': 3 });
  assert.equal(unmatched, 2);
});
