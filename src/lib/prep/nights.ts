import { BUSINESS } from '@/config/business';
import { SPECIAL_DAYS } from '@/config/discounts';
import type { PrepCombo } from '@/types/pedidos';

import { type PrepOrder, type SushiUnit, unitsOfOrder } from './units';

/**
 * The nights the calculation learns from: one per day the shop worked, with what sold and whatever makes it a bad
 * example (a holiday, a discount, a pause or a sold-out item early in the night, or the owner saying it doesn't count).
 */

/** With fewer confirmed orders, the shop didn't really work that night (a test, the first days) */
export const MIN_ORDERS = 3;
/** A pause or a sold-out item before this (minutes) cut the night short; later on it's just closing time */
export const EARLY_CUTOFF = 22 * 60 + 30;

export interface Night {
  day: string;
  /** 0 = Sunday */
  weekday: number;
  /** A day outside the usual opening days (a holiday the shop opened) */
  feriado: boolean;
  /** A date with a discount (`SPECIAL_DAYS`) */
  special: boolean;
  orders: number;
  /** Minutes each order was loaded at */
  arrivals: number[];
  /** Minutes each order left at (its confirmed time) */
  etas: number[];
  burgers: Map<string, number>;
  burgerCount: number;
  sushi: SushiUnit[];
  /** Orders paused before `EARLY_CUTOFF`: what sold is less than what was wanted */
  pausedEarly: boolean;
  /** Products or Arma tu combo items marked sold out before `EARLY_CUTOFF` */
  soldOutEarly: ReadonlySet<string>;
}

/** What the shop marked on each day: the first pause and each sold-out item, in minutes */
export interface DayMarks {
  pausedAt: number | null;
  soldOut: ReadonlyMap<string, number>;
}

export const weekdayOf = (day: string): number => new Date(`${day}T12:00:00Z`).getUTCDay();

export const isFeriado = (day: string): boolean =>
  !(BUSINESS.schedule.openDays as readonly number[]).includes(weekdayOf(day)) || BUSINESS.schedule.extraOpenDates.includes(day);

export const isSpecialDay = (day: string): boolean => SPECIAL_DAYS.some((special) => special.date === day);

/** Days between two "YYYY-MM-DD" */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** "HH:MM" → minutes, or null */
export const toMinutes = (time: string | null): number | null => {
  const match = time?.match(/^(\d{1,2}):(\d{2})/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

export interface NightsInput {
  /** Confirmed orders */
  orders: readonly PrepOrder[];
  combos: ReadonlyMap<string, PrepCombo>;
  rolls: ReadonlyMap<string, string>;
  marks: ReadonlyMap<string, DayMarks>;
  /** Nights the owner said don't count */
  excluded: ReadonlySet<string>;
}

/** The nights that count, oldest first */
export const buildNights = ({ orders, combos, rolls, marks, excluded }: NightsInput): Night[] => {
  const byDay = new Map<string, PrepOrder[]>();
  for (const order of orders) byDay.set(order.day, [...(byDay.get(order.day) ?? []), order]);

  const nights: Night[] = [];
  for (const [day, dayOrders] of byDay) {
    if (dayOrders.length < MIN_ORDERS || excluded.has(day)) continue;
    const mark = marks.get(day);
    const night: Night = {
      day,
      weekday: weekdayOf(day),
      feriado: isFeriado(day),
      special: isSpecialDay(day),
      orders: dayOrders.length,
      arrivals: dayOrders.map((order) => order.minutes),
      etas: dayOrders.flatMap((order) => toMinutes(order.eta) ?? []),
      burgers: new Map(),
      burgerCount: 0,
      sushi: [],
      pausedEarly: mark?.pausedAt != null && mark.pausedAt < EARLY_CUTOFF,
      soldOutEarly: new Set([...(mark?.soldOut ?? [])].filter(([, minutes]) => minutes < EARLY_CUTOFF).map(([id]) => id)),
    };
    for (const order of dayOrders) {
      const units = unitsOfOrder(order, combos, rolls);
      for (const [id, quantity] of units.burgers) {
        night.burgers.set(id, (night.burgers.get(id) ?? 0) + quantity);
        night.burgerCount += quantity;
      }
      night.sushi.push(...units.sushi);
    }
    nights.push(night);
  }
  return nights.sort((a, b) => a.day.localeCompare(b.day));
};
