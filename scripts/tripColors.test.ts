// Tests of the trips' colors (src/lib/tripColors.ts). Run: npm run test:repartos
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { colorOfTrip, colorTrips, TRIP_COLORS } from '@/lib/tripColors';

test('up to six trips, six different colors; the first ones are the most different', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  colorTrips(ids);
  assert.deepEqual(ids.map(colorOfTrip), [...TRIP_COLORS]);
});

test('a trip keeps its color when another leaves, and the free one goes to the next', () => {
  colorTrips([]);
  colorTrips(['a', 'b', 'c']);
  colorTrips(['b', 'c']);
  assert.deepEqual(['b', 'c'].map(colorOfTrip), [TRIP_COLORS[1], TRIP_COLORS[2]]);
  colorTrips(['b', 'c', 'd']);
  assert.equal(colorOfTrip('d'), TRIP_COLORS[0]);
});

test('past six, they repeat evenly', () => {
  colorTrips([]);
  const ids = Array.from({ length: 8 }, (_, i) => `t${i}`);
  colorTrips(ids);
  assert.equal(new Set(ids.slice(0, 6).map(colorOfTrip)).size, 6);
  assert.notEqual(colorOfTrip('t6'), colorOfTrip('t7'));
});
