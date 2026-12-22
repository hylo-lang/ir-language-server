import { corpus, dump, type Case } from '../../../equivalence/dump.ts';
import { generate } from '../../../equivalence/generate.ts';

/** Where the cases and what the core computes about them are recorded, for both cores to check. */
export const goldenFile: URL = new URL('../../../conformance/expected.jsonl', import.meta.url);

/** Returns the recorded lines: a case and its description, as an array. */
export function goldens(): string {
  const printed = corpus()
    .filter((f) => f.text.length < 8000)
    .map((f): Case => ({
      text: f.text,
      dialect: f.dialect,
      maxLanes: [2, 20],
      newNames: ['x', 'r1'],
      stride: 4
    }));
  const random = Array.from({ length: 250 }, (_, i) => generate(i)).filter(
    (c) => c.text.length < 600
  );
  return [...printed, ...random].map((c) => `[${JSON.stringify(c)},${dump(c)}]\n`).join('');
}
