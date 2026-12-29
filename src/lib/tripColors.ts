/**
 * Trip colors, the most different ones first: with two or three trips out, they're blue, red and green. None is a
 * status color (grafito, gray, turquoise). No imports: the shop's app (desktop/) includes this file as is.
 */
export const TRIP_COLORS = ['#1257e0', '#e0141e', '#33b23a', '#ff9500', '#a21caf', '#6b3f12'] as const;

/** Each trip's color while it's on screen, so it doesn't change when another one appears or leaves */
const given = new Map<string, string>();

/** Gives each trip a color no other one has (they repeat only past six trips at once) */
export const colorTrips = (tripIds: readonly string[]): void => {
  for (const id of given.keys()) if (!tripIds.includes(id)) given.delete(id);
  for (const id of tripIds) {
    if (given.has(id)) continue;
    const uses = (color: string) => [...given.values()].filter((other) => other === color).length;
    given.set(id, TRIP_COLORS.reduce((best, color) => (uses(color) < uses(best) ? color : best)));
  }
};

export const colorOfTrip = (tripId: string): string => given.get(tripId) ?? TRIP_COLORS[0];
