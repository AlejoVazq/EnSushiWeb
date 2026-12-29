// Tests of the router (src/lib/streets.ts), on a made-up grid and on the real network. Run: npm run test:repartos
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { planTrips, streetMeters, STREET_FACTOR, type Point } from '@/lib/routes';
import { createStreets, type StreetNetwork } from '@/lib/streets';

const origin = [-34.12, -60.17];
/** 3 × 3 corners, 0.001° apart. Corner (row, column) is row * 3 + column; rows go north, columns east */
const grid = (edges: number[][], bans: number[][] = []): StreetNetwork => ({
  source: '',
  date: '',
  origin,
  nodes: [0, 1, 2].flatMap((row) => [0, 1, 2].flatMap((column) => [row * 1000, column * 1000])),
  edges,
  bans,
});
const at = (row: number, column: number): Point => ({ lat: origin[0]! + row * 0.001, lng: origin[1]! + column * 0.001 });
const both = (a: number, b: number) => [a, b, 30, 0];
const oneway = (a: number, b: number) => [a, b, 30, 1];
const LAT_BLOCK = 111.19;
const LNG_BLOCK = 92.08;
const near = (actual: number | null | undefined, expected: number, tolerance = 1) =>
  assert.ok(actual != null && Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`);

/** All the streets, both ways: 0–5 east-west, 6–11 north-south */
const FULL = [both(0, 1), both(1, 2), both(3, 4), both(4, 5), both(6, 7), both(7, 8), both(0, 3), both(3, 6), both(1, 4), both(4, 7), both(2, 5), both(5, 8)];

test('it goes by the streets, not across the block', () => {
  const route = createStreets(grid(FULL)).route(at(0, 0.5), at(1, 1.5));
  near(route?.meters, LNG_BLOCK + LAT_BLOCK);
  assert.ok(route);
  near(route.points[0]!.lng, at(0, 0.5).lng, 1e-6);
  near(route.points.at(-1)!.lat, at(1, 1.5).lat, 1e-6);
});

test('a one-way street is only taken its way: going and coming back differ', () => {
  const streets = createStreets(grid([oneway(0, 1), both(1, 4), both(4, 3), both(3, 0)]));
  near(streets.meters(at(0, 0.25), at(0, 0.75)), LNG_BLOCK / 2);
  near(streets.meters(at(0, 0.75), at(0, 0.25)), LNG_BLOCK * 1.5 + LAT_BLOCK * 2);
  const back = streets.route(at(0, 0.75), at(0, 0.25));
  assert.equal(back?.points.length, 6);
});

test('a forbidden turn is avoided', () => {
  const from = at(0, 0.5);
  const to = at(0.5, 1);
  near(createStreets(grid(FULL)).meters(from, to), (LNG_BLOCK + LAT_BLOCK) / 2);
  // Coming east by 0→1, no turning north by 1→4
  const around = createStreets(grid(FULL, [[0, 16]])).meters(from, to);
  near(around, LNG_BLOCK * 1.5 + LAT_BLOCK * 1.5);
});

test('between ways just as long, the one with fewer turns', () => {
  const route = createStreets(grid(FULL)).route(at(0, 0.5), at(1.5, 2));
  assert.ok(route);
  const corners = route.points.filter((point, i) => {
    const [a, b] = [route.points[i - 1], route.points[i + 1]];
    return a && b && Math.abs((b.lat - point.lat) * (point.lng - a.lng) - (b.lng - point.lng) * (point.lat - a.lat)) > 1e-9;
  });
  assert.equal(corners.length, 1);
});

test('a point far from every street has no route', () => {
  assert.equal(createStreets(grid(FULL)).route(at(0, 0), at(20, 20)), null);
});

test('trips are ordered by the distance they are given', () => {
  const stop = (number: number, column: number) => ({ id: `o${number}`, number, eta: '21:30', driver: null, ...at(0, column) });
  const byNumber = (_: Point, to: Point) => (to.lng > at(0, 1.5).lng ? 10 : 500);
  const [trip] = planTrips(at(0, 0), [stop(1, 1), stop(2, 2)], byNumber);
  assert.equal(trip?.meters, 510);
});

const real = JSON.parse(readFileSync(new URL('../src/data/calles.json', import.meta.url), 'utf8')) as StreetNetwork;

test('the real network: every address in town is reachable from any other, and the line matches the meters', () => {
  const streets = createStreets(real);
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const spots = Array.from({ length: 60 }, () => {
    const node = Math.floor(random() * (real.nodes.length / 2));
    return { lat: real.origin[0]! + real.nodes[node * 2]! / 1e6 + (random() - 0.5) * 0.0005, lng: real.origin[1]! + real.nodes[node * 2 + 1]! / 1e6 + (random() - 0.5) * 0.0005 };
  });
  for (const from of spots) {
    for (const to of spots) {
      const route = streets.route(from, to);
      if (!route) {
        // Only right if one of them really is far from any street with doors
        assert.ok(!streets.route(from, from) || !streets.route(to, to), `sin camino de ${JSON.stringify(from)} a ${JSON.stringify(to)}`);
        continue;
      }
      let drawn = 0;
      for (let i = 1; i < route.points.length; i += 1) drawn += streetMeters(route.points[i - 1]!, route.points[i]!) / STREET_FACTOR;
      assert.ok(Math.abs(drawn - route.meters) < 1 + route.meters * 0.005, `${drawn} ≠ ${route.meters}`);
    }
  }
});
