import type { DriverPosition } from '@/types/pedidos';

import { getDb } from './db';

/**
 * Where each driver is while out delivering: their phone sends it every few seconds while the delivery page is open
 * and they carry something already out of the kitchen. Only the latest spot is kept (one row per driver), and a spot
 * older than a few minutes is ignored: the phone went to sleep or the trip ended.
 */

/** A spot older than this isn't shown (to the customer or on the shop's map) */
export const FRESH_MS = 3 * 60_000;

/** Wider than the map's area: a driver can go a bit outside town */
const LIMITS = { south: -34.6, west: -60.7, north: -33.5, east: -59.5 };

interface PositionRow {
  driver: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  updated_at: Date | string;
}

const toPosition = (row: PositionRow): DriverPosition => ({
  driver: row.driver,
  lat: Number(row.lat),
  lng: Number(row.lng),
  accuracy: row.accuracy,
  updatedAt: new Date(row.updated_at).toISOString(),
});

export type PositionResult = { ok: true } | { ok: false; error: string };

/** POST /api/local/ubicacion { lat, lng, accuracy } */
export const savePosition = async (driver: string, body: unknown): Promise<PositionResult> => {
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const { lat, lng, accuracy } = record;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, error: 'Falta la ubicación.' };
  }
  if (lat < LIMITS.south || lat > LIMITS.north || lng < LIMITS.west || lng > LIMITS.east) {
    return { ok: false, error: 'Esa ubicación está lejos de Arrecifes.' };
  }
  const meters = typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0 ? Math.min(Math.round(accuracy), 100_000) : null;
  const db = await getDb();
  await db.query(
    `INSERT INTO driver_positions (driver, lat, lng, accuracy, updated_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (driver) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, accuracy = EXCLUDED.accuracy, updated_at = now()`,
    [driver, lat, lng, meters],
  );
  return { ok: true };
};

/** DELETE /api/local/ubicacion: the driver stopped sharing (nothing left on the way, or they turned it off) */
export const clearPosition = async (driver: string): Promise<void> => {
  const db = await getDb();
  await db.query('DELETE FROM driver_positions WHERE lower(driver) = lower($1)', [driver]);
};

/** The drivers with a fresh spot, for the shop's map */
export const freshPositions = async (): Promise<DriverPosition[]> => {
  const db = await getDb();
  const rows = await db.query<PositionRow>(
    `SELECT * FROM driver_positions WHERE updated_at > now() - make_interval(secs => $1) ORDER BY driver`,
    [FRESH_MS / 1000],
  );
  return rows.map(toPosition);
};

/** One driver's fresh spot (for the customer whose order they carry), or null */
export const positionOf = async (driver: string): Promise<DriverPosition | null> => {
  const db = await getDb();
  const [row] = await db.query<PositionRow>(
    `SELECT * FROM driver_positions WHERE lower(driver) = lower($1) AND updated_at > now() - make_interval(secs => $2)`,
    [driver, FRESH_MS / 1000],
  );
  return row ? toPosition(row) : null;
};
