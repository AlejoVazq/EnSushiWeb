import { randomUUID } from 'node:crypto';

import { addOrderSpend, favoriteOf, type SectionSpend } from '@/lib/favoriteSection';
import { normalizePhone } from '@/lib/phone';
import { placeKey } from '@/lib/places';
import { getShopDate } from '@/lib/schedule';
import {
  DISCOUNT_SECTIONS,
  type ClientDetail,
  type ClientProduct,
  type ClientSummary,
  type DiscountSection,
  type LoyaltyResult,
  type ManualOrderLine,
  type OrderLineSnapshot,
  type OrderStatus,
  type RecoverClient,
  type StaffPlace,
} from '@/types/pedidos';

import type { StaffUser } from './auth';
import { getDb } from './db';
import { locate, placesFor } from './places';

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
    AND ($1 = '' OR c.name ILIKE '%' || $1 || '%' ESCAPE '\\' OR c.phone LIKE ANY ($2::text[]))
  GROUP BY c.id, cu.email
  ORDER BY lower(c.name)
  LIMIT 500`;

const summaryOf = async (id: string): Promise<ClientSummary | null> => {
  const db = await getDb();
  const [row] = await db.query<ClientRow>(SUMMARY_QUERY, ['', [], id]);
  return row ? toSummary(row) : null;
};

/**
 * How the digits typed may sit inside a saved phone (5492478567168): as they are, without the leading 0 of the area
 * code, and without the 15 written after it ("2478 15 5671" → "24785671"), even before the number is complete.
 */
export const phoneFragments = (digits: string): string[] => {
  if (digits.length < 3) return [];
  const base = digits.replace(/^0/, '');
  const fragments = new Set([digits, base]);
  for (let area = 2; area <= 4; area++) {
    if (base.slice(area, area + 2) === '15' && base.length > area + 2) fragments.add(base.slice(0, area) + base.slice(area + 2));
  }
  return [...fragments].filter((fragment) => fragment.length >= 3).map((fragment) => `%${fragment}%`);
};

/** GET /api/local/clientes?q=: by name, or by digits of the phone ("567" finds 2478 567168, also typed with 0 or 15) */
export const listClients = async (query: string): Promise<ClientSummary[]> => {
  const q = query.trim().slice(0, NAME_MAX);
  const digits = q.replace(/\D/g, '');
  const db = await getDb();
  const rows = await db.query<ClientRow>(SUMMARY_QUERY, [q.replace(/[\\%_]/g, '\\$&'), phoneFragments(digits), null]);
  const usual = await usualAddresses(rows.map((row) => row.id));
  return rows.map((row) => ({ ...toSummary(row), address: usual.get(row.id) ?? null }));
};

/** Each client's address for the list: the one they ask the most, or the first loaded by hand, with its map status */
const usualAddresses = async (ids: readonly string[]): Promise<Map<string, { address: string; status: StaffPlace['status'] }>> => {
  const result = new Map<string, { address: string; status: StaffPlace['status'] }>();
  if (ids.length === 0) return result;
  const db = await getDb();
  const [delivered, saved] = await Promise.all([
    db.query<{ client_id: string; address: string }>(
      `SELECT client_id, address FROM orders WHERE client_id = ANY($1) AND delivery_method = 'delivery'
       AND status <> 'rechazado' AND address IS NOT NULL ORDER BY created_at DESC`,
      [ids],
    ),
    db.query<{ client_id: string; address: string }>('SELECT client_id, address FROM client_addresses WHERE client_id = ANY($1) ORDER BY created_at', [
      ids,
    ]),
  ]);
  // Per client, how many deliveries went to each address (newest spelling first)
  const counts = new Map<string, Map<string, { address: string; count: number }>>();
  for (const row of delivered) {
    const key = placeKey(row.address);
    if (!key) continue;
    const byKey = counts.get(row.client_id) ?? new Map<string, { address: string; count: number }>();
    const seen = byKey.get(key);
    byKey.set(key, { address: seen?.address ?? row.address.trim(), count: (seen?.count ?? 0) + 1 });
    counts.set(row.client_id, byKey);
  }
  const chosen = new Map<string, string>();
  for (const [clientId, byKey] of counts) {
    const best = [...byKey.values()].sort((a, b) => b.count - a.count)[0];
    if (best) chosen.set(clientId, best.address);
  }
  for (const row of saved) if (!chosen.has(row.client_id)) chosen.set(row.client_id, row.address);
  const places = await placesFor([...chosen.values()]);
  for (const [clientId, address] of chosen) result.set(clientId, { address, status: places.get(address)?.status ?? 'sin-buscar' });
  return result;
};

export type AddressResult = { ok: true } | { ok: false; status: number; error: string };

/** POST /api/local/clientes/[id]/direcciones { address }: an address loaded by hand (searched on the map right away) */
export const addClientAddress = async (clientId: string, value: unknown): Promise<AddressResult> => {
  const address = text(value, 160).replace(/\s+/g, ' ');
  const key = placeKey(address);
  if (key.length < 3) return { ok: false, status: 400, error: 'Escribí la dirección.' };
  const db = await getDb();
  const [client] = await db.query<{ id: string }>('SELECT id FROM clients WHERE id = $1', [clientId]);
  if (!client) return { ok: false, status: 404, error: 'No existe ese cliente.' };
  await db.query(
    'INSERT INTO client_addresses (client_id, key, address) VALUES ($1, $2, $3) ON CONFLICT (client_id, key) DO UPDATE SET address = EXCLUDED.address',
    [clientId, key, address],
  );
  try {
    await locate(address);
  } catch {
    // the map search can be retried; the address is saved
  }
  return { ok: true };
};

/** DELETE /api/local/clientes/[id]/direcciones { address }: takes away one loaded by hand (the deliveries' stay) */
export const removeClientAddress = async (clientId: string, value: unknown): Promise<AddressResult> => {
  const key = placeKey(text(value, 160));
  if (!key) return { ok: false, status: 400, error: 'Falta la dirección.' };
  const db = await getDb();
  const rows = await db.query<{ key: string }>('DELETE FROM client_addresses WHERE client_id = $1 AND key = $2 RETURNING key', [clientId, key]);
  return rows.length > 0 ? { ok: true } : { ok: false, status: 404, error: 'Esa dirección no está cargada a mano.' };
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

/** POST /api/local/clientes { name, phone, address? } */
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
  // "Agregar cliente" can bring their address too
  if (text(body.address, 160)) await addClientAddress(id, body.address);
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

/** pg parses jsonb; keep working if a driver hands it back as text */
const jsonOf = <T>(value: T | string): T => (typeof value === 'string' ? (JSON.parse(value) as T) : value);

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
    items: ManualOrderLine[] | string | null;
    delivery_method: 'pickup' | 'delivery';
    address: string | null;
  }>(
    `SELECT id, number, created_at, total, status, lines, items, delivery_method, address
     FROM orders WHERE client_id = $1 ORDER BY created_at DESC`,
    [id],
  );

  const products = new Map<string, number>();
  const spend: SectionSpend = {};
  const addresses = new Map<string, { address: string; count: number; lastAt: string }>();
  for (const order of orders) {
    if (order.status !== 'confirmado') continue;
    const lines = jsonOf(order.lines);
    for (const line of lines) products.set(line.name, (products.get(line.name) ?? 0) + line.quantity);
    addOrderSpend(spend, order.items === null ? null : jsonOf(order.items), lines);
  }
  // Where they ask deliveries to: every order that wasn't rejected (a new one too), newest first
  for (const order of orders) {
    const address = order.status !== 'rechazado' && order.delivery_method === 'delivery' ? order.address?.trim() : '';
    if (!address) continue;
    // "Belgrano 450" and "belgrano  450" are the same one; the newest spelling wins
    const key = placeKey(address);
    const seen = addresses.get(key);
    addresses.set(key, { address: seen?.address ?? address, count: (seen?.count ?? 0) + 1, lastAt: seen?.lastAt ?? iso(order.created_at) });
  }
  // The ones loaded by hand: after the ones with deliveries (a typed one that matches a delivery's is the same one)
  const saved = await db.query<{ key: string; address: string; created_at: Date | string }>(
    'SELECT key, address, created_at FROM client_addresses WHERE client_id = $1 ORDER BY created_at',
    [id],
  );
  const savedKeys = new Set(saved.map((row) => row.key));
  for (const row of saved) {
    if (!addresses.has(row.key)) addresses.set(row.key, { address: row.address, count: 0, lastAt: iso(row.created_at) });
  }
  const ranked = [...addresses.entries()]
    .map(([key, entry]) => ({ ...entry, saved: savedKeys.has(key) }))
    .sort((a, b) => b.count - a.count || (b.count === 0 ? a.lastAt.localeCompare(b.lastAt) : b.lastAt.localeCompare(a.lastAt)));
  const places = await placesFor(ranked.map((entry) => entry.address));
  const usual = ranked.find((entry) => entry.count > 0);
  const [contact] = await db.query<{ created_at: Date | string }>(
    'SELECT created_at FROM client_contacts WHERE client_id = $1 ORDER BY created_at DESC LIMIT 1',
    [id],
  );
  const topProducts: ClientProduct[] = [...products.entries()]
    .map(([name, quantity]) => ({ name, quantity }))
    .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name))
    .slice(0, TOP_PRODUCTS);

  return {
    ...summary,
    topProducts,
    sectionSpend: spend,
    favorite: favoriteOf(spend),
    usualAddress: usual?.address ?? null,
    addresses: ranked.map((entry) => ({ ...entry, place: places.get(entry.address) ?? null })),
    lastContactAt: contact ? iso(contact.created_at) : null,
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

// ─── Clients to win back ────────────────────────────────────────────────────

/** A regular has at least this many confirmed orders */
const REGULAR_ORDERS = 3;
/** Shown to win back once their last confirmed order is older than this */
const RECOVER_AFTER_DAYS = 14;
/** After a loyalty message they're left alone this long (or until they order again) */
const CONTACT_QUIET_DAYS = 30;

/**
 * GET /api/local/clientes/recuperar: regulars who haven't ordered in more than 2 weeks, not contacted since their last
 * order (nor in the last 30 days), the longest gone first
 */
export const listToRecover = async (): Promise<RecoverClient[]> => {
  const db = await getDb();
  const rows = await db.query<ClientRow & { last_contact_at: Date | string | null }>(
    `SELECT * FROM (
       SELECT c.id, c.name, c.phone, c.created_at, cu.email,
         count(o.id) FILTER (WHERE o.status = 'confirmado')::int AS orders,
         coalesce(sum(o.total) FILTER (WHERE o.status = 'confirmado'), 0)::int AS spent,
         max(o.created_at) FILTER (WHERE o.status = 'confirmado') AS last_order_at,
         (SELECT max(k.created_at) FROM client_contacts k WHERE k.client_id = c.id) AS last_contact_at
       FROM clients c
       LEFT JOIN customers cu ON cu.id = c.customer_id
       LEFT JOIN orders o ON o.client_id = c.id
       GROUP BY c.id, cu.email
     ) t
     WHERE orders >= $1
       AND last_order_at < now() - make_interval(days => $2)
       AND (last_contact_at IS NULL OR (last_contact_at < last_order_at OR last_contact_at < now() - make_interval(days => $3)))
       -- Nobody already waiting on an order
       AND NOT EXISTS (SELECT 1 FROM orders n WHERE n.client_id = t.id AND n.status = 'nuevo')
     ORDER BY last_order_at
     LIMIT 200`,
    [REGULAR_ORDERS, RECOVER_AFTER_DAYS, CONTACT_QUIET_DAYS],
  );
  if (rows.length === 0) return [];
  const orders = await db.query<{ client_id: string; items: ManualOrderLine[] | string | null; lines: OrderLineSnapshot[] | string }>(
    `SELECT client_id, items, lines FROM orders WHERE client_id = ANY($1) AND status = 'confirmado'`,
    [rows.map((row) => row.id)],
  );
  const spendOf = new Map<string, SectionSpend>();
  for (const order of orders) {
    const spend = spendOf.get(order.client_id) ?? {};
    addOrderSpend(spend, order.items === null ? null : jsonOf(order.items), jsonOf(order.lines));
    spendOf.set(order.client_id, spend);
  }
  return rows.map((row) => ({
    ...toSummary(row),
    favorite: favoriteOf(spendOf.get(row.id) ?? {}),
    lastContactAt: row.last_contact_at ? iso(row.last_contact_at) : null,
  }));
};

const SECTION_IDS = DISCOUNT_SECTIONS.map((section) => section.id);
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const randomCode = (): string =>
  `VUELVE-${Array.from({ length: 5 }, () => CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]).join('')}`;

/** "2026-12-28" + 6 days → "2027-01-03" */
const addDays = (day: string, days: number): string => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export type LoyaltyWriteResult = { ok: true; result: LoyaltyResult } | { ok: false; status: number; error: string };

/**
 * POST /api/local/clientes/[id]/fidelidad { percent, days, section }: a code only that client can use, once, off one
 * part of the menu (what they order the most), from today; guests too (most clients order without an account)
 */
export const createLoyaltyCode = async (clientId: string, body: unknown, staff: StaffUser, now: Date): Promise<LoyaltyWriteResult> => {
  if (!isRecord(body)) return { ok: false, status: 400, error: 'Datos inválidos.' };
  const { percent, days, section } = body;
  if (typeof percent !== 'number' || !Number.isInteger(percent) || percent < 1 || percent > 50) {
    return { ok: false, status: 400, error: 'El descuento va de 1 a 50 %.' };
  }
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 60) {
    return { ok: false, status: 400, error: 'Dura de 1 a 60 días.' };
  }
  if (typeof section !== 'string' || !SECTION_IDS.includes(section as DiscountSection)) {
    return { ok: false, status: 400, error: 'Elegí a qué parte del menú aplica.' };
  }
  const db = await getDb();
  const [client] = await db.query<{ id: string }>('SELECT id FROM clients WHERE id = $1', [clientId]);
  if (!client) return { ok: false, status: 404, error: 'No existe ese cliente.' };

  const today = getShopDate(now);
  const validUntil = addDays(today, days - 1);
  const excludes = SECTION_IDS.filter((id) => id !== section);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomCode();
    try {
      await db.query(
        `INSERT INTO discount_codes (code, kind, value, valid_from, valid_until, max_uses, once_per_customer, active, excludes,
           open_to_guests, client_id)
         VALUES ($1, 'percent', $2, $3, $4, 1, true, true, $5, true, $6)`,
        [code, percent, today, validUntil, excludes, clientId],
      );
    } catch (cause) {
      if (isUniqueViolation(cause)) continue;
      throw cause;
    }
    await db.query(
      'INSERT INTO client_contacts (id, client_id, staff, code, percent, section) VALUES ($1, $2, $3, $4, $5, $6)',
      [randomUUID(), clientId, staff.username, code, percent, section],
    );
    return { ok: true, result: { code, validUntil } };
  }
  return { ok: false, status: 500, error: 'No se pudo crear el código. Probá de nuevo.' };
};
