// Tests of the suggested trips (src/lib/routes.ts). Run: npm run test:repartos
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MAX_STOPS, planTrips, suggestTrip, type RouteStop } from '@/lib/routes';

const shop = { lat: -34.064, lng: -60.103 };
/** A stop `north` blocks north and `east` blocks east of the shop (a block ≈ 0.001°) */
const stop = (number: number, eta: string, north: number, east: number, driver: string | null = null): RouteStop => ({
  id: `o${number}`,
  number,
  eta,
  driver,
  lat: shop.lat + north * 0.001,
  lng: shop.lng + east * 0.001,
});
const ids = (stops: readonly RouteStop[]) => stops.map((s) => s.number);

test('nearby orders at the same time go together, in the shortest order from the shop', () => {
  const trips = planTrips(shop, [stop(3, '21:30', 6, 0), stop(1, '21:30', 2, 0), stop(2, '21:35', 4, 0)]);
  assert.equal(trips.length, 1);
  assert.deepEqual(ids(trips[0]!.stops), [1, 2, 3]);
  assert.equal(trips[0]!.number, 1);
  assert.equal(trips[0]!.eta, '21:30');
});

test('no more than MAX_STOPS orders in a trip', () => {
  const stops = [1, 2, 3, 4, 5].map((n) => stop(n, '21:30', n, 0));
  const trips = planTrips(shop, stops);
  assert.equal(trips.length, 2);
  assert.equal(trips[0]!.stops.length, MAX_STOPS);
  assert.deepEqual(ids(trips[1]!.stops), [5]);
});

test('more than 15 minutes apart, separate trips', () => {
  const trips = planTrips(shop, [stop(1, '21:00', 2, 0), stop(2, '21:16', 2, 1)]);
  assert.equal(trips.length, 2);
});

test('15 minutes apart still goes together', () => {
  assert.equal(planTrips(shop, [stop(1, '21:00', 2, 0), stop(2, '21:15', 2, 1)]).length, 1);
});

test('far apart (opposite sides of town), separate trips', () => {
  assert.equal(planTrips(shop, [stop(1, '21:30', 8, 0), stop(2, '21:30', -8, 0)]).length, 2);
});

test('different drivers never share a trip; no driver goes with anyone', () => {
  assert.equal(planTrips(shop, [stop(1, '21:30', 2, 0, 'Tomás'), stop(2, '21:30', 3, 0, 'Alejandro')]).length, 2);
  const trips = planTrips(shop, [stop(1, '21:30', 2, 0, 'Tomás'), stop(2, '21:30', 3, 0)]);
  assert.equal(trips.length, 1);
  assert.equal(trips[0]!.driver, 'Tomás');
});

test('drivers compare without case', () => {
  assert.equal(planTrips(shop, [stop(1, '21:30', 2, 0, 'tomás'), stop(2, '21:30', 3, 0, 'Tomás')]).length, 1);
});

test('orders without a valid time are left out', () => {
  const trips = planTrips(shop, [stop(1, '', 2, 0), stop(2, '25:00', 2, 0), stop(3, '21:30', 2, 0)]);
  assert.deepEqual(trips.flatMap((t) => ids(t.stops)), [3]);
});

test('same input, same trips (deterministic, order of the list does not matter)', () => {
  const stops = [stop(1, '21:30', 2, 0), stop(2, '21:30', -3, 1), stop(3, '21:40', 3, 1), stop(4, '21:45', -2, 2)];
  assert.deepEqual(planTrips(shop, stops), planTrips(shop, [...stops].reverse()));
});

test('a reason in every trip', () => {
  const [together, alone] = planTrips(shop, [stop(1, '21:30', 2, 0), stop(2, '21:30', 3, 0), stop(3, '22:30', 2, 0)]);
  assert.match(together!.reason, /Paradas a .* salen a las 21:30/);
  assert.match(alone!.reason, /^Solo/);
});

test('suggests the nearby trip with its time', () => {
  const stops = [stop(1, '21:30', 2, 0), stop(2, '22:00', -6, 0)];
  const suggestion = suggestTrip(shop, stops, { id: 'n', number: 9, driver: null, lat: shop.lat + 0.003, lng: shop.lng }, 20 * 60);
  assert.ok(suggestion);
  assert.equal(suggestion.eta, '21:30');
  assert.equal(suggestion.trip.number, 1);
  assert.match(suggestion.reason, /del #1/);
});

test('no suggestion for a trip leaving in less than 20 minutes', () => {
  const stops = [stop(1, '21:30', 2, 0)];
  const candidate = { id: 'n', number: 9, driver: null, lat: shop.lat + 0.003, lng: shop.lng };
  assert.equal(suggestTrip(shop, stops, candidate, 21 * 60 + 15), null);
  assert.ok(suggestTrip(shop, stops, candidate, 21 * 60 + 10));
});

test('no suggestion for a full trip or one too far', () => {
  const full = [1, 2, 3, 4].map((n) => stop(n, '21:30', n, 0));
  assert.equal(suggestTrip(shop, full, { id: 'n', number: 9, driver: null, lat: shop.lat + 0.0025, lng: shop.lng }, 20 * 60), null);
  assert.equal(suggestTrip(shop, [stop(1, '21:30', 8, 0)], { id: 'n', number: 9, driver: null, lat: shop.lat - 0.008, lng: shop.lng }, 20 * 60), null);
});

test('the suggested order really lands in that trip once confirmed at that time', () => {
  const stops = [stop(1, '21:30', 2, 0), stop(2, '21:40', 3, 0), stop(3, '21:50', -5, 0)];
  const candidate = { id: 'n', number: 9, driver: null, lat: shop.lat + 0.0025, lng: shop.lng };
  const suggestion = suggestTrip(shop, stops, candidate, 20 * 60);
  assert.ok(suggestion);
  const after = planTrips(shop, [...stops, { ...candidate, eta: suggestion.eta }]);
  const landed = after.find((t) => t.stops.some((s) => s.id === 'n'));
  assert.ok(landed);
  for (const s of suggestion.trip.stops) assert.ok(landed.stops.some((x) => x.id === s.id));
});

test('the candidate is not compared with itself if it is already in the list', () => {
  const stops = [stop(1, '21:30', 2, 0), stop(9, '21:30', 2.5, 0)];
  const suggestion = suggestTrip(shop, stops, { id: 'o9', number: 9, driver: null, lat: shop.lat + 0.0025, lng: shop.lng }, 20 * 60);
  assert.ok(suggestion);
  assert.deepEqual(ids(suggestion.trip.stops), [1]);
});

test('a house on the way to a farther one goes in the same trip, whichever order came first', () => {
  // As it happened with #232 and #233: 900 m and 2,2 km from the shop, by the same street
  for (const [first, second] of [[6, 15], [15, 6]] as const) {
    const trips = planTrips(shop, [stop(232, '21:00', first, 0), stop(233, '21:00', second, 0)]);
    assert.equal(trips.length, 1);
    assert.deepEqual(trips[0]!.stops.map((s) => s.lat), [shop.lat + 0.006, shop.lat + 0.015]);
  }
});

test('the suggested time also counts the detour, not the longer way', () => {
  const suggestion = suggestTrip(shop, [stop(1, '21:30', 6, 0)], { id: 'n', number: 9, driver: null, lat: shop.lat + 0.015, lng: shop.lng }, 20 * 60);
  assert.equal(suggestion?.eta, '21:30');
  assert.ok(suggestion.extraMeters < 1);
});
