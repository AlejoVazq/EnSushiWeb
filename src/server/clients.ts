import { randomUUID } from 'node:crypto';

import { normalizePhone } from '@/lib/phone';
import type { ClientDetail, ClientProduct, ClientSummary, OrderLineSnapshot, OrderStatus } from '@/types/pedidos';

import { getDb } from './db';

/**
 * The shop's saved customers. The phone finds a client when an order is made or a client is saved; from then on the
 * order keeps `orders.client_id`, so a client who changes number keeps their history.
 */

const NAME_MAX = 60;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

interface ClientRow {
  id: string;
  name: string;
  phone: string;
  created_at: Date | string;
  email: string | null;
  orders: number;
  spent: number;
  last_order_at: Date | string | null;
}

const iso = (value: Date | string): string => new Date(value).toISOString();

const toSummary = (row: ClientRow): ClientSummary => ({
  id: row.id,
  name: row.name,
  phone: row.phone,
  email: row.email,
  orders: Number(row.orders),
  spent: Number(row.spent),
  lastOrderAt: row.last_order_at ? iso(row.last_order_at) : null,
  createdAt: iso(row.created_at),
});

/** Every client with their numbers (confirmed orders only); `$1`/`$2` filter, `$3` picks one id */
const SUMMARY_QUERY = `
  SELECT c.id, c.name, c.phone, c.created_at, cu.email,
    count(o.id) FILTER (WHERE o.status = 'confirmado')::int AS orders,
    coalesce(sum(o.total) FILTER (WHERE o.status = 'confirmado'), 0)::int AS spent,
    max(o.created_at) FILTER (WHERE o.status = 'confirmado') AS last_order_at
  FROM clients c
  LEFT JOIN customers cu ON cu.id = c.customer_id
  LEFT JOIN orders o ON o.client_id = c.id
  WHERE ($3::text IS NULL OR c.id = $3)
    AND ($1 = '' OR c.name ILIKE '%' || $1 || '%' ESCAPE '\\' OR ($2 <> '' AND c.phone LIKE '%' || $2 || '%'))
  GROUP BY c.id, cu.email
  ORDER BY lower(c.name)
  LIMIT 500`;

const summaryOf = async (id: string): Promise<ClientSummary | null> => {
  const db = await getDb();
  const [row] = await db.query<ClientRow>(SUMMARY_QUERY, ['', '', id]);
  return row ? toSummary(row) : null;
};

/** GET /api/local/clientes?q=: by name, or by digits of the phone ("567" finds 2478 567168) */
export const listClients = async (query: string): Promise<ClientSummary[]> => {
  const q = query.trim().slice(0, NAME_MAX);
  const digits = q.replace(/\D/g, '');
  const db = await getDb();
  const rows = await db.query<ClientRow>(SUMMARY_QUERY, [q.replace(/[\\%_]/g, '\\$&'), digits.length >= 3 ? digits : '', null]);
  return rows.map(toSummary);
};

export const findClientIdByPhone = async (phone: string): Promise<string | null> => {
  const db = await getDb();
  const [row] = await db.query<{ id: string }>('SELECT id FROM clients WHERE phone = $1', [phone]);
  return row?.id ?? null;
};

/** The orders with that phone and no client yet become the client's (also the ones from before saving them) */
export const linkOrdersByPhone = async (clientId: string, phone: string): Promise<void> => {
  const db = await getDb();
  await db.query('UPDATE orders SET client_id = $1 WHERE phone = $2 AND client_id IS NULL', [clientId, phone]);
};

export type ClientResult = { ok: true; client: ClientSummary } | { ok: false; status: number; error: string };

const phoneTaken = async (phone: string, exceptId: string | null): Promise<ClientResult | null> => {
  const db = await getDb();
  const [other] = await db.query<{ name: string }>('SELECT name FROM clients WHERE phone = $1 AND id IS DISTINCT FROM $2', [phone, exceptId]);
  return other ? { ok: false, status: 409, error: `Ese celular ya es de ${other.name}.` } : null;
};

const readName = (value: unknown): string | null => {
  const name = text(value, NAME_MAX);
  return name.length >= 2 ? name : null;
};

const NAME_ERROR: ClientResult = { ok: false, status: 400, error: 'Escribí el nombre.' };
const PHONE_ERROR: ClientResult = { ok: false, status: 400, error: 'Revisá el celular: código de área y número.' };

/** A unique-phone race between two saves: the second gets the same answer as if it had looked first */
const isUniqueViolation = (cause: unknown): boolean => isRecord(cause) && cause.code === '23505';

/** POST /api/local/clientes { name, phone } */
export const createClient = async (body: unknown): Promise<ClientResult> => {
  if (!isRecord(body)) return NAME_ERROR;
  const name = readName(body.name);
  if (!name) return NAME_ERROR;
  const phone = normalizePhone(text(body.phone, 40));
  if (!phone) return PHONE_ERROR;
  const taken = await phoneTaken(phone, null);
  if (taken) return taken;

  const id = randomUUID();
  const db = await getDb();
  try {
    await db.query('INSERT INTO clients (id, name, phone) VALUES ($1, $2, $3)', [id, name, phone]);
  } catch (cause) {
    if (isUniqueViolation(cause)) return (await phoneTaken(phone, null)) ?? PHONE_ERROR;
    throw cause;
  }
  await linkOrdersByPhone(id, phone);
  const client = await summaryOf(id);
  return client ? { ok: true, client } : { ok: false, status: 500, error: 'El cliente no se guardó.' };
};

/** PATCH /api/local/clientes/[id] { name?, phone? }: their orders stay theirs; a new phone also brings that number's */
export const updateClient = async (id: string, body: unknown): Promise<ClientResult> => {
  if (!isRecord(body)) return NAME_ERROR;
  const db = await getDb();
  const [current] = await db.query<{ name: string; phone: string }>('SELECT name, phone FROM clients WHERE id = $1', [id]);
  if (!current) return { ok: false, status: 404, error: 'No existe ese cliente.' };

  let { name, phone } = current;
  if (body.name !== undefined) {
    const read = readName(body.name);
    if (!read) return NAME_ERROR;
    name = read;
  }
  if (body.phone !== undefined) {
    const read = normalizePhone(text(body.phone, 40));
    if (!read) return PHONE_ERROR;
    const taken = await phoneTaken(read, id);
    if (taken) return taken;
    phone = read;
  }
  try {
    await db.query('UPDATE clients SET name = $2, phone = $3 WHERE id = $1', [id, name, phone]);
  } catch (cause) {
    if (isUniqueViolation(cause)) return (await phoneTaken(phone, id)) ?? PHONE_ERROR;
    throw cause;
  }
  if (phone !== current.phone) await linkOrdersByPhone(id, phone);
  const client = await summaryOf(id);
  return client ? { ok: true, client } : { ok: false, status: 404, error: 'No existe ese cliente.' };
};

const TOP_PRODUCTS = 5;
const RECENT_ORDERS = 20;

/** GET /api/local/clientes/[id]: their numbers, what they order most and their last orders */
export const getClient = async (id: string): Promise<ClientDetail | null> => {
  const summary = await summaryOf(id);
  if (!summary) return null;
  const db = await getDb();
  const orders = await db.query<{
    id: string;
    number: number;
    created_at: Date | string;
    total: number;
    status: OrderStatus;
    lines: OrderLineSnapshot[] | string;
  }>('SELECT id, number, created_at, total, status, lines FROM orders WHERE client_id = $1 ORDER BY created_at DESC', [id]);

  const products = new Map<string, number>();
  for (const order of orders) {
    if (order.status !== 'confirmado') continue;
    const lines = typeof order.lines === 'string' ? (JSON.parse(order.lines) as OrderLineSnapshot[]) : order.lines;
    for (const line of lines) products.set(line.name, (products.get(line.name) ?? 0) + line.quantity);
  }
  const topProducts: ClientProduct[] = [...products.entries()]
    .map(([name, quantity]) => ({ name, quantity }))
    .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name))
    .slice(0, TOP_PRODUCTS);

  return {
    ...summary,
    topProducts,
    recentOrders: orders.slice(0, RECENT_ORDERS).map((order) => ({
      id: order.id,
      number: order.number,
      createdAt: iso(order.created_at),
      total: order.total,
      status: order.status,
    })),
  };
};

/**
 * An order just made, or edited with a new phone: it becomes the client's whose phone it carries (or nobody's). An
 * order from a site account also links that account to the client (if neither is linked yet); with a phone nobody has
 * it's the account's client, and an account's first order saves them as a client: they already gave name, phone and
 * email. Returns the order's client.
 */
export const attachOrder = async (orderId: string, phone: string, customerId: string | null, name: string): Promise<string | null> => {
  const db = await getDb();
  let clientId = await findClientIdByPhone(phone);
  if (customerId) {
    const [linked] = await db.query<{ id: string }>('SELECT id FROM clients WHERE customer_id = $1', [customerId]);
    if (!clientId && linked) {
      // A phone nobody has, from an account that's already a client's: theirs
      clientId = linked.id;
    } else if (clientId && !linked) {
      await db.query('UPDATE clients SET customer_id = $2 WHERE id = $1 AND customer_id IS NULL', [clientId, customerId]);
    } else if (!clientId && !linked) {
      const id = randomUUID();
      try {
        await db.query('INSERT INTO clients (id, name, phone, customer_id) VALUES ($1, $2, $3, $4)', [id, name.slice(0, NAME_MAX), phone, customerId]);
        await linkOrdersByPhone(id, phone);
        clientId = id;
      } catch (cause) {
        // Someone saved that phone or that account a moment ago: use theirs
        if (!isUniqueViolation(cause)) throw cause;
        const [byAccount] = await db.query<{ id: string }>('SELECT id FROM clients WHERE customer_id = $1', [customerId]);
        clientId = (await findClientIdByPhone(phone)) ?? byAccount?.id ?? null;
      }
    }
  }
  await db.query('UPDATE orders SET client_id = $2 WHERE id = $1', [orderId, clientId]);
  return clientId;
};
