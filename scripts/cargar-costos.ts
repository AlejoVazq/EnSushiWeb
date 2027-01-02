/**
 * npm run cargar-costos -- docs/privado/costos-iniciales.json
 *
 * The first load of Costos, from a private file (format: `CostsFile` in scripts/lib/costsFile.ts). Run again, it adds only
 * what's missing and never touches a recipe someone already loaded. Then it prints what each product costs.
 *
 * Database: DATABASE_URL, or the development one (`PGLITE_DIR`; stop `npm run dev` first). With `-` it reads the file from
 * the standard input, so nothing private stays on the server.
 */
import { readFileSync } from 'node:fs';

import { loadCostsFile, type CostsFile } from './lib/costsFile';

const path = process.argv[2];
if (!path) {
  console.error('Falta el archivo, por ejemplo: npm run cargar-costos -- docs/privado/costos-iniciales.json');
  process.exit(2);
}

const money = (value: number | null): string => `$ ${Math.round(value ?? 0).toLocaleString('es-AR')}`.padStart(10);

try {
  const file = JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8')) as CostsFile;
  const { loaded, kept, costs } = await loadCostsFile(file, 'carga inicial', new Date());
  console.log(`Cargado: ${Object.entries(loaded).map(([what, count]) => `${count} ${what}`).join(', ')}.`);
  if (kept.length > 0) console.log(`Ya tenían receta, quedan como estaban: ${kept.join(', ')}.`);
  console.log('');
  for (const product of costs.products.filter(({ onSale }) => onSale)) {
    const result =
      product.cost === null
        ? `falta ${product.missing.map(({ name }) => name).join(', ')}`
        : `cuesta ${money(product.cost)}   deja ${money(product.margin)}   ${product.share} %`;
    console.log(`${product.name.padEnd(30)} ${money(product.price)}   ${result}`);
  }
  process.exit(0);
} catch (error) {
  console.error(`${error instanceof Error ? error.message : String(error)}\nLo anterior quedó cargado: corregí el archivo y volvé a correrlo.`);
  process.exit(1);
}
