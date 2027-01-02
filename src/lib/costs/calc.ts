import type {
  CostForm,
  CostMissing,
  CostPart,
  CostPrice,
  CostProduct,
  CostRecipeGroup,
  CostRecipeLine,
  CostUnit,
  CostWeighing,
  DiscountSection,
  PackagingLine,
} from '@/types/pedidos';
import { SUPPLIES } from '@/types/pedidos';

import { formatNumber, formatQuantity } from './quantity';

/**
 * The costs, worked out with no database and no clock. Everything is in pesos per g, ml or unit. Something missing
 * gives `cost: null` and says what it is: a cost that is too low would be worse than none.
 */

/** Weighings that count: the last ones (the supplier and who cuts it change) */
const LAST_WEIGHINGS = 5;
/** Menu prices go in steps of $ 500 */
const PRICE_STEP = 500;

/** An ingredient or a packaging supply, ready to be used in a recipe */
export interface BookItem {
  id: string;
  name: string;
  unit: CostUnit;
  usableCost: number | null;
  toWeigh: boolean;
}

export interface BookRecipe {
  id: string;
  name: string;
  group: CostRecipeGroup;
  unit: CostUnit;
  /** What `lines` make, in `unit`; 0 = not loaded yet */
  makes: number;
  lines: readonly CostRecipeLine[];
  /** Without lines it costs nothing (a sauce bought already in its blister) */
  optional: boolean;
}

export type BookRecipes = ReadonlyMap<string, BookRecipe>;

export interface CostBook {
  items: ReadonlyMap<string, BookItem>;
  recipes: BookRecipes;
}

/** Something on the menu: the recipes one unit takes and what it's packed in */
export interface CatalogProduct {
  id: string;
  name: string;
  section: DiscountSection;
  price: number;
  onSale: boolean;
  takes: readonly CostRecipeLine[];
  packaging: readonly PackagingLine[];
}

export interface Costed {
  cost: number | null;
  missing: CostMissing[];
  unweighed: string[];
}

// ─── Prices and weighings ───────────────────────────────────────────────────

/** `prices` come latest first: of the same day, the first one wins */
const latest = (prices: readonly CostPrice[], kind: CostPrice['kind']): CostPrice | null =>
  prices.filter((price) => price.kind === kind).reduce<CostPrice | null>((best, price) => (best && best.day >= price.day ? best : price), null);

/** The price the costs use: the last purchase, or the last one asked for if it was never bought */
export const currentPrice = (prices: readonly CostPrice[]): CostPrice | null => latest(prices, 'compra') ?? latest(prices, 'precio');

/** What ends up used of what came, over the last weighings together (latest first); null without any */
export const shareOf = (weighings: readonly Pick<CostWeighing, 'steps'>[]): number | null => {
  const counted = weighings.slice(0, LAST_WEIGHINGS);
  const first = counted.reduce((sum, weighing) => sum + (weighing.steps[0]?.quantity ?? 0), 0);
  const last = counted.reduce((sum, weighing) => sum + (weighing.steps.at(-1)?.quantity ?? 0), 0);
  return first > 0 && last > 0 ? last / first : null;
};

/** Days a purchase lasts at the pace of the last weeks, rounded down; null when nothing uses it */
export const lastsDaysOf = (quantity: number, share: number, weeklyUse: number | null): number | null =>
  weeklyUse ? Math.floor(((quantity * share) / weeklyUse) * 7) : null;

/** Every way this ingredient was bought, priced or weighed, cheapest usable first; the ones without a price go last */
export const formsOf = (
  prices: readonly CostPrice[],
  weighings: readonly CostWeighing[],
  references: Readonly<Record<string, number>>,
  weeklyUse: number | null,
): CostForm[] => {
  const names = [...new Set([...prices, ...weighings].map((entry) => entry.form))];
  const forms = names.map((form): CostForm => {
    const price = currentPrice(prices.filter((candidate) => candidate.form === form));
    const own = weighings.filter((candidate) => candidate.form === form);
    const weighed = shareOf(own);
    const reference = references[form] ?? null;
    const share = weighed ?? reference ?? 1;
    const unitPrice = price ? price.total / price.quantity : null;
    return {
      form,
      price,
      unitPrice,
      share,
      shareFrom: weighed !== null ? 'pesadas' : reference !== null ? 'referencia' : 'nada',
      weighings: own.length,
      usableCost: unitPrice === null ? null : unitPrice / share,
      worthBelow: null,
      lastsDays: price ? lastsDaysOf(price.quantity, share, weeklyUse) : null,
    };
  });
  return forms
    .map((form) => {
      const others = forms.flatMap((other) => (other !== form && other.usableCost !== null ? [other.usableCost] : []));
      return { ...form, worthBelow: others.length > 0 ? Math.min(...others) * form.share : null };
    })
    .sort((a, b) => (a.usableCost ?? Infinity) - (b.usableCost ?? Infinity));
};

/**
 * True for what loses weight (`losesWeight`) until it's weighed here in the form in use. A published share of 1 means
 * there's nothing to weigh: a can goes by its drained weight
 */
export const needsWeighing = (losesWeight: boolean, form: Pick<CostForm, 'share' | 'shareFrom'> | undefined): boolean =>
  losesWeight && form?.shareFrom !== 'pesadas' && !(form?.shareFrom === 'referencia' && form.share === 1);

/** Whole % the price per unit went up (+) or down (−) since the purchase before, same form; null with fewer than two */
export const changeOf = (prices: readonly CostPrice[]): number | null => {
  const last = latest(prices, 'compra');
  if (!last) return null;
  const before = latest(
    prices.filter((price) => price !== last && price.form === last.form),
    'compra',
  );
  if (!before) return null;
  return Math.round(((last.total / last.quantity) / (before.total / before.quantity) - 1) * 100);
};

// ─── Recipes ────────────────────────────────────────────────────────────────

const uniqueMissing = (values: readonly CostMissing[]): CostMissing[] => [...new Map(values.map((value) => [value.ref, value])).values()];

const isItem = (ref: string): boolean => ref.startsWith('item:');
const itemIdOf = (ref: string): string => ref.slice('item:'.length);

/** What one line costs. `path` stops a preparation that ends up inside itself */
export const lineCost = ({ ref, quantity }: CostRecipeLine, book: CostBook, path: readonly string[] = []): Costed => {
  const without = (kind: CostMissing['kind'], name: string): Costed => ({ cost: null, missing: [{ kind, ref, name }], unweighed: [] });
  if (isItem(ref)) {
    const item = book.items.get(itemIdOf(ref));
    if (!item) return without('precio', 'un insumo que ya no está');
    if (item.usableCost === null) return without('precio', item.name);
    return { cost: item.usableCost * quantity, missing: [], unweighed: item.toWeigh ? [item.name] : [] };
  }
  const recipe = book.recipes.get(ref);
  if (!recipe) return without('receta', 'una receta que ya no está');
  if (recipe.optional && recipe.lines.length === 0) return { cost: 0, missing: [], unweighed: [] };
  if (recipe.lines.length === 0 || recipe.makes <= 0 || path.includes(ref)) return without('receta', recipe.name);
  const batch = costOf(recipe.lines, book, [...path, ref]);
  return { ...batch, cost: batch.cost === null ? null : (batch.cost / recipe.makes) * quantity };
};

/** What these lines cost together; null if anything is missing, with everything that is */
export const costOf = (lines: readonly CostRecipeLine[], book: CostBook, path: readonly string[] = []): Costed => {
  const parts = lines.map((line) => lineCost(line, book, path));
  return {
    cost: parts.reduce<number | null>((sum, part) => (sum === null || part.cost === null ? null : sum + part.cost), 0),
    missing: uniqueMissing(parts.flatMap((part) => part.missing)),
    unweighed: [...new Set(parts.flatMap((part) => part.unweighed))],
  };
};

/** True if saving `lines` as the preparation `id` would put it inside itself */
export const isCircular = (id: string, lines: readonly CostRecipeLine[], recipes: ReadonlyMap<string, Pick<BookRecipe, 'lines'>>): boolean => {
  const seen = new Set<string>();
  const reaches = (current: readonly CostRecipeLine[]): boolean =>
    current.some(({ ref }) => {
      if (ref === id) return true;
      if (isItem(ref) || seen.has(ref)) return false;
      seen.add(ref);
      return reaches(recipes.get(ref)?.lines ?? []);
    });
  return reaches(lines);
};

/** Ingredients (usable g, ml or units, by item id) inside `quantity` of a recipe, through its preparations */
export const ingredientsOf = (ref: string, quantity: number, recipes: BookRecipes, path: readonly string[] = []): Map<string, number> => {
  const total = new Map<string, number>();
  if (isItem(ref)) return total.set(itemIdOf(ref), quantity);
  const recipe = recipes.get(ref);
  if (!recipe || recipe.makes <= 0 || path.includes(ref)) return total;
  for (const line of recipe.lines) {
    for (const [id, used] of ingredientsOf(line.ref, (line.quantity / recipe.makes) * quantity, recipes, [...path, ref])) {
      total.set(id, (total.get(id) ?? 0) + used);
    }
  }
  return total;
};

/** Usable g, ml or units of each ingredient a week, from what sold in `days` */
export const weeklyUseOf = (
  products: readonly Pick<CatalogProduct, 'id' | 'takes'>[],
  sold: ReadonlyMap<string, number>,
  recipes: BookRecipes,
  days: number,
): Map<string, number> => {
  const total = new Map<string, number>();
  for (const product of products) {
    const units = sold.get(product.id) ?? 0;
    if (units === 0) continue;
    for (const take of product.takes) {
      for (const [id, used] of ingredientsOf(take.ref, (take.quantity * units * 7) / days, recipes)) total.set(id, (total.get(id) ?? 0) + used);
    }
  }
  return total;
};

// ─── Products ───────────────────────────────────────────────────────────────

/** The price for the cost to be `goal` % of it, rounded up to $ 500. `goal` is a whole number: 0.35 would round wrong */
export const goalPriceOf = (cost: number, goal: number): number => Math.ceil((Math.round(cost) * 100) / (goal * PRICE_STEP)) * PRICE_STEP;

/** "1 caja grande · 2 soja · 2 palitos · 1 FM9", as the app writes it everywhere */
const packagingDetail = (lines: readonly PackagingLine[]): string =>
  lines.map(({ supply, quantity }) => `${quantity} ${SUPPLIES.find((candidate) => candidate.id === supply)?.short ?? supply}`).join(' · ');

const partOf = (line: CostRecipeLine, book: CostBook): CostPart => {
  const { cost } = lineCost(line, book);
  const source = isItem(line.ref) ? book.items.get(itemIdOf(line.ref)) : book.recipes.get(line.ref);
  const isRoll = source !== undefined && 'group' in source && source.group === 'rolls';
  const detail = isRoll ? `${formatNumber(line.quantity, 2)} ${line.quantity === 1 ? 'roll' : 'rolls'}` : formatQuantity(line.quantity, source?.unit ?? 'u');
  return { name: source?.name ?? 'Ya no está', detail, cost };
};

/** A product's cost with its breakdown: what goes in it (its ingredients, or its rolls and sauces) and its packaging */
export const costProduct = (product: CatalogProduct, book: CostBook, goal: number, sold: number): CostProduct => {
  const food = costOf(product.takes, book);
  const packaging = costOf(
    product.packaging.map(({ supply, quantity }) => ({ ref: `item:${supply}`, quantity })),
    book,
  );
  const cost = food.cost === null || packaging.cost === null ? null : food.cost + packaging.cost;
  const share = cost === null || product.price <= 0 ? null : Math.round((cost / product.price) * 100);

  // A burger shows its ingredients; a combo, its rolls
  const [only, ...rest] = product.takes;
  const own = only && rest.length === 0 ? book.recipes.get(only.ref) : undefined;
  const lines =
    only && own && own.lines.length > 0 && own.makes > 0
      ? own.lines.map((line) => ({ ref: line.ref, quantity: (line.quantity / own.makes) * only.quantity }))
      : product.takes.filter((take) => book.recipes.get(take.ref)?.optional !== true || (book.recipes.get(take.ref)?.lines.length ?? 0) > 0);

  return {
    id: product.id,
    name: product.name,
    section: product.section,
    price: product.price,
    onSale: product.onSale,
    food: food.cost,
    packaging: packaging.cost,
    cost,
    margin: cost === null ? null : product.price - cost,
    share,
    goalPrice: cost !== null && share !== null && share > goal ? goalPriceOf(cost, goal) : null,
    parts: [
      ...lines.map((line) => partOf(line, book)),
      ...(product.packaging.length > 0 ? [{ name: 'Empaque', detail: packagingDetail(product.packaging), cost: packaging.cost }] : []),
    ],
    missing: uniqueMissing([...food.missing, ...packaging.missing]),
    unweighed: food.unweighed,
    sold,
  };
};
