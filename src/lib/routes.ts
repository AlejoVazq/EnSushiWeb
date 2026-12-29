/**
 * Suggested delivery trips: which confirmed deliveries can go out together (at most 4, the driver's box) and in what
 * order to visit them. Only a help to decide: nothing is saved or assigned. Distances by the real streets when the
 * app has them (`src/lib/streets.ts`); until then, straight lines with a streets factor. Design: docs/superpowers/specs/2026-12-29-repartos-sugeridos-design.md.
 * No imports: the shop's app (desktop/) includes this file as is.
 */

/** Orders per trip: what fits in the driver's box */
export const MAX_STOPS = 4;
/** Orders in a trip leave within this many minutes of its first one */
export const TIME_WINDOW_MIN = 15;
/** Orders go together only if that's at most this much longer than the longest ride there'd be anyway */
export const MAX_DETOUR_M = 1200;
/** Streets aren't straight lines: a block's walk is about this much longer than the crow flies */
export const STREET_FACTOR = 1.3;
/** A suggested time is at least this far from now (the kitchen needs time) */
export const MIN_LEAD_MIN = 20;

export interface Point {
  lat: number;
  lng: number;
}

/** A delivery to place in a trip */
export interface RouteStop extends Point {
  id: string;
  number: number;
  /** Time it leaves, "HH:MM" */
  eta: string;
  /** Who takes it, if someone was set (orders with different drivers never share a trip) */
  driver: string | null;
}

export interface Trip {
  /** The first order's id: stays the same while that order is in the trip */
  id: string;
  /** The first order's number: "Viaje del #812" */
  number: number;
  /** The earliest time of its orders */
  eta: string;
  /** In visiting order */
  stops: RouteStop[];
  /** Shop → stops, by streets, without the way back */
  meters: number;
  driver: string | null;
  /** Why these go together, in a line */
  reason: string;
}

export interface TripSuggestion {
  trip: Trip;
  /** The trip's time: what the button sets */
  eta: string;
  /** The detour of taking the order along */
  extraMeters: number;
  reason: string;
}

/** Meters from one point to another. Not always the same both ways: one-way streets */
export type Distance = (from: Point, to: Point) => number;

/** Meters between two points by streets (estimated) */
export const streetMeters = (a: Point, b: Point): number => {
  const toRad = Math.PI / 180;
  const x = (b.lng - a.lng) * toRad * Math.cos(((a.lat + b.lat) / 2) * toRad);
  const y = (b.lat - a.lat) * toRad;
  return Math.sqrt(x * x + y * y) * 6_371_000 * STREET_FACTOR;
};

/** "21:30" → minutes since midnight; null if it isn't a time */
export const minutesOf = (eta: string): number | null => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(eta.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
};

const lengthOf = (shop: Point, stops: readonly RouteStop[], distance: Distance): number => {
  let total = 0;
  let from: Point = shop;
  for (const stop of stops) {
    total += distance(from, stop);
    from = stop;
  }
  return total;
};

const permutations = <T>(items: readonly T[]): T[][] =>
  items.length <= 1 ? [[...items]] : items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));

/** The shortest visiting order from the shop (at most 4 stops: 24 orders to try) */
export const bestOrder = (shop: Point, stops: readonly RouteStop[], distance: Distance = streetMeters): { stops: RouteStop[]; meters: number } => {
  let best = { stops: [...stops], meters: lengthOf(shop, stops, distance) };
  for (const order of permutations(stops)) {
    const meters = lengthOf(shop, order, distance);
    if (meters < best.meters - 0.01) best = { stops: order, meters };
  }
  return best;
};

const driversMatch = (a: string | null, b: string | null) => a === null || b === null || a.toLowerCase() === b.toLowerCase();

/** "300 m", "1,2 km": rounded to 100 m, never less */
export const formatMeters = (meters: number): string => {
  const rounded = Math.max(100, Math.round(meters / 100) * 100);
  return rounded < 1000 ? `${rounded} m` : `${(rounded / 1000).toFixed(1).replace('.', ',').replace(',0', '')} km`;
};

/**
 * What taking a stop along really costs a trip: how much longer than the ride that has to be done anyway (the trip as
 * it was, or going to that stop alone). A house on the way to a farther one costs nothing, whichever came first.
 */
const detourOf = (shop: Point, trip: number, together: number, stop: Point, distance: Distance): number => together - Math.max(trip, distance(shop, stop));

/** The stop of the trip closest to a point */
const nearestStop = (stops: readonly RouteStop[], point: Point, distance: Distance): { stop: RouteStop; meters: number } | null => {
  let best: { stop: RouteStop; meters: number } | null = null;
  for (const stop of stops) {
    const meters = distance(stop, point);
    if (!best || meters < best.meters) best = { stop, meters };
  }
  return best;
};

/** `stops` in visiting order */
const reasonOf = (stops: readonly RouteStop[], distance: Distance): string => {
  if (stops.length === 1) return 'Solo: ningún otro envío le queda cerca a esa hora.';
  let farthest = 0;
  for (let i = 1; i < stops.length; i++) farthest = Math.max(farthest, distance(stops[i - 1]!, stops[i]!));
  const times = stops.map((stop) => stop.eta).sort();
  const span = times[0] === times[times.length - 1] ? `salen a las ${times[0]}` : `salen entre las ${times[0]} y las ${times[times.length - 1]}`;
  return `Paradas a ${formatMeters(farthest)} o menos una de la siguiente, ${span}.`;
};

interface Draft {
  stops: RouteStop[];
  ordered: RouteStop[];
  meters: number;
  firstMinutes: number;
  driver: string | null;
}

/**
 * The suggested trips for these deliveries. Deterministic: by time, then number, each one joins the trip with room,
 * a close time and the same driver (or none) that it makes the least detour with, up to MAX_DETOUR_M; otherwise it starts
 * a trip. Stops without a valid time are left out.
 */
export const planTrips = (shop: Point, stops: readonly RouteStop[], distance: Distance = streetMeters): Trip[] => {
  const sorted = stops
    .map((stop) => ({ stop, minutes: minutesOf(stop.eta) }))
    .filter((entry): entry is { stop: RouteStop; minutes: number } => entry.minutes !== null)
    .sort((a, b) => a.minutes - b.minutes || a.stop.number - b.stop.number);
  const drafts: Draft[] = [];
  for (const { stop, minutes } of sorted) {
    let best: { draft: Draft; extra: number; ordered: RouteStop[]; meters: number } | null = null;
    for (const draft of drafts) {
      if (draft.stops.length >= MAX_STOPS) continue;
      if (minutes - draft.firstMinutes > TIME_WINDOW_MIN) continue;
      if (!driversMatch(draft.driver, stop.driver)) continue;
      const next = bestOrder(shop, [...draft.stops, stop], distance);
      const extra = detourOf(shop, draft.meters, next.meters, stop, distance);
      if (extra > MAX_DETOUR_M) continue;
      if (!best || extra < best.extra - 0.01) best = { draft, extra, ordered: next.stops, meters: next.meters };
    }
    if (best) {
      best.draft.stops.push(stop);
      best.draft.ordered = best.ordered;
      best.draft.meters = best.meters;
      best.draft.driver ??= stop.driver;
    } else {
      drafts.push({ stops: [stop], ordered: [stop], meters: distance(shop, stop), firstMinutes: minutes, driver: stop.driver });
    }
  }
  return drafts.map((draft) => {
    const first = draft.stops[0]!;
    return {
      id: first.id,
      number: first.number,
      eta: first.eta,
      stops: draft.ordered,
      meters: draft.meters,
      driver: draft.driver,
      reason: reasonOf(draft.ordered, distance),
    };
  });
};

/**
 * A trip a new (not yet confirmed) delivery can join, for the "21:30 · con #812" button: room, same driver (or none),
 * a detour of at most MAX_DETOUR_M, and leaving at least MIN_LEAD_MIN from now. Before suggesting it, the trips are planned
 * again with the order at that time, so the map then shows what the button promised. null if no trip works.
 */
export const suggestTrip = (shop: Point, stops: readonly RouteStop[], candidate: Omit<RouteStop, 'eta'>, nowMinutes: number, distance: Distance = streetMeters): TripSuggestion | null => {
  const others = stops.filter((stop) => stop.id !== candidate.id);
  const options = planTrips(shop, others, distance)
    .filter((trip) => {
      const minutes = minutesOf(trip.eta);
      return minutes !== null && minutes >= nowMinutes + MIN_LEAD_MIN && trip.stops.length < MAX_STOPS && driversMatch(trip.driver, candidate.driver);
    })
    .map((trip) => {
      const together = bestOrder(shop, [...trip.stops, { ...candidate, eta: trip.eta }], distance).meters;
      return { trip, extra: detourOf(shop, trip.meters, together, candidate, distance) };
    })
    .filter((option) => option.extra <= MAX_DETOUR_M)
    .sort((a, b) => a.extra - b.extra || a.trip.eta.localeCompare(b.trip.eta));
  for (const { trip, extra } of options) {
    const placed = planTrips(shop, [...others, { ...candidate, eta: trip.eta }], distance);
    const landed = placed.find((planned) => planned.stops.some((stop) => stop.id === candidate.id));
    if (!landed || !trip.stops.every((stop) => landed.stops.some((planned) => planned.id === stop.id))) continue;
    const near = nearestStop(trip.stops, candidate, distance);
    return {
      trip,
      eta: trip.eta,
      extraMeters: extra,
      reason: near ? `A ${formatMeters(near.meters)} del #${near.stop.number}; el viaje sale a las ${trip.eta}.` : `El viaje sale a las ${trip.eta}.`,
    };
  }
  return null;
};

/** Minutes since midnight of a Date, in the shop's time (the app already runs in it) */
export const nowMinutesOf = (date: Date): number => date.getHours() * 60 + date.getMinutes();
