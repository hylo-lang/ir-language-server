import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  IRModule,
  Slice,
  columnWidth,
  distanceColor,
  distanceStep,
  laneGeometry,
  laneSVG,
  sliceView
} from '../src/index.ts';

const text =
  'fun f(let %p0: S) {\n%b0:\n  %r0 = access [let] %p0\n  %r1 = end %r0\n  %r2 = end %p0\n}';

/** Returns the view of the slice of the value first named `name`, in `text`. */
function view(name: string) {
  return sliceView(new Slice(new IRModule(text, 'hylo').values.find((v) => v.name === name)!));
}

test('only the names of the slice are emphasized', () => {
  // The use of `%p0` by `%r2` is not on the way to `%r0`.
  assert.deepEqual(
    [...view('%r0').names].map(([o, d]) => [o.value.name, o.line, d]),
    [
      ['%r0', 2, 0],
      ['%r0', 3, 0],
      ['%p0', 2, -1],
      ['%p0', 0, -1],
      ['%r1', 3, 1]
    ]
  );
});

test('lanes go from a definition to its last use', () => {
  const lane = [...view('%p0').marks].map(([l, ms]) => [l, ms.find((m) => m.distance === 0)]);
  const mark = { index: 1, distance: 0 };
  assert.deepEqual(lane, [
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
  assert.equal(size(0), size(20));
  assert.ok(size(0).includes(`width="${columnWidth}" height="20"`));
  assert.ok(laneGeometry(20, 20).spacing < laneGeometry(10, 20).spacing);
});

test('lanes are drawn in the colors of the caller', () => {
  const { marks, laneCount } = view('%r0');
  const svg = laneSVG(marks.get(3)!, 1, laneGeometry(laneCount, 20), (d) => `var(--d${d})`);
  assert.ok(svg.includes('stroke="var(--d0)"') && svg.includes('fill="var(--d1)"'));
});

test('far distances have the last color', () => {
  assert.deepEqual([-99, -6, 0, 6, 99].map(distanceStep), [-6, -6, 0, 6, 6]);
  assert.equal(distanceColor(-99), distanceColor(-6));
  assert.notEqual(distanceColor(5), distanceColor(6));
});
