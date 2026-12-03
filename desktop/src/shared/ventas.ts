import type { StaffOrder } from '../../../src/types/pedidos';

import { paymentSplit } from './textos';

/** The shop's days, whatever this PC's clock zone */
const SHOP_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/** "2026-10-30": the order's day in the shop's time zone */
export const shopDay = (iso: string): string => new Date(iso).toLocaleDateString('sv-SE', { timeZone: SHOP_TIME_ZONE });

/** Today, "YYYY-MM-DD" in the shop's time zone */
export const today = (): string => shopDay(new Date().toISOString());

/** "2026-10-30" → "30/10/2026" */
export const formatDay = (day: string): string => day.split('-').reverse().join('/');

export interface SalesSummary {
  orders: number;
  total: number;
  cash: number;
  transfer: number;
  /** Mixed payments whose split isn't loaded yet: counted in the total, not in cash or transfer */
  unsplitOrders: number;
  unsplitTotal: number;
  deliveryFees: number;
  discounts: number;
  /** Orders with a discount (code or special day) */
  discountedOrders: number;
  /** Net of the totals changed by hand (−2000 = $ 2.000 less than computed); already inside `total` */
  adjustments: number;
  adjustedOrders: number;
}

export const summarizeSales = (orders: readonly StaffOrder[]): SalesSummary =>
  orders.reduce<SalesSummary>(
    (sum, order) => {
      const split = paymentSplit(order);
      return {
        orders: sum.orders + 1,
        total: sum.total + order.total,
        cash: sum.cash + (split?.cash ?? 0),
        transfer: sum.transfer + (split?.transfer ?? 0),
        unsplitOrders: sum.unsplitOrders + (split ? 0 : 1),
        unsplitTotal: sum.unsplitTotal + (split ? 0 : order.total),
        deliveryFees: sum.deliveryFees + order.deliveryFee,
        discounts: sum.discounts + order.discountAmount,
        discountedOrders: sum.discountedOrders + (order.discountAmount > 0 ? 1 : 0),
        adjustments: sum.adjustments + order.adjustment,
        adjustedOrders: sum.adjustedOrders + (order.adjustment !== 0 ? 1 : 0),
      };
    },
    {
      orders: 0,
      total: 0,
      cash: 0,
      transfer: 0,
      unsplitOrders: 0,
      unsplitTotal: 0,
      deliveryFees: 0,
      discounts: 0,
      discountedOrders: 0,
      adjustments: 0,
      adjustedOrders: 0,
    },
  );

/** What the period would have sold with no discounts and no totals changed by hand */
export const grossSales = (summary: SalesSummary): number => summary.total + summary.discounts - summary.adjustments;

export interface OrderChange {
  order: StaffOrder;
  /** "VERANO10", "15% en Combos"; null with no discount */
  discountLabel: string | null;
  discount: number;
  /** Changed by hand on top of the computed total (−2000 = $ 2.000 less); 0 = none */
  adjustment: number;
  /** Subtotal plus delivery: the order with no discount and no change */
  before: number;
  total: number;
}

/** The orders with a discount or a total changed by hand, in the order they came */
export const orderChanges = (orders: readonly StaffOrder[]): OrderChange[] =>
  orders
    .filter((order) => order.discountAmount > 0 || order.adjustment !== 0)
    .map((order) => ({
      order,
      discountLabel: order.discountAmount > 0 ? order.discountLabel : null,
      discount: order.discountAmount,
      adjustment: order.adjustment,
      before: order.total + order.discountAmount - order.adjustment,
      total: order.total,
    }));

/** "Descuento (VERANO10) y total cambiado a mano" */
export const describeChange = (change: OrderChange): string => {
  const discount = change.discountLabel ? `Descuento (${change.discountLabel})` : null;
  if (change.adjustment === 0) return discount ?? '';
  return discount ? `${discount} y total cambiado a mano` : 'Total cambiado a mano';
};

/** "+$ 2.000" / "−$ 2.000" */
export const signedPrice = (amount: number, format: (value: number) => string): string =>
  `${amount > 0 ? '+' : '−'}${format(Math.abs(amount))}`;

/** One summary per day with orders, oldest first */
export const salesByDay = (orders: readonly StaffOrder[]): { day: string; summary: SalesSummary }[] => {
  const days = new Map<string, StaffOrder[]>();
  for (const order of orders) {
    const day = shopDay(order.createdAt);
    days.set(day, [...(days.get(day) ?? []), order]);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({ day, summary: summarizeSales(list) }));
};

export interface ProductSales {
  /** As on the order: "Combo Kanituna · 25 piezas", "Arma tu combo · Caja chica" */
  name: string;
  quantity: number;
  /** Line subtotals, before the order's discount */
  amount: number;
}

/** What sold, most money first */
export const salesByProduct = (orders: readonly StaffOrder[]): ProductSales[] => {
  const products = new Map<string, ProductSales>();
  for (const line of orders.flatMap((order) => order.lines)) {
    const current = products.get(line.name) ?? { name: line.name, quantity: 0, amount: 0 };
    products.set(line.name, { ...current, quantity: current.quantity + line.quantity, amount: current.amount + line.subtotal });
  }
  return [...products.values()].sort((a, b) => b.amount - a.amount || b.quantity - a.quantity);
};
