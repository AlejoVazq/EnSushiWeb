import { getBuildItemById, getProductById } from '@/data/menu';
import type { DiscountSection, ManualOrderLine, OrderLineSnapshot } from '@/types/pedidos';

/**
 * What a client spends on each part of the menu, from their orders' lines: each line's subtotal goes to its tab (a
 * box is split between its rolls and its nigiris by price). Lines typed by hand don't count, nor orders saved before
 * the lines were kept as menu references (`items` null).
 */

export type SectionSpend = Partial<Record<DiscountSection, number>>;

const add = (spend: SectionSpend, section: DiscountSection, amount: number) => {
  if (amount > 0) spend[section] = (spend[section] ?? 0) + amount;
};

/** Adds one order to `spend` (its `items` and `lines` go in the same order) */
export const addOrderSpend = (spend: SectionSpend, items: readonly ManualOrderLine[] | null, lines: readonly OrderLineSnapshot[]) => {
  if (!items) return;
  items.forEach((item, index) => {
    const subtotal = lines[index]?.subtotal ?? 0;
    switch (item.kind) {
      case 'product': {
        const product = getProductById(item.productId);
        if (!product) return;
        add(spend, product.categoryId === 'arma-tu-combo' ? 'rolls' : product.categoryId, subtotal);
        return;
      }
      case 'extra': {
        const extra = getBuildItemById(item.itemId);
        if (extra) add(spend, extra.group, subtotal);
        return;
      }
      case 'box': {
        const parts: Partial<Record<DiscountSection, number>> = {};
        for (const [itemId, steps] of Object.entries(item.steps)) {
          const boxItem = getBuildItemById(itemId);
          if (boxItem) parts[boxItem.group] = (parts[boxItem.group] ?? 0) + boxItem.price * steps;
        }
        const listed = Object.values(parts).reduce((sum, value) => sum + value, 0);
        if (listed === 0) return;
        // The line's real subtotal, split in the same proportions (a discount or a price change since stays right)
        for (const [section, value] of Object.entries(parts) as [DiscountSection, number][]) {
          add(spend, section, Math.round((subtotal * value) / listed));
        }
        return;
      }
      case 'custom':
        return;
    }
  });
};

/** The part of the menu with the most spend; null when there's none */
export const favoriteOf = (spend: SectionSpend): DiscountSection | null => {
  let best: DiscountSection | null = null;
  for (const [section, amount] of Object.entries(spend) as [DiscountSection, number][]) {
    if (best === null || amount > (spend[best] ?? 0)) best = section;
  }
  return best;
};
