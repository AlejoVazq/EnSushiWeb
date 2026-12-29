import { shopTime } from '@/lib/schedule';
import type { ManualOrderLine, OrderLineSnapshot, OrderStatus } from '@/types/pedidos';

import type { DayMarks } from './nights';
import type { PrepOrder } from './units';

/**
 * Reading what the calculation needs from the database. It takes the query function, so the server
 * (`src/server/prep.ts`) and `npm run adelantar-prueba` (on a local copy) read the same way.
 */

export type Query = <T>(sql: string, params?: readonly unknown[]) => Promise<T[]>;

/** Older nights say little about the next ones */
export const HISTORY_DAYS = 120;
/** An order loaded before this hour belongs to the night before */
const NIGHT_STARTS = 6 * 60;

const DAY_MS = 86_400_000;

const previousDay = (day: string): string => new Date(Date.parse(`${day}T12:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

/** The night an instant belongs to, and its minutes counted from that night's midnight (an order at 00:30 is minute 1470) */
export const nightOf = (date: Date): { day: string; minutes: number } => {
  const { day, minutes } = shopTime(date);
  return minutes < NIGHT_STARTS ? { day: previousDay(day), minutes: minutes + 24 * 60 } : { day, minutes };
};

/** pg parses jsonb; keep working if a driver hands it back as text */
const jsonColumn = <T>(value: T | string): T => (typeof value === 'string' ? (JSON.parse(value) as T) : value);

interface OrderRow {
  created_at: Date | string;
  status: OrderStatus;
  eta: string | null;
  items: ManualOrderLine[] | string | null;
  lines: OrderLineSnapshot[] | string;
}

export type LoadedOrder = PrepOrder & { status: OrderStatus };

/** Orders not rejected of the last `HISTORY_DAYS`, up to `now` (in development `now` can be a simulated time) */
export const loadOrders = async (query: Query, now: Date): Promise<LoadedOrder[]> => {
  const rows = await query<OrderRow>(
    `SELECT created_at, status, eta, items, lines FROM orders
     WHERE status <> 'rechazado' AND created_at <= $1::timestamptz AND created_at > $1::timestamptz - make_interval(days => $2)
     ORDER BY created_at`,
    [now.toISOString(), HISTORY_DAYS],
  );
  return rows.map((row) => ({
    ...nightOf(new Date(row.created_at)),
    status: row.status,
    eta: row.eta,
    items: row.items === null ? null : jsonColumn(row.items),
    lines: jsonColumn(row.lines),
  }));
};

/** The first pause and each sold-out item of every day, in minutes of that night */
export const loadMarks = async (query: Query): Promise<Map<string, DayMarks>> => {
  const [paused, soldOut] = await Promise.all([
    query<{ day: string; created_at: Date | string }>('SELECT day::text AS day, created_at FROM orders_paused'),
    query<{ item_id: string; day: string; created_at: Date | string }>('SELECT item_id, day::text AS day, created_at FROM sold_out'),
  ]);
  const dayText = (day: string): string => day.slice(0, 10);
  const minutesOf = (day: string, at: Date | string): number => {
    const night = nightOf(new Date(at));
    return night.day === day ? night.minutes : 0;
  };
  const marks = new Map<string, { pausedAt: number | null; soldOut: Map<string, number> }>();
  const markOf = (day: string) => {
    const mark = marks.get(day) ?? { pausedAt: null, soldOut: new Map<string, number>() };
    marks.set(day, mark);
    return mark;
  };
  for (const row of paused) {
    const day = dayText(row.day);
    markOf(day).pausedAt = minutesOf(day, row.created_at);
  }
  for (const row of soldOut) {
    const day = dayText(row.day);
    markOf(day).soldOut.set(row.item_id, minutesOf(day, row.created_at));
  }
  return marks;
};
