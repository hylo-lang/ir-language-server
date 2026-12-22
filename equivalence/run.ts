// Checks that the JavaScript and Swift cores compute the same, on the corpus and on random inputs.
//
// Usage: node equivalence/run.ts [--cases n] [--seed n] [--workers n] [--dump path] [--no-shrink]

import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import type { Readable } from 'node:stream';
import { parseArgs } from 'node:util';
import { corpus, dump, type Case } from './dump.ts';
import { generate } from './generate.ts';

const { values: options } = parseArgs({
  options: {
    cases: { type: 'string', default: '20000' },
    seed: { type: 'string', default: String(Date.now() % 1e9) },
    workers: { type: 'string', default: String(Math.min(6, availableParallelism())) },
    'no-shrink': { type: 'boolean', default: false },
    dump: { type: 'string', default: '.build/release/ir-core-dump' }
  }
});

/** A process running the Swift core. */
class SwiftCore {
  private readonly process = spawn(options.dump, { stdio: ['pipe', 'pipe', 'inherit'] });
  private readonly lines = lines(this.process.stdout);

  /** Returns the description of `c` as JSON, whose keys are sorted. */
  async dump(c: Case): Promise<string> {
    this.process.stdin.write(JSON.stringify(c) + '\n');
    const { value, done } = await this.lines.next();
    if (done) throw new Error(`The Swift core crashed on ${JSON.stringify(c)}`);
    // Encoders escape characters differently.
    return JSON.stringify(JSON.parse(value));
  }

  close() {
    this.process.stdin.end();
  }
}

/** Yields the lines of `stream`, which only line feeds end, unlike those of `node:readline`. */
async function* lines(stream: Readable): AsyncGenerator<string, undefined> {
  let chunks: string[] = [];
  for await (const chunk of stream.setEncoding('utf8') as AsyncIterable<string>) {
    const parts = chunk.split('\n');
    for (const p of parts.slice(0, -1)) {
      yield [...chunks, p].join('');
      chunks = [];
    }
    chunks.push(parts.at(-1)!);
  }
  return undefined;
}

/** Returns `c` without the lines, then the characters, that can be removed with the cores differing. */
async function shrink(c: Case, swift: SwiftCore): Promise<Case> {
  for (const separator of ['\n', '']) {
    let parts = c.text.split(separator);
    // Remove halves first, then ever smaller chunks.
    for (let n = parts.length >> 1; n > 0; n >>= 1) {
      for (let i = parts.length - n; i > -n; i -= n) {
        const kept = parts.toSpliced(Math.max(0, i), n + Math.min(0, i));
        const smaller = { ...c, text: kept.join(separator).toWellFormed() };
        if (dump(smaller) !== (await swift.dump(smaller))) {
          c = smaller;
          parts = kept;
        }
      }
    }
  }
  return c;
}

const total = Number(options.cases);
const seed = Number(options.seed);
const files = corpus();
let next = -files.length;
let slices = 0;
let failed = false;

/** Compares the cores on the inputs that no other worker took, until one differs. */
async function work() {
  const swift = new SwiftCore();
  while (next < total && !failed) {
    const i = next++;
    const f = files[i + files.length];
    const c: Case = f
      ? { text: f.text, dialect: f.dialect, maxLanes: [3, 20], newNames: ['x', 'r1'], stride: 1 }
      : generate(seed + i);
    const expected = dump(c);
    if (expected !== (await swift.dump(c))) {
      failed = true;
      const s = options['no-shrink'] ? c : await shrink(c, swift);
      console.error(`The cores differ on ${f ? f.name : `seed ${seed + i}`}, on this input:`);
      console.error(JSON.stringify(s, null, 2));
      console.error(`JavaScript: ${dump(s)}\nSwift:      ${await swift.dump(s)}`);
    }
    slices += JSON.parse(expected).slices.length;
  }
  swift.close();
}

await Promise.all(Array.from({ length: Number(options.workers) }, work));
if (failed) process.exit(1);
console.log(
  `The cores agree on ${files.length} files and ${total} random texts from seed ${seed}, with ${slices} slices.`
);
