import { expect, test } from 'vitest';
import { IRModule, Slice } from '../src/index.ts';
import {
  columnWidth,
  distanceColor,
  distanceStep,
  laneGeometry,
  laneSVG,
  sliceView
} from '../src/view.ts';

const text =
  'fun f(let %p0: S) {\n%b0:\n  %r0 = access [let] %p0\n  %r1 = end %r0\n  %r2 = end %p0\n}';

/** Returns the view of the slice of the value first named `name`, in `text`. */
function view(name: string) {
  return sliceView(new Slice(new IRModule(text, 'hylo').values.find((v) => v.name === name)!));
}

test('only the names of the slice are emphasized', () => {
  // The use of `%p0` by `%r2` is not on the way to `%r0`.
  expect([...view('%r0').names].map(([o, d]) => [o.value.name, o.line, d])).toEqual([
    ['%r0', 2, 0],
    ['%r0', 3, 0],
    ['%p0', 2, -1],
    ['%p0', 0, -1],
    ['%r1', 3, 1]
  ]);
});

test('lanes go from a definition to its last use', () => {
  const lane = [...view('%p0').marks].map(([l, ms]) => [l, ms.find((m) => m.distance === 0)]);
  const mark = { index: 1, distance: 0 };
  expect(lane).toEqual([
    [0, { ...mark, up: false, down: true, event: 'definition' }],
    [1, { ...mark, up: true, down: true, event: undefined }],
    [2, { ...mark, up: true, down: true, event: 'use' }],
    [3, { ...mark, up: true, down: true, event: undefined }],
    [4, { ...mark, up: true, down: false, event: 'use' }]
  ]);
});

test('images have the same size with any number of lanes', () => {
  const size = (n: number) =>
    /^<svg [^>]*>/.exec(laneSVG([], 0, laneGeometry(n, 20), distanceColor))![0];
  expect(size(0)).toBe(size(20));
  expect(size(0).includes(`width="${columnWidth}" height="20"`)).toBe(true);
  expect(laneGeometry(20, 20).spacing < laneGeometry(10, 20).spacing).toBe(true);
});

test('lanes are drawn in the colors of the caller', () => {
  const { marks, laneCount } = view('%r0');
  const svg = laneSVG(marks.get(3)!, 1, laneGeometry(laneCount, 20), (d) => `var(--d${d})`);
  expect(svg.includes('stroke="var(--d0)"') && svg.includes('fill="var(--d1)"')).toBe(true);
});

test('far distances have the last color', () => {
  expect([-99, -6, 0, 6, 99].map(distanceStep)).toEqual([-6, -6, 0, 6, 6]);
  expect(distanceColor(-99)).toBe(distanceColor(-6));
  expect(distanceColor(5)).not.toBe(distanceColor(6));
});
