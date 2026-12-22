import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { goldenFile, goldens } from './goldens.ts';

test('the core computes what is recorded; if a change is intended, run `npm run bless`', () => {
  const expected = readFileSync(goldenFile, 'utf8').split('\n');
  const observed = goldens().split('\n');
  assert.equal(observed.length, expected.length);
  observed.forEach((o, i) => assert.equal(o, expected[i], `line ${i + 1}`));
});
