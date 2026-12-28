import { BUSINESS } from '@/config/business';
import { mapsLink, parseCoordinates, placeKey, type Coordinates } from '@/lib/places';
import type { StaffPlace } from '@/types/pedidos';

import type { StaffUser } from './auth';
import { getDb } from './db';

/**
 * Where each delivery address is. OpenStreetMap's free search (Nominatim) finds it when the order arrives; in a small
 * town it may only know the block, so the shop confirms the exact spot by pasting it from Google Maps. One row per
 * address (normalized), shared by every order and client with it: an address is never searched twice.
 */

const TOWN = BUSINESS.pickup.city;
const SEARCH_URL = 'https://nominatim.openstreetmap.org/search';
/** Around Arrecifes (lng, lat corners): results outside don't count */
const VIEWBOX = '-60.17,-34.01,-60.03,-34.12';
/** Nominatim's rule: at most one request per second, with an identifying User-Agent (generic: no personal data) */
const MIN_GAP_MS = 1100;
const USER_AGENT = 'EnSushi-pedidos/1.0 (sistema de pedidos de un local de comida)';

interface PlaceRow {
  key: string;
  address: string;
  lat: number | null;
  lng: number | null;
  status: 'aproximada' | 'confirmada' | 'no-encontrada';
  confirmed_by: string | null;
}

const toPlace = (address: string, row: PlaceRow | undefined): StaffPlace => {
  const point = row && row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null;
  return {
    status: row?.status ?? 'sin-buscar',
    lat: point?.lat ?? null,
    lng: point?.lng ?? null,
    confirmedBy: row?.confirmed_by ?? null,
    mapsUrl: mapsLink(point, address, TOWN),
  };
};

// One search at a time, a second apart
let queue: Promise<unknown> = Promise.resolve();
let lastSearchAt = 0;

const search = (address: string): Promise<Coordinates | null> => {
  const run = async (): Promise<Coordinates | null> => {
    const wait = lastSearchAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastSearchAt = Date.now();
    const params = new URLSearchParams({
      q: `${address}, ${TOWN}, Argentina`,
      format: 'jsonv2',
      limit: '1',
      countrycodes: 'ar',
      viewbox: VIEWBOX,
      bounded: '1',
    });
    const response = await fetch(`${SEARCH_URL}?${params}`, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'es' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Nominatim ${response.status}`);
    const results = (await response.json()) as { lat?: string; lon?: string }[];
    const [first] = results;
    return first?.lat && first.lon ? { lat: Number(first.lat), lng: Number(first.lon) } : null;
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
};

const save = async (address: string, point: Coordinates | null, status: PlaceRow['status'], confirmedBy: string | null) => {
  const db = await getDb();
  await db.query(
    `INSERT INTO places (key, address, lat, lng, status, confirmed_by) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (key) DO UPDATE SET address = EXCLUDED.address, lat = EXCLUDED.lat, lng = EXCLUDED.lng,
       status = EXCLUDED.status, confirmed_by = EXCLUDED.confirmed_by, updated_at = now()`,
    [placeKey(address), address, point?.lat ?? null, point?.lng ?? null, status, confirmedBy],
  );
};

/** Searches an address on the map unless it was already (`force`: again, unless someone confirmed it) */
export const locate = async (address: string, force = false): Promise<StaffPlace> => {
  const key = placeKey(address);
  if (!key) return toPlace(address, undefined);
  const db = await getDb();
  const [row] = await db.query<PlaceRow>('SELECT * FROM places WHERE key = $1', [key]);
  if (row && (!force || row.status === 'confirmada')) return toPlace(address, row);
  const point = await search(address);
  await save(address, point, point ? 'aproximada' : 'no-encontrada', null);
  const [saved] = await db.query<PlaceRow>('SELECT * FROM places WHERE key = $1', [key]);
  return toPlace(address, saved);
};

/** A delivery just arrived (or its address changed): look for it in the background, the order doesn't wait */
export const locateLater = (address: string | null): void => {
  if (!address?.trim()) return;
  locate(address).catch((cause: unknown) => console.error('No se pudo ubicar la dirección', cause));
};

const SHORT_LINK = /^https:\/\/(maps\.app\.goo\.gl|goo\.gl)\//;

/** Google's short links ("maps.app.goo.gl/…") say where they go only when followed: one or two hops, no page read */
const expandShortLink = async (url: string): Promise<string> => {
  let current = url;
  for (let hop = 0; hop < 3 && SHORT_LINK.test(current); hop += 1) {
    const response = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(6000) });
    const next = response.headers.get('location');
    if (!next) break;
    current = new URL(next, current).toString();
  }
  return current;
};

export type ConfirmResult = { ok: true; place: StaffPlace } | { ok: false; status: number; error: string };

/** The exact spot, pasted from Google Maps (coordinates or a link): the address is confirmed */
export const confirmPlace = async (address: string, input: string, staff: StaffUser): Promise<ConfirmResult> => {
  const text = input.trim().slice(0, 2000);
  if (!placeKey(address)) return { ok: false, status: 400, error: 'Falta la dirección.' };
  let point = parseCoordinates(text);
  if (!point && SHORT_LINK.test(text)) {
    try {
      point = parseCoordinates(await expandShortLink(text));
    } catch {
      point = null;
    }
  }
  if (!point) {
    return {
      ok: false,
      status: 400,
      error: 'No encontré la ubicación en eso. Pegá el link de Google Maps o las coordenadas (ej. -34.0642, -60.1031).',
    };
  }
  await save(address, point, 'confirmada', staff.username);
  const db = await getDb();
  const [row] = await db.query<PlaceRow>('SELECT * FROM places WHERE key = $1', [placeKey(address)]);
  return { ok: true, place: toPlace(address, row) };
};

/** Each address's place (or "not searched yet"), for the orders the app lists */
export const placesFor = async (addresses: readonly string[]): Promise<Map<string, StaffPlace>> => {
  const unique = [...new Set(addresses.filter((address) => placeKey(address)))];
  const places = new Map<string, StaffPlace>();
  if (unique.length === 0) return places;
  const db = await getDb();
  const rows = await db.query<PlaceRow>('SELECT * FROM places WHERE key = ANY($1)', [unique.map(placeKey)]);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  for (const address of unique) places.set(address, toPlace(address, byKey.get(placeKey(address))));
  return places;
};
