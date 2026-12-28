import { getProductById } from '@/data/menu';
import { SUPPLIES, type ManualOrderLine, type PackagingLine, type SupplyId } from '@/types/pedidos';

/**
 * What an order is packed in, so it goes out the same every time (and the stock knows what left):
 * - combos: 15 pieces → caja chica, 24 → caja grande, 40 → grande + chica; with the soja and palitos each size includes;
 * - Arma tu combo: its box (chica with 1 soja + 1 palitos, grande with 2 + 2);
 * - each sushiburger: a clamshell, a box of nachos and a guacamole;
 * - sauces and palitos bought apart: one each;
 * - bags: sushi (cold) and burgers (hot) never share one. Sushi: up to 4 cajas chicas and no grande go in an FM8;
 *   otherwise an FM9 takes 10 "places" (a grande is 2, a chica 1), and what's left goes in another bag. Burgers: up
 *   to 3 in an FM8, up to 5 in an FM9, more in another bag.
 * Acompañamientos (not defined yet) and lines typed by hand take nothing.
 */

const BOX_INCLUDES = { chica: 1, grande: 2 } as const;

const SAUCES: Record<string, SupplyId> = {
  'salsa-soja': 'soja',
  'salsa-teriyaki': 'teriyaki',
  'salsa-buenos-aires': 'buenos-aires',
  wasabi: 'wasabi',
  palitos: 'palitos',
};

const FM8_CHICAS = 4;
const FM9_PLACES = 10;
const GRANDE_PLACES = 2;
const FM8_BURGERS = 3;
const FM9_BURGERS = 5;

/** Bags for the sushi boxes */
const sushiBags = (grandes: number, chicas: number): { fm8: number; fm9: number } => {
  let fm8 = 0;
  let fm9 = 0;
  let g = grandes;
  let c = chicas;
  while (g > 0 || c > 0) {
    if (g === 0 && c <= FM8_CHICAS) {
      fm8 += 1;
      break;
    }
    fm9 += 1;
    const takenG = Math.min(g, FM9_PLACES / GRANDE_PLACES);
    g -= takenG;
    c -= Math.min(c, FM9_PLACES - takenG * GRANDE_PLACES);
  }
  return { fm8, fm9 };
};

/** Bags for the burgers (with their nachos and guacamole) */
const burgerBags = (burgers: number): { fm8: number; fm9: number } => {
  let fm8 = 0;
  let fm9 = 0;
  let left = burgers;
  while (left > 0) {
    if (left <= FM8_BURGERS) {
      fm8 += 1;
      break;
    }
    fm9 += 1;
    left -= Math.min(left, FM9_BURGERS);
  }
  return { fm8, fm9 };
};

/** The order's packaging, in SUPPLIES' order; null when its lines aren't known as menu references */
export const computePackaging = (items: readonly ManualOrderLine[] | null): PackagingLine[] | null => {
  if (!items) return null;
  const count: Partial<Record<SupplyId, number>> = {};
  const add = (supply: SupplyId, quantity: number) => {
    if (quantity > 0) count[supply] = (count[supply] ?? 0) + quantity;
  };
  let burgers = 0;

  for (const line of items) {
    const quantity = line.quantity;
    if (line.kind === 'box') {
      const size = line.size === 'grande' ? 'grande' : 'chica';
      add(size === 'grande' ? 'caja-grande' : 'caja-chica', quantity);
      add('soja', BOX_INCLUDES[size] * quantity);
      add('palitos', BOX_INCLUDES[size] * quantity);
      continue;
    }
    if (line.kind !== 'product') continue;
    const product = getProductById(line.productId);
    if (!product) continue;
    if (product.categoryId === 'sushiburgers') {
      burgers += quantity;
      continue;
    }
    if (product.categoryId === 'salsas') {
      const sauce = SAUCES[product.id];
      if (sauce) add(sauce, quantity);
      continue;
    }
    if (product.type === 'sized') {
      const variant = product.variants.find((candidate) => candidate.pieces === line.pieces);
      if (!variant) continue;
      if (variant.pieces > 30) {
        add('caja-grande', quantity);
        add('caja-chica', quantity);
      } else add(variant.pieces > 15 ? 'caja-grande' : 'caja-chica', quantity);
      add('soja', (variant.includes?.salsas ?? 0) * quantity);
      add('palitos', (variant.includes?.palitos ?? 0) * quantity);
    }
  }

  add('clamshell', burgers);
  add('caja-nachos', burgers);
  add('guacamole', burgers);
  const sushi = sushiBags(count['caja-grande'] ?? 0, count['caja-chica'] ?? 0);
  const hot = burgerBags(burgers);
  add('fm8', sushi.fm8 + hot.fm8);
  add('fm9', sushi.fm9 + hot.fm9);

  return SUPPLIES.flatMap((supply) => (count[supply.id] ? [{ supply: supply.id, quantity: count[supply.id] ?? 0 }] : []));
};
