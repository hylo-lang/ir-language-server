// Checks that renaming a value of LLVM IR does not change what clang compiles it to.
//
// Usage: node equivalence/recompile.ts
//
// The IR was printed by clang 21, and older versions may not read it.

import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { IRModule } from '../packages/ir-core/src/index.ts';
import { corpus } from './dump.ts';

/** Returns the object code of `text`, in hexadecimal; throws if it is invalid. */
function compiled(text: string): Promise<string> {
  const clang = spawn('clang', ['-Wno-everything', '-x', 'ir', '-', '-c', '-O0', '-o', '-']);
  const output: Buffer[] = [];
  let errors = '';
  clang.stdout.on('data', (d: Buffer) => output.push(d));
  clang.stderr.on('data', (d: Buffer) => (errors += d));
  clang.stdin.end(text);
  return new Promise((done, fail) => {
    clang.on('error', fail);
    clang.on('close', (status) => {
      if (status === 0) done(Buffer.concat(output).toString('hex'));
      else fail(new Error(errors));
    });
  });
}

const checks: (() => Promise<void>)[] = [];
const failures: string[] = [];
for (const { name, text } of corpus().filter((f) => f.name.startsWith('clang-'))) {
  const expected = await compiled(text);
  const m = new IRModule(text, 'llvm');
  let renamed = 0;
  for (const v of m.values) {
    const edits = m.rename(v, 'zz');
    if (edits === undefined) continue;
    renamed++;
    const lines = text.split('\n');
    for (const e of edits.toReversed()) {
      lines[e.line] = lines[e.line]!.slice(0, e.start) + e.text + lines[e.line]!.slice(e.end);
    }
    checks.push(async () => {
      const problem = await compiled(lines.join('\n')).then(
        (o) => (o === expected ? undefined : 'The object code differs.'),
        (e: Error) => e.message
      );
      if (problem) failures.push(`${name}: ${v.name} of ${m.signatures[v.function]}: ${problem}`);
    });
  }
  console.log(`${name}: ${renamed} of ${m.values.length} values can be renamed.`);
  // Refusing to rename would hide mistakes.
  if (renamed < 0.85 * m.values.length) failures.push(`${name}: too few values can be renamed.`);
}

await Promise.all(
  Array.from({ length: Math.min(8, availableParallelism()) }, async () => {
    for (let c = checks.pop(); c !== undefined; c = checks.pop()) await c();
  })
);
for (const f of failures) console.error(f);
console.log(failures.length === 0 ? 'Every renaming preserves the object code.' : 'Failed.');
process.exit(failures.length === 0 ? 0 : 1);
