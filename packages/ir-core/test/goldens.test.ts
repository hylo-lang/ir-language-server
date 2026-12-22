import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { goldenFile, goldens } from './goldens.ts';

test('the core computes what is recorded; if a change is intended, run `npm run bless`', () => {
  const expected = readFileSync(goldenFile, 'utf8').split('\n');
  const observed = goldens().split('\n');
  expect(observed.length).toBe(expected.length);
  observed.forEach((o, i) => expect(o, `line ${i + 1}`).toBe(expected[i]));
});
