import { randomUUID } from 'node:crypto';

import type { CostPrice } from '@/types/pedidos';

import type { Queryable } from './db';

/** A price paid or asked for, as Costos and Stock both save it */

export const TOTAL_ERROR = 'Poné cuánto costó, en pesos y sin centavos.';
const MAX_TOTAL = 100_000_000;

export const isTotal = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_TOTAL;

export type NewPrice = Omit<CostPrice, 'id' | 'staff'> & { itemId: string };

export const insertPrice = async (tx: Queryable, price: NewPrice, staff: string): Promise<void> => {
  const { itemId, kind, form, day, quantity, total, supplier, note } = price;
  await tx.query(
    `INSERT INTO cost_prices (id, item_id, kind, form, day, quantity, total, supplier, note, staff)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [randomUUID(), itemId, kind, form, day, quantity, total, supplier, note, staff],
  );
};
