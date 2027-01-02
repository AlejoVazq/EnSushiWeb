import { getShopDate } from '@/lib/schedule';
import {
  SUPPLIES,
  type PackagingLine,
  type StaffStock,
  type StaffStockMove,
  type StaffSupply,
  type SupplyId,
} from '@/types/pedidos';

import { insertPrice, isTotal, TOTAL_ERROR } from './costPrices';
import type { Queryable } from './db';
import { getDb } from './db';

/**
 * The packaging stock. Each order takes its packaging when it leaves the kitchen ("Salió" / "Listo") and keeps what it
 * took in `orders.packed`, so undoing it, rejecting it, deleting it or editing it afterwards puts back exactly that.
 * Purchases and fixes after counting are loaded from the app (admin only). Running low only warns: nothing is marked
 * as sold out.
 */

const SUPPLY_IDS = new Set<string>(SUPPLIES.map((supply) => supply.id));
const MAX_QUANTITY = 100_000;
const MOVES_SHOWN = 60;

type Reason = 'pedido' | 'compra' | 'ajuste';

/** Valid packaging lines out of a request (each supply once, whole positive numbers), or null */
export const readPackaging = (raw: unknown): PackagingLine[] | null => {
  if (!Array.isArray(raw) || raw.length > SUPPLIES.length) return null;
  const seen = new Set<string>();
  const lines: PackagingLine[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return null;
    const { supply, quantity } = item as Record<string, unknown>;
    if (typeof supply !== 'string' || !SUPPLY_IDS.has(supply) || seen.has(supply)) return null;
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 0 || quantity > 1000) return null;
    seen.add(supply);
    if (quantity > 0) lines.push({ supply: supply as SupplyId, quantity });
  }
  return lines;
};

/** Moves the stock by `sign` × each line, in one transaction with the rest of the change */
const move = async (
  tx: Queryable,
  lines: readonly PackagingLine[],
  sign: 1 | -1,
  reason: Reason,
  orderId: string | null,
  staff: string | null,
  note: string | null,
) => {
  for (const line of lines) {
    const delta = sign * line.quantity;
    if (delta === 0) continue;
    await tx.query(
      `INSERT INTO supplies (id, quantity) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET quantity = supplies.quantity + EXCLUDED.quantity`,
      [line.supply, delta],
    );
    await tx.query('INSERT INTO stock_moves (supply_id, delta, reason, order_id, staff, note) VALUES ($1, $2, $3, $4, $5, $6)', [
      line.supply,
      delta,
      reason,
      orderId,
      staff,
      note,
    ]);
  }
};

/** Packaging that came in, inside the transaction that saves what it cost */
export const addPurchase = async (tx: Queryable, supply: SupplyId, quantity: number, staff: string, note: string): Promise<void> => {
  await move(tx, [{ supply, quantity }], 1, 'compra', null, staff, note || null);
};

/** pg parses jsonb; keep working if a driver hands it back as text */
const packedOf = (value: unknown): PackagingLine[] | null =>
  value === null || value === undefined ? null : readPackaging(typeof value === 'string' ? JSON.parse(value) : value);

/**
 * The order's stock becomes `next` (null = nothing taken): puts back what it had taken and takes the new one, as the
 * difference per supply. Run inside the transaction that changes the order.
 */
export const setOrderPacked = async (
  tx: Queryable,
  orderId: string,
  next: readonly PackagingLine[] | null,
  staff: string | null,
  note: string,
): Promise<void> => {
  const [row] = await tx.query<{ packed: unknown }>('SELECT packed FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (!row) return;
  const before = packedOf(row.packed) ?? [];
  const after = next ?? [];
  const diff = new Map<SupplyId, number>();
  for (const line of before) diff.set(line.supply, (diff.get(line.supply) ?? 0) + line.quantity);
  for (const line of after) diff.set(line.supply, (diff.get(line.supply) ?? 0) - line.quantity);
  const back = [...diff].flatMap(([supply, quantity]) => (quantity > 0 ? [{ supply, quantity }] : []));
  const out = [...diff].flatMap(([supply, quantity]) => (quantity < 0 ? [{ supply, quantity: -quantity }] : []));
  await move(tx, back, 1, 'pedido', orderId, staff, note);
  await move(tx, out, -1, 'pedido', orderId, staff, note);
  await tx.query('UPDATE orders SET packed = $2 WHERE id = $1', [orderId, next === null ? null : JSON.stringify(next)]);
};

// ─── The app's Stock screen ─────────────────────────────────────────────────

/** GET /api/local/stock */
export const getStock = async (): Promise<StaffStock> => {
  const db = await getDb();
  const [rows, moves] = await Promise.all([
    db.query<{ id: string; quantity: number; min_alert: number }>('SELECT id, quantity, min_alert FROM supplies'),
    db.query<{
      id: number;
      supply_id: string;
      delta: number;
      reason: Reason;
      number: number | null;
      staff: string | null;
      note: string | null;
      created_at: Date | string;
    }>(
      `SELECT m.id, m.supply_id, m.delta, m.reason, o.number, m.staff, m.note, m.created_at
       FROM stock_moves m LEFT JOIN orders o ON o.id = m.order_id
       ORDER BY m.created_at DESC, m.id DESC LIMIT $1`,
      [MOVES_SHOWN],
    ),
  ]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const supplies: StaffSupply[] = SUPPLIES.map((supply) => {
    const row = byId.get(supply.id);
    const quantity = row?.quantity ?? 0;
    const minAlert = row?.min_alert ?? 0;
    return { id: supply.id, name: supply.name, quantity, minAlert, low: minAlert > 0 && quantity <= minAlert };
  });
  return {
    supplies,
    moves: moves
      .filter((row) => SUPPLY_IDS.has(row.supply_id))
      .map(
        (row): StaffStockMove => ({
          id: row.id,
          supply: row.supply_id as SupplyId,
          delta: row.delta,
          reason: row.reason,
          orderNumber: row.number,
          staff: row.staff,
          note: row.note,
          createdAt: new Date(row.created_at).toISOString(),
        }),
      ),
  };
};

export type StockWriteResult = { ok: true; stock: StaffStock } | { ok: false; status: number; error: string };

const isSupply = (value: unknown): value is SupplyId => typeof value === 'string' && SUPPLY_IDS.has(value);
const wholeNumber = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= MAX_QUANTITY;
const noteOf = (value: unknown): string => (typeof value === 'string' ? value.trim().slice(0, 120) : '');

/** POST /api/local/stock: a purchase (+quantity, with what it cost if it says so) or a fix after counting (with a reason) */
export const loadStock = async (body: unknown, staff: string): Promise<StockWriteResult> => {
  if (typeof body !== 'object' || body === null) return { ok: false, status: 400, error: 'Datos inválidos.' };
  const record = body as Record<string, unknown>;
  if (!isSupply(record.supply)) return { ok: false, status: 400, error: 'Ese insumo no existe.' };
  const supply = record.supply;
  const db = await getDb();
  if (record.kind === 'compra') {
    if (!wholeNumber(record.quantity, 1)) return { ok: false, status: 400, error: 'La cantidad va en números enteros.' };
    const { quantity, total } = record;
    if (total !== undefined && !isTotal(total)) return { ok: false, status: 400, error: TOTAL_ERROR };
    const note = noteOf(record.note);
    const supplier = typeof record.supplier === 'string' ? record.supplier.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
    await db.transaction(async (tx) => {
      await addPurchase(tx, supply, quantity, staff, note);
      // With what it cost, Costos gets the price too: it's never loaded twice
      if (total !== undefined) {
        await insertPrice(tx, { itemId: supply, kind: 'compra', form: '', day: getShopDate(), quantity, total, supplier, note }, staff);
      }
    });
    return { ok: true, stock: await getStock() };
  }
  if (record.kind === 'ajuste') {
    if (!wholeNumber(record.count, 0)) return { ok: false, status: 400, error: 'Lo que hay va en números enteros.' };
    const note = noteOf(record.note);
    if (!note) return { ok: false, status: 400, error: 'Contá por qué (ej. "se rompió una bolsa", "conteo").' };
    const count = record.count;
    await db.transaction(async (tx) => {
      const [row] = await tx.query<{ quantity: number }>('SELECT quantity FROM supplies WHERE id = $1 FOR UPDATE', [supply]);
      const delta = count - (row?.quantity ?? 0);
      if (delta !== 0) await move(tx, [{ supply, quantity: Math.abs(delta) }], delta > 0 ? 1 : -1, 'ajuste', null, staff, note);
    });
    return { ok: true, stock: await getStock() };
  }
  return { ok: false, status: 400, error: 'Acción inválida.' };
};

/** PATCH /api/local/stock { supply, minAlert } */
export const setStockAlert = async (body: unknown): Promise<StockWriteResult> => {
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  if (!isSupply(record.supply)) return { ok: false, status: 400, error: 'Ese insumo no existe.' };
  if (!wholeNumber(record.minAlert, 0)) return { ok: false, status: 400, error: 'El aviso va en números enteros.' };
  const db = await getDb();
  await db.query(
    `INSERT INTO supplies (id, min_alert) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET min_alert = EXCLUDED.min_alert`,
    [record.supply, record.minAlert],
  );
  return { ok: true, stock: await getStock() };
};
