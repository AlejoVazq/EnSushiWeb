import { BUSINESS } from '@/config/business';
import { mapsLink, placeKey } from '@/lib/places';
import type { AddressesToLocate, AddressToLocate, StaffPlace } from '@/types/pedidos';

import { getDb } from './db';
import { locate, placesFor } from './places';

/**
 * The saved clients' delivery addresses, to place them on the map one by one ("Ubicar direcciones" in Clientes), and
 * fixing how one is written: the orders keep the address as it was typed, so a misspelled one is corrected there.
 */

/** Is this the shop's own address? Its spot is fixed only by the admin */
export const isShopAddress = (address: string): boolean => placeKey(address) === placeKey(BUSINESS.pickup.address);

export const listAddressesToLocate = async (): Promise<AddressesToLocate> => {
  const db = await getDb();
  const rows = await db.query<{ address: string; client_id: string; name: string }>(
    `SELECT o.address, c.id AS client_id, c.name FROM orders o JOIN clients c ON c.id = o.client_id
     WHERE o.delivery_method = 'delivery' AND o.status <> 'rechazado' AND o.address IS NOT NULL
     ORDER BY o.created_at DESC`,
  );
  const saved = await db.query<{ key: string; address: string; client_id: string; name: string }>(
    'SELECT a.key, a.address, c.id AS client_id, c.name FROM client_addresses a JOIN clients c ON c.id = a.client_id ORDER BY a.created_at',
  );
  // One entry per address (normalized): the newest spelling, how many deliveries and who asks for it
  const byKey = new Map<string, { address: string; count: number; clients: Map<string, string> }>();
  for (const row of rows) {
    const key = placeKey(row.address);
    if (!key) continue;
    const entry = byKey.get(key) ?? { address: row.address.trim(), count: 0, clients: new Map<string, string>() };
    entry.count += 1;
    entry.clients.set(row.client_id, row.name);
    byKey.set(key, entry);
  }
  // Loaded by hand on a client (maybe one who never ordered)
  for (const row of saved) {
    const entry = byKey.get(row.key) ?? { address: row.address, count: 0, clients: new Map<string, string>() };
    entry.clients.set(row.client_id, row.name);
    byKey.set(row.key, entry);
  }
  const entries = [...byKey.values()];
  const places = await placesFor(entries.map((entry) => entry.address));
  const pending: AddressToLocate[] = [];
  let confirmed = 0;
  for (const entry of entries) {
    const place = places.get(entry.address);
    if (!place) continue;
    if (place.status === 'confirmada') {
      confirmed += 1;
      continue;
    }
    pending.push({
      address: entry.address,
      count: entry.count,
      clients: [...entry.clients.entries()].map(([id, name]) => ({ id, name })),
      place,
    });
  }
  pending.sort((a, b) => b.count - a.count || a.address.localeCompare(b.address, 'es'));
  return { pending, confirmed };
};

export type RenameResult = { ok: true; place: StaffPlace; orders: number } | { ok: false; status: number; error: string };

/** Rewrites an address in the orders that have it (that client's, or everyone's) and looks the new one up on the map */
export const renameAddress = async (from: string, to: string, clientId: string | null): Promise<RenameResult> => {
  const fromKey = placeKey(from);
  const next = to.trim().replace(/\s+/g, ' ').slice(0, 160);
  if (!fromKey) return { ok: false, status: 400, error: 'Falta la dirección.' };
  if (placeKey(next).length < 3) return { ok: false, status: 400, error: 'Escribí la dirección corregida.' };
  const db = await getDb();
  const rows = await db.query<{ id: string; address: string }>(
    `SELECT id, address FROM orders WHERE delivery_method = 'delivery' AND address IS NOT NULL
     ${clientId ? 'AND client_id = $1' : ''}`,
    clientId ? [clientId] : [],
  );
  const ids = rows.filter((row) => placeKey(row.address) === fromKey).map((row) => row.id);
  // The ones loaded by hand on clients (that one's, or everyone's): same key → the new one
  const saved = await db.query<{ client_id: string }>(
    `SELECT client_id FROM client_addresses WHERE key = $1 ${clientId ? 'AND client_id = $2' : ''}`,
    clientId ? [fromKey, clientId] : [fromKey],
  );
  if (ids.length === 0 && saved.length === 0) return { ok: false, status: 404, error: 'No hay pedidos con esa dirección.' };
  if (ids.length > 0) await db.query('UPDATE orders SET address = $1 WHERE id = ANY($2)', [next, ids]);
  const nextKey = placeKey(next);
  for (const row of saved) {
    await db.query('DELETE FROM client_addresses WHERE client_id = $1 AND key = $2', [row.client_id, fromKey]);
    await db.query(
      `INSERT INTO client_addresses (client_id, key, address) VALUES ($1, $2, $3)
       ON CONFLICT (client_id, key) DO UPDATE SET address = EXCLUDED.address`,
      [row.client_id, nextKey, next],
    );
  }
  let place: StaffPlace;
  try {
    place = await locate(next);
  } catch {
    // The map search failed (or is slow): the address is fixed anyway, its spot can be pasted
    const [found] = [...(await placesFor([next])).values()];
    place = found ?? { status: 'sin-buscar', lat: null, lng: null, confirmedBy: null, mapsUrl: mapsLink(null, next, BUSINESS.pickup.city) };
  }
  return { ok: true, place, orders: ids.length };
};
