import { COMBO_ROLLS } from '@/config/prep';
import { BUILD_ITEMS, PRODUCTS, getBuildItemById, getProductById } from '@/data/menu';
import { getLineId } from '@/lib/cartItems';
import type { SizedProduct } from '@/types';
import type { ManualOrderLine, OrderLineSnapshot, PrepCombo, PrepRoll } from '@/types/pedidos';

/**
 * From an order to what the kitchen makes ahead: sushiburgers by variety, and "sushi units" (a combo, a box or a
 * line typed by hand) with their pieces by kind of roll. Nothing here reads the database.
 */

/** A saved order, as the calculation needs it */
export interface PrepOrder {
  /** Night it belongs to, "YYYY-MM-DD" in the shop's time zone */
  day: string;
  /** Minutes since midnight when it was loaded (shop's time zone) */
  minutes: number;
  /** Confirmed time it leaves, "HH:MM"; null if none */
  eta: string | null;
  /** null for orders saved before their lines were kept as menu references: those are read from `lines` */
  items: readonly ManualOrderLine[] | null;
  lines: readonly OrderLineSnapshot[];
}

/** A combo, a box or a sushi line typed by hand: what it takes from each kind of roll */
export interface SushiUnit {
  /** The combo's product id, "box" (Arma tu combo) or "custom" */
  source: string;
  /** Pieces by `rollId` */
  pieces: Readonly<Record<string, number>>;
  /** Pieces of a "mix" that doesn't say which rolls: they follow the usual mix of rolls */
  mixPieces: number;
}

export interface OrderUnits {
  /** Burgers by variety (`getLineId`: "sb-salmon#crudo") */
  burgers: Map<string, number>;
  sushi: SushiUnit[];
}

/** "Salmón " and "salmón" are the same roll, whichever combo it's in */
export const rollId = (name: string): string => `roll:${name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-AR')}`;

const normalized = (text: string): string =>
  text
    .toLocaleLowerCase('es-AR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

// ─── What each combo brings ─────────────────────────────────────────────────

const menuCombos = (): SizedProduct[] =>
  PRODUCTS.filter((product): product is SizedProduct => product.type === 'sized' && product.categoryId === 'combos');

/** Pieces of each size split as evenly as whole pieces allow */
const splitEvenly = (names: readonly string[], sizes: readonly number[]): PrepRoll[] =>
  names.map((name, index) => ({
    name,
    counts: Object.fromEntries(
      sizes.map((size) => [String(size), Math.floor(size / names.length) + (index < size % names.length ? 1 : 0)]),
    ),
  }));

/** The menu's combos with the rolls the owner loaded; the ones not loaded, split evenly between what they bring */
export const buildCombos = (saved: Readonly<Record<string, PrepRoll[]>>): PrepCombo[] =>
  menuCombos().map((product) => {
    const sizes = product.variants.map((variant) => variant.pieces);
    const names = COMBO_ROLLS[product.id] ?? [product.name.replace(/^Combo /, '')];
    return { id: product.id, name: product.name, sizes, rolls: saved[product.id] ?? splitEvenly(names, sizes) };
  });

/** Every kind of roll the shop makes: the combos' ones, then Arma tu combo's */
export const knownRolls = (combos: readonly PrepCombo[]): Map<string, string> => {
  const rolls = new Map<string, string>();
  for (const combo of combos) for (const roll of combo.rolls) if (!rolls.has(rollId(roll.name))) rolls.set(rollId(roll.name), roll.name);
  for (const item of BUILD_ITEMS) if (item.group === 'rolls' && !rolls.has(rollId(item.name))) rolls.set(rollId(item.name), item.name);
  return rolls;
};

// ─── Reading lines ──────────────────────────────────────────────────────────

/** A line kept only as text ("Combo Kanituna · 25 piezas", "SushiBurger Salmón · Crudo") as a menu reference */
export const readLine = (line: OrderLineSnapshot): ManualOrderLine | null => {
  const [name = '', choice = ''] = line.name.split(' · ');
  const product = PRODUCTS.find((candidate) => candidate.name === name);
  if (product?.type === 'sized') {
    const pieces = Number.parseInt(choice, 10);
    return Number.isNaN(pieces) ? null : { kind: 'product', productId: product.id, pieces, quantity: line.quantity };
  }
  if (product) {
    const optionId = product.option?.values.find((value) => value.label === choice)?.id;
    return { kind: 'product', productId: product.id, ...(optionId && { optionId }), quantity: line.quantity };
  }
  // A box: "New York 10, Midori 5"
  if (!name.startsWith('Arma tu combo')) return null;
  const steps: Record<string, number> = {};
  for (const [, item = '', units = '0'] of (line.detail ?? '').matchAll(/([^,]+?) (\d+)(?:, |$)/g)) {
    const match = BUILD_ITEMS.find((candidate) => candidate.name === item.trim());
    if (match) steps[match.id] = Number(units) / match.step;
  }
  return Object.keys(steps).length > 0 ? { kind: 'box', size: '', steps, quantity: line.quantity } : null;
};

/** "Mix 40 piezas", "24p mix", "15 p de kanikama, atun y langostino": its pieces, and the rolls it names (if any) */
const readCustomSushi = (name: string, detail: string | null, rolls: ReadonlyMap<string, string>): SushiUnit | null => {
  const text = normalized(`${name} ${detail ?? ''}`);
  const match = text.match(/(\d{1,3})\s*(?:p\b|pz|pzas|piezas)/) ?? text.match(/\b(?:p|piezas)\s*(\d{1,3})\b/);
  const pieces = match ? Number(match[1]) : 0;
  if (pieces < 5 || pieces > 200) return null;
  // "langostinos" names the roll "Langostino"; one word of the roll's name is enough ("kanikama", "atún")
  const named = [...rolls].filter(([, rollName]) =>
    normalized(rollName)
      .split(/\s+/)
      .some((word) => word.length >= 4 && text.includes(word.replace(/s$/, ''))),
  );
  if (named.length === 0) return { source: 'custom', pieces: {}, mixPieces: pieces };
  return { source: 'custom', pieces: Object.fromEntries(named.map(([id]) => [id, pieces / named.length])), mixPieces: 0 };
};

const sushiOfCombo = (combo: PrepCombo, pieces: number): SushiUnit => {
  // A size that's no longer sold (25) goes by the closest one, in proportion
  const size = combo.sizes.reduce((best, candidate) => (Math.abs(candidate - pieces) < Math.abs(best - pieces) ? candidate : best));
  const counts: Record<string, number> = {};
  for (const roll of combo.rolls) {
    const share = (roll.counts[String(size)] ?? 0) / size;
    if (share > 0) counts[rollId(roll.name)] = (counts[rollId(roll.name)] ?? 0) + share * pieces;
  }
  return { source: combo.id, pieces: counts, mixPieces: 0 };
};

const add = (quantities: Map<string, number>, id: string, quantity: number) => quantities.set(id, (quantities.get(id) ?? 0) + quantity);

/** What an order takes: burgers and sushi units (a line with quantity 2 is two units) */
export const unitsOfOrder = (
  order: Pick<PrepOrder, 'items' | 'lines'>,
  combos: ReadonlyMap<string, PrepCombo>,
  rolls: ReadonlyMap<string, string>,
): OrderUnits => {
  const units: OrderUnits = { burgers: new Map(), sushi: [] };
  order.lines.forEach((line, index) => {
    const saved = order.items?.[index];
    // Lines typed by hand may still be a menu item written in full ("SushiBurger Salmón · Cocido")
    const item = saved && saved.kind !== 'custom' ? saved : readLine(line);
    const quantity = Math.max(0, Math.round(item?.quantity ?? line.quantity));
    if (!item) {
      const custom = readCustomSushi(line.name, line.detail, rolls);
      for (let copy = 0; custom && copy < quantity; copy++) units.sushi.push(custom);
      return;
    }
    if (item.kind === 'box') {
      const pieces: Record<string, number> = {};
      for (const [itemId, steps] of Object.entries(item.steps)) {
        const build = getBuildItemById(itemId);
        if (build?.group === 'rolls') pieces[rollId(build.name)] = (pieces[rollId(build.name)] ?? 0) + build.step * steps;
      }
      if (Object.keys(pieces).length === 0) return;
      for (let copy = 0; copy < quantity; copy++) units.sushi.push({ source: 'box', pieces, mixPieces: 0 });
      return;
    }
    if (item.kind !== 'product') return;
    if (getProductById(item.productId)?.categoryId === 'sushiburgers') {
      add(units.burgers, getLineId(item.productId, { optionId: item.optionId }), quantity);
      return;
    }
    const combo = combos.get(item.productId);
    if (!combo || !item.pieces) return;
    const unit = sushiOfCombo(combo, item.pieces);
    for (let copy = 0; copy < quantity; copy++) units.sushi.push(unit);
  });
  return units;
};

/** The sushiburgers on the menu that night, by variety: id → name ("Salmón · Crudo") and the product they belong to */
export const burgerVarieties = (weekday: number): { id: string; name: string; productId: string }[] =>
  PRODUCTS.flatMap((product) => {
    if (product.type !== 'standard' || product.categoryId !== 'sushiburgers' || !product.available) return [];
    if (product.availableDays && !(product.availableDays as readonly number[]).includes(weekday)) return [];
    const name = product.name.replace(/^SushiBurger /, '');
    const choices = product.option?.values.map((value) => ({ id: getLineId(product.id, { optionId: value.id }), name: `${name} · ${value.label}` }));
    return (choices ?? [{ id: product.id, name }]).map((choice) => ({ ...choice, productId: product.id }));
  });

/** "sb-salmon#crudo" → "sb-salmon" */
export const productOfVariety = (id: string): string => id.split('#')[0] ?? id;
