/**
 * Lines that share a street, side by side instead of one over the other. Works on the screen (pixels): each stretch
 * used by more than one route is moved sideways, a lane per route; the rest stays on its street. No imports: the
 * shop's app (desktop/) includes this file as is.
 */

export interface XY {
  x: number;
  y: number;
}

export interface LaneRoute {
  id: string;
  lines: readonly (readonly XY[])[];
}

/** Closer than this, two points are the same one */
const SAME_PX = 0.3;

interface Piece {
  /** Index of its ends among all the points */
  a: number;
  b: number;
}

const crossing = (p: XY, along: XY, q: XY, other: XY): XY | null => {
  const cross = along.x * other.y - along.y * other.x;
  if (Math.abs(cross) < 1e-3) return null;
  const t = ((q.x - p.x) * other.y - (q.y - p.y) * other.x) / cross;
  return { x: p.x + along.x * t, y: p.y + along.y * t };
};

/** The same lines, `gap` pixels apart wherever they share a stretch */
export const separateLines = (routes: readonly LaneRoute[], gap: number): Map<string, XY[][]> => {
  if (routes.length < 2) return new Map(routes.map((route) => [route.id, route.lines.map((line) => [...line])]));

  const points: XY[] = [];
  const indexOf = (point: XY): number => {
    const known = points.findIndex((other) => Math.abs(other.x - point.x) < SAME_PX && Math.abs(other.y - point.y) < SAME_PX);
    return known >= 0 ? known : points.push(point) - 1;
  };
  const indexed = routes.map((route) => ({ id: route.id, lines: route.lines.map((line) => line.map(indexOf)) }));

  // A route may end in the middle of another's stretch: cut them at every point they have on them
  const cut = (line: readonly number[]): Piece[] => {
    const pieces: Piece[] = [];
    for (let i = 1; i < line.length; i += 1) {
      const from = line[i - 1]!;
      const to = line[i]!;
      if (from === to) continue;
      const p = points[from]!;
      const dx = points[to]!.x - p.x;
      const dy = points[to]!.y - p.y;
      const squared = dx * dx + dy * dy;
      const inside: { at: number; index: number }[] = [];
      points.forEach((point, index) => {
        if (index === from || index === to) return;
        const at = ((point.x - p.x) * dx + (point.y - p.y) * dy) / squared;
        if (at <= 0 || at >= 1) return;
        if (Math.hypot(p.x + dx * at - point.x, p.y + dy * at - point.y) < SAME_PX) inside.push({ at, index });
      });
      let last = from;
      for (const { index } of [...inside.sort((a, b) => a.at - b.at), { index: to }]) {
        pieces.push({ a: last, b: index });
        last = index;
      }
    }
    return pieces;
  };
  const cutRoutes = indexed.map((route) => ({ id: route.id, lines: route.lines.map(cut) }));

  // Who uses each stretch. The first one's direction tells which side is which for everybody
  const users = new Map<string, { ids: string[]; from: number }>();
  const keyOf = ({ a, b }: Piece) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  for (const route of cutRoutes) {
    for (const piece of route.lines.flat()) {
      const use = users.get(keyOf(piece));
      if (!use) users.set(keyOf(piece), { ids: [route.id], from: piece.a });
      else if (!use.ids.includes(route.id)) use.ids.push(route.id);
    }
  }

  const separated = new Map<string, XY[][]>();
  for (const route of cutRoutes) {
    separated.set(
      route.id,
      route.lines.map((pieces) => {
        const moved = pieces.map((piece) => {
          const a = points[piece.a]!;
          const b = points[piece.b]!;
          const length = Math.hypot(b.x - a.x, b.y - a.y);
          const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
          const { ids, from } = users.get(keyOf(piece))!;
          const lane = (ids.indexOf(route.id) - (ids.length - 1) / 2) * gap * (from === piece.a ? 1 : -1);
          const side = { x: -along.y * lane, y: along.x * lane };
          return { along, lane, corner: b, start: { x: a.x + side.x, y: a.y + side.y }, end: { x: b.x + side.x, y: b.y + side.y } };
        });
        const line: XY[] = [];
        moved.forEach((piece, i) => {
          if (i === 0) line.push(piece.start);
          const next = moved[i + 1];
          if (!next) {
            line.push(piece.end);
            return;
          }
          // At a corner, where both moved lines meet; when there's no clean corner, a short step from one to the other
          const meet = crossing(piece.end, piece.along, next.start, next.along);
          const reach = Math.max(Math.abs(piece.lane), Math.abs(next.lane)) * 2;
          if (meet && Math.hypot(meet.x - piece.corner.x, meet.y - piece.corner.y) <= reach + 0.01) line.push(meet);
          else line.push(piece.end, next.start);
        });
        return line;
      }),
    );
  }
  return separated;
};
