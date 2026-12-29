// Tests of the side by side lines (src/lib/lanes.ts). Run: npm run test:repartos
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { separateLines, type XY } from '@/lib/lanes';

const line = (...points: [number, number][]): XY[] => points.map(([x, y]) => ({ x, y }));
const flat = (points: readonly XY[] | undefined) => points?.map(({ x, y }) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);

test('one route stays where it is', () => {
  assert.deepEqual(flat(separateLines([{ id: 'a', lines: [line([0, 0], [100, 0])] }], 8).get('a')?.[0]), [[0, 0], [100, 0]]);
});

test('one that ends halfway along another: apart while they share the street, back on it after', () => {
  const result = separateLines([{ id: 'a', lines: [line([0, 0], [50, 0])] }, { id: 'b', lines: [line([0, 0], [100, 0])] }], 8);
  assert.deepEqual(flat(result.get('a')?.[0]), [[0, -4], [50, -4]]);
  assert.deepEqual(flat(result.get('b')?.[0]), [[0, 4], [50, 4], [50, 0], [100, 0]]);
});

test('opposite ways on the same street still go apart', () => {
  const result = separateLines([{ id: 'a', lines: [line([0, 0], [100, 0])] }, { id: 'b', lines: [line([100, 0], [0, 0])] }], 8);
  assert.deepEqual(flat(result.get('a')?.[0]), [[0, -4], [100, -4]]);
  assert.deepEqual(flat(result.get('b')?.[0]), [[100, 4], [0, 4]]);
});

test('around a corner together, they keep the distance and never cross', () => {
  const path = line([0, 0], [100, 0], [100, 100]);
  const result = separateLines([{ id: 'a', lines: [path] }, { id: 'b', lines: [path] }], 8);
  assert.deepEqual(flat(result.get('a')?.[0]), [[0, -4], [104, -4], [104, 100]]);
  assert.deepEqual(flat(result.get('b')?.[0]), [[0, 4], [96, 4], [96, 100]]);
});

test('streets that only cross are not moved', () => {
  const result = separateLines([{ id: 'a', lines: [line([0, 0], [100, 0])] }, { id: 'b', lines: [line([50, -50], [50, 50])] }], 8);
  assert.deepEqual(flat(result.get('a')?.[0]), [[0, 0], [100, 0]]);
  assert.deepEqual(flat(result.get('b')?.[0]), [[50, -50], [50, 50]]);
});
