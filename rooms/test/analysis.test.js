import { expect, test } from 'vitest';
import { countStudents, density, findAreas, imageSize } from '../../public/analysis.js';

const SQUARE = imageSize(1000, 1000);
// Repeatable scatter around a point
let seed = 1;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5;
const group = (n, nx, ny, { order = 1, from = 0, spread = 0.08 } = {}) => Array.from({ length: n }, (_, i) =>
  ({ nx: nx + random() * spread, ny: ny + random() * spread, order, student: from + i }));

test('a class split between two places gives two areas, not one in the middle', () => {
  const { areas, outside } = findAreas([...group(12, 0.25, 0.4), ...group(8, 0.75, 0.4, { from: 12 })], SQUARE);
  expect(areas.map(a => [a.label, a.students, a.share])).toEqual([['A', 12, 0.6], ['B', 8, 0.4]]);
  expect(areas[0].nx).toBeCloseTo(0.25, 1);
  expect(areas[1].nx).toBeCloseTo(0.75, 1);
  expect(outside).toBe(0);
});

test('one loose group stays one area', () => {
  for (let i = 0; i < 20; i++) expect(findAreas(group(25, 0.5, 0.5, { spread: 0.14 }), SQUARE).areas).toHaveLength(1);
});

test('single taps, and one student tapping twice, are not areas', () => {
  const alone = { nx: 0.9, ny: 0.9, order: 1, student: 99 };
  const { areas, outside } = findAreas([...group(5, 0.2, 0.2), alone, { ...alone, order: 2 }], SQUARE);
  expect(areas).toHaveLength(1);
  expect(outside).toBe(2);
});

test('shares count students, not taps', () => {
  const taps = [...group(4, 0.3, 0.3), ...group(4, 0.3, 0.3, { order: 2 }), ...group(4, 0.8, 0.8, { from: 4 })];
  const { areas } = findAreas(taps, SQUARE);
  expect(areas.map(a => [a.students, a.share])).toEqual([[4, 0.5], [4, 0.5]]);
  expect(areas[0].taps).toHaveLength(8);
  expect(countStudents(taps)).toBe(8);
});

test('handles no taps, taps on the edges and very wide images', () => {
  expect(findAreas([], SQUARE)).toEqual({ areas: [], outside: 0 });
  const corners = [0, 1].flatMap(nx => [0, 1].flatMap(ny => [1, 2].map(i => ({ nx, ny, order: 1, student: `${nx}${ny}${i}` }))));
  expect(findAreas(corners, SQUARE).areas).toHaveLength(4);
  // On a 4:1 image, the same fraction across is four times as far as down
  const pair = [{ nx: 0.45, ny: 0.5 }, { nx: 0.45, ny: 0.5 }, { nx: 0.55, ny: 0.5 }, { nx: 0.55, ny: 0.5 }].map((t, i) => ({ ...t, order: 1, student: i }));
  expect(findAreas(pair, imageSize(4000, 1000)).areas).toHaveLength(2);
  expect(findAreas(pair, SQUARE).areas).toHaveLength(1);
});

test('density counts taps at the same spot', () => {
  const { values } = density(Array(5).fill({ nx: 0.5, ny: 0.5 }), SQUARE, 0.05);
  expect(Math.max(...values)).toBeGreaterThan(4.8);
  expect(Math.max(...values)).toBeLessThanOrEqual(5);
});
