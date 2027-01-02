import { getLineId } from '@/lib/cartItems';
import { readLine, type PrepOrder } from '@/lib/prep/units';

export interface Sold {
  /** Units by `CatalogProduct.id`; a box counts as the 5-piece steps and nigiris inside it */
  units: Map<string, number>;
  /** Units that aren't on the menu: typed by hand ("Mix 40 piezas"), or a size no longer sold */
  unmatched: number;
}

export const soldUnits = (orders: readonly Pick<PrepOrder, 'items' | 'lines'>[], known: ReadonlySet<string>): Sold => {
  const units = new Map<string, number>();
  let unmatched = 0;
  const add = (id: string, quantity: number) => {
    if (known.has(id)) units.set(id, (units.get(id) ?? 0) + quantity);
    else unmatched += quantity;
  };
  for (const order of orders) {
    order.lines.forEach((line, index) => {
      const saved = order.items?.[index];
      // Older orders, and menu items typed by hand, are read from their text
      const item = saved && saved.kind !== 'custom' ? saved : readLine(line);
      if (item?.kind === 'product') add(getLineId(item.productId, item.pieces ? { pieces: item.pieces } : { optionId: item.optionId }), item.quantity);
      else if (item?.kind === 'box') for (const [id, steps] of Object.entries(item.steps)) add(id, steps * item.quantity);
      else unmatched += line.quantity;
    });
  }
  return { units, unmatched };
};
