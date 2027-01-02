import { RECIPE_SUGGESTIONS, ROLL_BASE } from '@/config/costs';
import { BUILD_ITEMS, PRODUCTS, isCategoryOpen } from '@/data/menu';
import { getLineId } from '@/lib/cartItems';
import { computePackaging } from '@/lib/packaging';
import { knownRolls, rollId } from '@/lib/prep/units';
import { SUPPLIES, type CostRecipeGroup, type CostRecipeLine, type ManualOrderLine, type PackagingLine, type PrepCombo, type SupplyId } from '@/types/pedidos';

import type { CatalogProduct } from './calc';

/**
 * What has a recipe and what is sold, out of the menu (`src/data/menu.ts`): nothing is listed by hand here. Rolls go
 * by the whole roll, as the kitchen makes them; what each combo brings comes from Adelantar → Combos.
 */

export interface CatalogRecipe {
  /** What it makes: "sb-salmon#crudo", "roll:salmón", "nigiri-salmon", "fill:soja" */
  id: string;
  name: string;
  group: CostRecipeGroup;
  makesLabel: string;
  optional: boolean;
  suggested: readonly string[];
}

/** Supplies with something inside that the shop may fill itself; without a recipe, they're bought already filled */
const FILLED: readonly SupplyId[] = ['soja', 'teriyaki', 'buenos-aires', 'wasabi'];

const fillId = (supply: SupplyId): string => `fill:${supply}`;

const packagingOf = (line: ManualOrderLine): PackagingLine[] => computePackaging([line]) ?? [];

/** What goes inside the sauces a product is packed with */
const fillsOf = (packaging: readonly PackagingLine[]): CostRecipeLine[] =>
  packaging.flatMap(({ supply, quantity }) => (FILLED.includes(supply) ? [{ ref: fillId(supply), quantity }] : []));

/** Every variety of burger, whatever the weekday */
const burgers = () =>
  PRODUCTS.flatMap((product) => {
    if (product.type !== 'standard' || product.categoryId !== 'sushiburgers') return [];
    const name = product.name.replace(/^SushiBurger /, '');
    const choices = product.option?.values.map((value) => ({ optionId: value.id, name: `${name} · ${value.label}` })) ?? [{ optionId: undefined, name }];
    return choices.map((choice) => ({ ...choice, id: getLineId(product.id, { optionId: choice.optionId }), product }));
  });

const nigiris = () => BUILD_ITEMS.filter((item) => item.group === 'nigiris');

export const catalogRecipes = (combos: readonly PrepCombo[], piecesPerRoll: number): CatalogRecipe[] => {
  const recipe = (id: string, name: string, group: CostRecipeGroup, makesLabel: string, optional = false): CatalogRecipe => ({
    id,
    name,
    group,
    makesLabel,
    optional,
    suggested: RECIPE_SUGGESTIONS[id] ?? (group === 'rolls' ? ROLL_BASE : []),
  });
  return [
    ...burgers().map(({ id, name }) => recipe(id, name, 'sushiburgers', '1 sushiburger')),
    ...[...knownRolls(combos)].map(([id, name]) => recipe(id, `Roll ${name}`, 'rolls', `1 roll entero (${piecesPerRoll} piezas)`)),
    ...nigiris().map(({ id, name }) => recipe(id, name, 'nigiris', '1 nigiri')),
    ...FILLED.map((supply) => recipe(fillId(supply), SUPPLIES.find(({ id }) => id === supply)?.name ?? supply, 'salsas', '1 blister', true)),
  ];
};

/** What's sold, each size and option on its own. The packaging is the one it takes if it's the whole order, bag included */
export const catalogProducts = (combos: readonly PrepCombo[], piecesPerRoll: number): CatalogProduct[] => [
  ...burgers().map(({ id, name, optionId, product }): CatalogProduct => ({
    id,
    name,
    section: 'sushiburgers',
    price: product.price,
    onSale: product.available,
    takes: [{ ref: id, quantity: 1 }],
    packaging: packagingOf({ kind: 'product', productId: product.id, ...(optionId && { optionId }), quantity: 1 }),
  })),
  ...combos.flatMap((combo) => {
    const product = PRODUCTS.find((candidate) => candidate.id === combo.id);
    if (product?.type !== 'sized') return [];
    return product.variants.map((variant): CatalogProduct => {
      const packaging = packagingOf({ kind: 'product', productId: product.id, pieces: variant.pieces, quantity: 1 });
      const rolls = combo.rolls.flatMap((roll) => {
        const pieces = roll.counts[String(variant.pieces)] ?? 0;
        return pieces > 0 ? [{ ref: rollId(roll.name), quantity: pieces / piecesPerRoll }] : [];
      });
      return {
        id: getLineId(product.id, { pieces: variant.pieces }),
        name: `${product.name} · ${variant.pieces} piezas`,
        section: 'combos',
        price: variant.price,
        onSale: product.available,
        takes: [...rolls, ...fillsOf(packaging)],
        packaging,
      };
    });
  }),
  ...PRODUCTS.flatMap((product): CatalogProduct[] => {
    if (product.type !== 'standard' || product.categoryId !== 'salsas') return [];
    const packaging = packagingOf({ kind: 'product', productId: product.id, quantity: 1 });
    return [
      { id: product.id, name: product.name, section: 'salsas', price: product.price, onSale: product.available, takes: fillsOf(packaging), packaging },
    ];
  }),
  // Arma tu combo is sold by 5 pieces and by nigiri; its box goes apart
  ...BUILD_ITEMS.flatMap((item): CatalogProduct[] => {
    if (item.group !== 'rolls') return [];
    const takes = [{ ref: rollId(item.name), quantity: item.step / piecesPerRoll }];
    return [
      { id: item.id, name: `${item.name} · ${item.step} piezas`, section: 'rolls', price: item.price, onSale: isCategoryOpen('arma-tu-combo'), takes, packaging: [] },
    ];
  }),
  ...nigiris().map((item): CatalogProduct => ({
    id: item.id,
    name: item.name,
    section: 'nigiris',
    price: item.price,
    onSale: isCategoryOpen('arma-tu-combo'),
    takes: [{ ref: item.id, quantity: 1 }],
    packaging: [],
  })),
];
