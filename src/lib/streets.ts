/**
 * The way by the streets between two points of Arrecifes: our own router, over the town's streets from OpenStreetMap
 * (`src/data/calles.json`, written by `npm run calles`). Fastest way on a motorbike: one-way streets, forbidden turns,
 * dirt roads slower, and a little time for each turn so it doesn't zigzag. Dijkstra over the blocks (each one in its
 * direction, so turns can be ruled). Only a type import: the shop's app (desktop/) includes this file as is.
 */
import type { Point } from './routes';

/** The network as it travels: positions in millionths of a degree from `origin` */
export interface StreetNetwork {
  source: string;
  /** When OpenStreetMap had it like this */
  date: string;
  origin: number[];
  /** lat, lng, lat, lng… of each junction */
  nodes: number[];
  /** Each block: from, to, km/h, flags (1 one-way, 2 no doors on it), then lat, lng… of its bends */
  edges: number[][];
  /** Forbidden turns: arriving by, can't leave by (block * 2, +1 when it goes backwards) */
  bans: number[][];
}

export interface StreetRoute {
  meters: number;
  seconds: number;
  /** The line to draw: from the street in front of the start to the street in front of the end */
  points: Point[];
}

export interface Streets {
  /** null if either point is far from every street (or there's no way) */
  route: (from: Point, to: Point) => StreetRoute | null;
  /** Just the meters: the same as `route`, without building the line */
  meters: (from: Point, to: Point) => number | null;
}

/** Farther than this from every street, a point isn't in the town's network */
const MAX_SNAP_M = 300;
/** Each turn costs a few seconds: between two similar ways, the straighter one */
const TURN_S = 5;
const TURN_DEGREES = 45;
/** Turning around in the middle of a street */
const U_TURN_S = 25;
/** Starting points remembered (a night has a few dozen) */
const MAX_CACHED = 150;

const RAD = Math.PI / 180;
const EARTH_M = 6_371_000;

/** A point placed on a block, `at` meters from its beginning */
interface Snap {
  edge: number;
  at: number;
}

/** Everything reachable from a point. Per block and direction: how it's entered and what it costs to its end */
interface Tree {
  from: Snap;
  entryS: Float64Array;
  entryM: Float64Array;
  parent: Int32Array;
  /** 1: its end is reached straight from the start, without entering it */
  seeded: Uint8Array;
}

interface Arrival {
  seconds: number;
  meters: number;
  /** The block (with direction) it arrives by; -1: start and end on the same block, straight along it */
  by: number;
}

export const createStreets = (network: StreetNetwork): Streets => {
  const [originLat = 0, originLng = 0] = network.origin;
  // Flat town: meters east and north of the corner
  const perLat = RAD * EARTH_M;
  const perLng = perLat * Math.cos((originLat + 0.055) * RAD);
  const toPoint = (x: number, y: number): Point => ({ lat: originLat + y / perLat, lng: originLng + x / perLng });

  const count = network.edges.length;
  /** x, y, x, y… of each block, ends included */
  const shapes: Float64Array[] = [];
  /** Meters from the beginning to each of those points */
  const along: Float64Array[] = [];
  const length = new Float64Array(count);
  const perMeter = new Float64Array(count);
  const leaving: number[][] = Array.from({ length: network.nodes.length / 2 }, () => []);
  /** Degrees it leaves and arrives with, per direction */
  const startAngle = new Float64Array(count * 2);
  const endAngle = new Float64Array(count * 2);

  const isOneway = (edge: number) => (network.edges[edge]![3]! & 1) === 1;
  const endNode = (directed: number) => network.edges[directed >> 1]![directed & 1 ? 0 : 1]!;

  network.edges.forEach((edge, i) => {
    const from = edge[0]!;
    const to = edge[1]!;
    const raw = [network.nodes[from * 2]!, network.nodes[from * 2 + 1]!, ...edge.slice(4), network.nodes[to * 2]!, network.nodes[to * 2 + 1]!];
    const shape = new Float64Array(raw.length);
    const steps = new Float64Array(raw.length / 2);
    for (let p = 0; p < steps.length; p += 1) {
      shape[p * 2] = (raw[p * 2 + 1]! / 1e6) * perLng;
      shape[p * 2 + 1] = (raw[p * 2]! / 1e6) * perLat;
      if (p > 0) steps[p] = steps[p - 1]! + Math.hypot(shape[p * 2]! - shape[p * 2 - 2]!, shape[p * 2 + 1]! - shape[p * 2 - 1]!);
    }
    shapes.push(shape);
    along.push(steps);
    length[i] = steps[steps.length - 1]!;
    perMeter[i] = 3.6 / edge[2]!;
    const angle = (a: number, b: number) => Math.atan2(shape[b * 2 + 1]! - shape[a * 2 + 1]!, shape[b * 2]! - shape[a * 2]!) / RAD;
    const last = steps.length - 1;
    startAngle[i * 2] = angle(0, 1);
    endAngle[i * 2] = angle(last - 1, last);
    startAngle[i * 2 + 1] = angle(last, last - 1);
    endAngle[i * 2 + 1] = angle(1, 0);
    leaving[from]!.push(i * 2);
    if (!isOneway(i)) leaving[to]!.push(i * 2 + 1);
  });
  const banned = new Set(network.bans.map(([a, b]) => a! * count * 2 + b!));

  /** Seconds the corner takes, or null if that turn isn't allowed */
  const turn = (from: number, to: number): number | null => {
    if (banned.has(from * count * 2 + to)) return null;
    if (to === (from ^ 1)) return leaving[endNode(from)]!.length === 1 ? TURN_S : U_TURN_S;
    const degrees = Math.abs(((startAngle[to]! - endAngle[from]! + 540) % 360) - 180);
    return degrees > TURN_DEGREES ? TURN_S : 0;
  };

  const keyOf = (point: Point) => `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;
  const remember = <T>(cache: Map<string, T>, key: string, make: () => T): T => {
    const known = cache.get(key);
    if (known !== undefined) return known;
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    const made = make();
    cache.set(key, made);
    return made;
  };

  const snaps = new Map<string, Snap | null>();
  const snap = (point: Point): Snap | null =>
    remember(snaps, keyOf(point), () => {
      const x = (point.lng - originLng) * perLng;
      const y = (point.lat - originLat) * perLat;
      let best: Snap | null = null;
      let nearest = MAX_SNAP_M;
      for (let i = 0; i < count; i += 1) {
        if (network.edges[i]![3]! & 2) continue;
        const shape = shapes[i]!;
        const steps = along[i]!;
        for (let p = 1; p < steps.length; p += 1) {
          const ax = shape[p * 2 - 2]!;
          const ay = shape[p * 2 - 1]!;
          const dx = shape[p * 2]! - ax;
          const dy = shape[p * 2 + 1]! - ay;
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
          const distance = Math.hypot(x - ax - t * dx, y - ay - t * dy);
          if (distance < nearest) {
            nearest = distance;
            best = { edge: i, at: steps[p - 1]! + t * (steps[p]! - steps[p - 1]!) };
          }
        }
      }
      return best;
    });

  const grow = (from: Snap): Tree => {
    const size = count * 2;
    const tree: Tree = {
      from,
      entryS: new Float64Array(size).fill(Infinity),
      entryM: new Float64Array(size).fill(Infinity),
      parent: new Int32Array(size).fill(-1),
      seeded: new Uint8Array(size),
    };
    const endS = new Float64Array(size).fill(Infinity);
    const endM = new Float64Array(size).fill(Infinity);
    // Binary heap of [seconds, block]
    const heap: [number, number][] = [];
    const push = (seconds: number, directed: number) => {
      let i = heap.push([seconds, directed]) - 1;
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (heap[up]![0] <= heap[i]![0]) break;
        [heap[up], heap[i]] = [heap[i]!, heap[up]!];
        i = up;
      }
    };
    const pop = (): [number, number] => {
      const top = heap[0]!;
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        for (let i = 0; ; ) {
          let child = i * 2 + 1;
          if (child >= heap.length) break;
          if (child + 1 < heap.length && heap[child + 1]![0] < heap[child]![0]) child += 1;
          if (heap[i]![0] <= heap[child]![0]) break;
          [heap[i], heap[child]] = [heap[child]!, heap[i]!];
          i = child;
        }
      }
      return top;
    };
    const seed = (directed: number, meters: number) => {
      endM[directed] = meters;
      endS[directed] = meters * perMeter[from.edge]!;
      tree.seeded[directed] = 1;
      push(endS[directed]!, directed);
    };
    // Leaving the door, the bike can head either way (if the street goes both ways)
    seed(from.edge * 2, length[from.edge]! - from.at);
    if (!isOneway(from.edge)) seed(from.edge * 2 + 1, from.at);
    while (heap.length > 0) {
      const [seconds, directed] = pop();
      if (seconds > endS[directed]!) continue;
      for (const next of leaving[endNode(directed)]!) {
        const corner = turn(directed, next);
        if (corner === null) continue;
        const entry = seconds + corner;
        if (entry >= tree.entryS[next]!) continue;
        tree.entryS[next] = entry;
        tree.entryM[next] = endM[directed]!;
        tree.parent[next] = directed;
        const edge = next >> 1;
        const end = entry + length[edge]! * perMeter[edge]!;
        if (end < endS[next]!) {
          endS[next] = end;
          endM[next] = endM[directed]! + length[edge]!;
          tree.seeded[next] = 0;
          push(end, next);
        }
      }
    }
    return tree;
  };

  const trees = new Map<string, Tree>();
  const treeFrom = (point: Point, from: Snap): Tree => remember(trees, keyOf(point), () => grow(from));

  const arrive = (tree: Tree, to: Snap): Arrival | null => {
    let best: Arrival | null = null;
    const consider = (seconds: number, meters: number, by: number) => {
      if (Number.isFinite(seconds) && (!best || seconds < best.seconds)) best = { seconds, meters, by };
    };
    const pace = perMeter[to.edge]!;
    if (tree.from.edge === to.edge) {
      const ahead = to.at - tree.from.at;
      if (ahead >= 0 || !isOneway(to.edge)) consider(Math.abs(ahead) * pace, Math.abs(ahead), -1);
    }
    const forward = to.edge * 2;
    consider(tree.entryS[forward]! + to.at * pace, tree.entryM[forward]! + to.at, forward);
    if (!isOneway(to.edge)) {
      const rest = length[to.edge]! - to.at;
      consider(tree.entryS[forward + 1]! + rest * pace, tree.entryM[forward + 1]! + rest, forward + 1);
    }
    return best;
  };

  /** A piece of a block, from `a` to `b` meters of its beginning (backwards if a > b) */
  const piece = (edge: number, a: number, b: number): Point[] => {
    const shape = shapes[edge]!;
    const steps = along[edge]!;
    const [low, high] = a <= b ? [a, b] : [b, a];
    const spot = (at: number): Point => {
      let p = 1;
      while (p < steps.length - 1 && steps[p]! < at) p += 1;
      const t = (at - steps[p - 1]!) / (steps[p]! - steps[p - 1]! || 1);
      return toPoint(shape[p * 2 - 2]! + t * (shape[p * 2]! - shape[p * 2 - 2]!), shape[p * 2 - 1]! + t * (shape[p * 2 + 1]! - shape[p * 2 - 1]!));
    };
    const points = [spot(low)];
    for (let p = 0; p < steps.length; p += 1) if (steps[p]! > low && steps[p]! < high) points.push(toPoint(shape[p * 2]!, shape[p * 2 + 1]!));
    points.push(spot(high));
    return a <= b ? points : points.reverse();
  };

  const find = (from: Point, to: Point): { tree: Tree; target: Snap; arrival: Arrival } | null => {
    const start = snap(from);
    const target = snap(to);
    if (!start || !target) return null;
    const tree = treeFrom(from, start);
    const arrival = arrive(tree, target);
    return arrival && { tree, target, arrival };
  };

  return {
    meters: (from, to) => find(from, to)?.arrival.meters ?? null,
    route: (from, to) => {
      const found = find(from, to);
      if (!found) return null;
      const { tree, target, arrival } = found;
      const { from: start } = tree;
      const pieces: Point[][] = [];
      if (arrival.by === -1) pieces.push(piece(target.edge, start.at, target.at));
      else {
        pieces.push(piece(target.edge, arrival.by & 1 ? length[target.edge]! : 0, target.at));
        // Back from the end, block by block, to the one the start is on
        let directed = tree.parent[arrival.by]!;
        while (!tree.seeded[directed]) {
          const edge = directed >> 1;
          pieces.push(directed & 1 ? piece(edge, length[edge]!, 0) : piece(edge, 0, length[edge]!));
          directed = tree.parent[directed]!;
        }
        pieces.push(piece(start.edge, start.at, directed & 1 ? 0 : length[start.edge]!));
      }
      const points: Point[] = [];
      for (const part of pieces.reverse()) {
        for (const point of part) {
          const last = points[points.length - 1];
          if (!last || Math.abs(last.lat - point.lat) > 1e-7 || Math.abs(last.lng - point.lng) > 1e-7) points.push(point);
        }
      }
      return { meters: arrival.meters, seconds: arrival.seconds, points };
    },
  };
};
