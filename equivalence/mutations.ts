// Checks that `run.ts` notices deliberate mistakes in the JavaScript core.
//
// Usage: node equivalence/mutations.ts

import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** The mistakes: a file, code occurring once in it, and its replacement. */
const mutations: [file: string, code: string, replacement: string][] = [
  ['scanner', "line[i] === ';'", "line[i] === '#'"],
  ['scanner', "line[i] === '/' && line[i + 1] === '/'", "line[i] === '/'"],
  ['scanner', 'j < 0 ? undefined : j + 1', 'j < 0 ? line.length : j + 1'],
  ['scanner', "c === ' ' || c === '\\t'", 'c !== undefined && /\\s/.test(c)'],
  ['scanner', " || c === '-' || c === '$' || c === '.'", " || c === '-' || c === '$'"],
  ['scanner', 'isDigit(line[start]) ? isDigit : isLLVMName', 'isLLVMName'],
  [
    'scanner',
    "if (c === ')' || c === ']' || c === '}') depth--",
    "if (c === ')' || c === ']') depth--"
  ],
  ['model', 'text.split(/\\r?\\n/)', "text.split('\\n')"],
  ['model', "s.code === ''", "s.code === ' '"],
  ['model', 'depth += s.depth', 'depth = s.depth'],
  ['scanner', "'blockaddress(', ", ''],
  ['scanner', ", 'uselistorder_bb '", ''],
  ['scanner', "line[end] === ','", 'true'],
  ['model', 'if (skipWhile(line, 0, isBlank) === line.length) current', 'current'],
  ['model', '!n.isQualified && ', ''],
  ['model', 'return !this.qualifiedNames.has(v.name)', 'return true'],
  ['model', 'v.definition === undefined || ', ''],
  ['model', ' || this.types.has(v.name)', ''],
  ['model', "v.kind === 'parameter' &&", ''],
  ['model', 'w.function === v.function && !w.definition', '!w.definition'],
  ['model', ' && renamed !== v.name', ''],
  ['slice', ' && !this.lineDistance.has(line)', ''],
  ['model', 'column <= o.end', 'column < o.end'],
  ['model', 'value.definition === undefined', 'true'],
  ['model', ' && !isWord(s.code[j + 4])', ''],
  ['model', 'n?.start === indentation', 'n !== undefined'],
  ['model', 'w !== v && w.function === v.function', 'w !== v'],
  ['model', 'spellings.some((s) => this.types.has(s)) || ', ''],
  ['model', '[renamed, `%"${bare}"`]', '[renamed]'],
  ['model', 'hasSigil ? renamed : bare', 'renamed'],
  ['model', "s.code.startsWith('to label '", "s.code.startsWith('to '"],
  ['model', 'end === code.length - 1 && ', ''],
  [
    'slice',
    '(this.lineDistance.get(u.line) ?? 0) <= 0',
    '(this.lineDistance.get(u.line) ?? 0) === 0'
  ],
  ['slice', '(this.lineDistance.get(u.line) ?? 0) <= 0', 'true'],
  ['slice', '(this.distance.get(r) ?? 1) <= 0', '(this.distance.get(r) ?? 1) < 0'],
  ['slice', 'distance >= 0 ? value.uses', 'distance > 0 ? value.uses'],
  ['slice', 'if (v.definition) this.lineDistance.set(v.definition.line, 0);', ''],
  ['lane-layout', 'lines.length < 2', 'lines.length < 3'],
  ['lane-layout', ' || a.first - b.first', ''],
  ['lane-layout', 'lanes[middle]!.first <= l.last', 'lanes[middle]!.first < l.last'],
  ['lane-layout', 'lanes[low - 1]!.last >= l.first', 'lanes[low - 1]!.last > l.first'],
  ['lane-layout', 'lanes.splice(low, 0, l)', 'lanes.push(l)'],
  ['lane-layout', 'to > -from', 'to >= -from'],
  ['lane-layout', 'count > maxLanes', 'count >= maxLanes'],
  ['lane-layout', 'width - 1 - sublane', 'sublane'],
  ['lane-layout', '=== closer', '!== closer'],
  ['lane-layout', 'Math.min(a, b), placed[0] ?? 0', 'Math.max(a, b), placed[0] ?? 0']
];

/** Returns `true` iff the cores are found to differ after applying mutation `i`. */
async function isDetected(i: number): Promise<boolean> {
  const [file, code, replacement] = mutations[i]!;
  const directory = mkdtempSync(join(tmpdir(), 'ir-mutation-'));
  try {
    for (const d of [
      'equivalence',
      'conformance',
      'packages/ir-core/src',
      'packages/ir-core/package.json',
      'package.json'
    ]) {
      cpSync(d, join(directory, d), { recursive: true });
    }
    const path = join(directory, `packages/ir-core/src/${file}.ts`);
    const parts = readFileSync(path, 'utf8').split(code);
    if (parts.length !== 2) throw new Error(`${file}.ts must contain exactly one: ${code}`);
    writeFileSync(path, parts.join(replacement));
    const dump = resolve('.build/release/ir-core-dump');
    const args = [
      'equivalence/run.ts',
      '--cases',
      '3000',
      '--seed',
      '1',
      '--workers',
      '1',
      '--no-shrink',
      '--dump',
      dump
    ];
    return await new Promise((done, fail) =>
      execFile('node', args, { cwd: directory, maxBuffer: 1 << 28 }, (error, _, stderr) => {
        // An exception would be a mistake in the mutation, not a difference.
        if (error && !stderr.startsWith('The cores differ')) fail(new Error(stderr));
        else done(error !== null);
      })
    );
  } finally {
    rmSync(directory, { recursive: true });
  }
}

let next = 0;
const missed: string[] = [];
await Promise.all(
  Array.from({ length: 8 }, async () => {
    while (next < mutations.length) {
      const i = next++;
      if (!(await isDetected(i))) missed.push(mutations[i]!.join(' | '));
    }
  })
);
console.log(`${mutations.length - missed.length} of ${mutations.length} mistakes were noticed.`);
for (const m of missed) console.log(`Missed: ${m}`);
process.exit(missed.length === 0 ? 0 : 1);
