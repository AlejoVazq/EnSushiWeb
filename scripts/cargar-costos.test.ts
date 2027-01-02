// Tests of the first load of Costos (scripts/lib/costsFile.ts), with an empty temporary database and made-up numbers.
// Run: npm run test:costos
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { getCosts, saveCosts } from '@/server/costs';
import { getStock } from '@/server/stock';

import { loadCostsFile, type CostsFile } from './lib/costsFile';

// Never a real database, whatever this terminal has set
delete process.env.DATABASE_URL;
const dir = mkdtempSync(join(tmpdir(), 'ensushi-carga-'));
process.env.PGLITE_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = new Date('2027-01-02T18:00:00-03:00');

const FILE: CostsFile = {
  insumos: [['Ralladura', 'g']],
  precios: [
    { insumo: 'salmon', kind: 'compra', form: 'Filet limpio', day: '2026-12-30', quantity: 1000, total: 50000, supplier: 'Proveedor A' },
    { insumo: 'ralladura', kind: 'precio', day: '2027-01-02', quantity: 100, total: 1000, note: 'estimado' },
    { insumo: 'arroz', kind: 'compra', day: '2026-12-30', quantity: 1000, total: 2000 },
    { insumo: 'clamshell', kind: 'compra', day: '2026-08-01', quantity: 100, total: 30000 },
  ],
  pesadas: [{ insumo: 'arroz', day: '2026-12-31', steps: [['Como vino', 1000], ['Listo para usar', 900]] }],
  preparaciones: [
    { name: 'Arroz de sushi', unit: 'g', makes: 2000, lines: { arroz: 900 } },
    { name: 'Relleno', unit: 'g', makes: 110, lines: { salmon: 100, Ralladura: 10 } },
  ],
  recetas: { 'sb-salmon#crudo': { 'Arroz de sushi': 200, relleno: 55 }, 'roll:salmón': { salmon: 80 } },
};

test('the first load: every price, weighing, preparation and recipe of the file', async () => {
  const { loaded, kept } = await loadCostsFile(FILE, 'carga', NOW);
  assert.deepEqual(loaded, { insumos: 1, precios: 4, pesadas: 1, preparaciones: 2, recetas: 2 });
  assert.deepEqual(kept, []);

  const costs = await getCosts(NOW);
  const burger = costs.products.find(({ id }) => id === 'sb-salmon#crudo');
  // 200 g of rice ready at $ 1 the gram (900 g used of $ 2.000 the kilo, ÷ 0,9, make 2 kg) + half the filling ($ 5.100)
  assert.deepEqual(burger?.parts.map(({ name, cost }) => [name, cost && Math.round(cost)]).slice(0, 2), [['Arroz de sushi', 200], ['Relleno', 2550]]);
  // It was already in the shop: only its price is new
  assert.equal(costs.items.find(({ id }) => id === 'clamshell')?.usableCost, 300);
  assert.equal((await getStock()).supplies.find(({ id }) => id === 'clamshell')?.quantity, 0);
});

test('run again it repeats nothing, and what someone changed since stays as they left it', async () => {
  await saveCosts({ action: 'receta', id: 'roll:salmón', lines: [{ ref: 'item:salmon', quantity: 95 }] }, 'alejo', NOW);
  const { loaded, kept } = await loadCostsFile(FILE, 'carga', NOW);
  assert.deepEqual(loaded, { insumos: 0, precios: 0, pesadas: 0, preparaciones: 0, recetas: 0 });
  assert.deepEqual(kept, ['Arroz de sushi', 'Relleno', 'Salmón · Crudo', 'Roll Salmón']);
  const costs = await getCosts(NOW);
  assert.equal(costs.items.find(({ id }) => id === 'salmon')?.prices.length, 1);
  assert.equal(costs.items.find(({ id }) => id === 'arroz')?.weighings.length, 1);
  assert.deepEqual(costs.recipes.find(({ id }) => id === 'roll:salmón')?.lines, [{ ref: 'item:salmon', quantity: 95 }]);
});

test('what is wrong in the file is named, and the next run goes on from there', async () => {
  const price = { kind: 'compra', day: '2027-01-02', quantity: 10, total: 100 } as const;
  await assert.rejects(loadCostsFile({ precios: [{ ...price, insumo: 'Nada' }] }, 'carga', NOW), /No existe "Nada"/);
  await assert.rejects(loadCostsFile({ precios: [{ ...price, insumo: 'palta', day: '2027-01-03' }] }, 'carga', NOW), /palta.*La fecha no puede ser de más adelante/);
  await assert.rejects(loadCostsFile({ recetas: { 'sb-nada': { salmon: 1 } } }, 'carga', NOW), /No existe la receta "sb-nada"/);
  const fixed = await loadCostsFile({ precios: [{ ...price, insumo: 'palta' }] }, 'carga', NOW);
  assert.equal(fixed.loaded.precios, 1);
});
