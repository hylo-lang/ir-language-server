// Random inputs on which to compare the two cores.

import type { Dialect } from '../packages/ir-core/src/index.ts';
import { corpus, type Case } from './dump.ts';

/** A source of random choices, determined by its seed. */
export class Random {
  private state: number;

  constructor(seed: number) {
    this.state = seed | 0;
  }

  /** Returns an integer in `0..<n`. */
  below(n: number): number {
    // Mulberry32.
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  }

  /** Returns `true` with a probability of one in `n`. */
  oneIn(n: number): boolean {
    return this.below(n) === 0;
  }

  pick<T>(xs: readonly T[]): T {
    return xs[this.below(xs.length)]!;
  }

  /** Returns fewer than `n` results of `f`. */
  some<T>(n: number, f: (i: number) => T): T[] {
    return Array.from({ length: this.below(n) }, (_, i) => f(i));
  }
}

const files = corpus();

/** Fragments that matter to either parser, and others that look like them. */
const fragments = [
  ...[
    '%',
    '%r0',
    '%r1',
    '%p0',
    '%b0',
    '%0',
    '%1',
    '%12x',
    '%x.y',
    '%$a-b',
    '%"a b"',
    '%"a;b"',
    '%_',
    '%é'
  ],
  ...[
    '"',
    '"a//b"',
    '"%r0"',
    '//',
    '/',
    ';',
    '\\"',
    "'",
    '@"f;g"',
    'blockaddress(@f, %0)',
    'blockaddress(@f)%0',
    'blockaddress(@"f;g",',
    'uselistorder_bb @f, %1',
    '; c',
    'c"\\22"',
    '#',
    ':',
    '=',
    ' = '
  ],
  ...[
    '(',
    ')',
    '[',
    ']',
    '{',
    '}',
    '<{',
    '}>',
    ',',
    ' ',
    '  ',
    '\t',
    '\r',
    '\u00a0',
    '\u2028',
    '\ufeff'
  ],
  ...[
    'fun ',
    'define ',
    'declare ',
    'global ',
    ' {',
    'type',
    'type ',
    'typed',
    'to label ',
    'unwind label '
  ],
  ...['é', 'e\u0301', '𝄞', '%r0:', '4:', 'exit:', '"q r":', '-1:', 'switch', 'label %b0', 'x']
];

/** Returns lines made of random fragments, inside a function more often than not. */
function soup(r: Random, dialect: Dialect): string {
  const line = () => r.some(9, () => r.pick(fragments)).join('');
  const chunks = Array.from({ length: 1 + r.below(4) }, () => {
    const header = (dialect === 'llvm' ? 'define ' : 'fun ') + line() + ' {';
    const body = r.some(12, () => (r.oneIn(3) ? '' : '  ') + line());
    return r.oneIn(5) ? body : [header, ...body, ...(r.oneIn(8) ? [] : ['}'])];
  });
  return chunks.flat().join(r.oneIn(4) ? '\r\n' : '\n');
}

/** Returns functions with random def-use graphs: long chains, wide uses, cycles and dead ends. */
function graph(r: Random, dialect: Dialect): string {
  const llvm = dialect === 'llvm';
  const functions = Array.from({ length: 1 + r.below(2) }, (_, f) => {
    const n = 1 + r.below(r.oneIn(6) ? 150 : 30);
    // Few names to draw from make wide values; a small window makes long chains.
    const window = r.pick([2, 5, n]);
    const register = (i: number) => (llvm ? `%${i}` : `%r${i}`);
    const parameters = r.some(4, (i) => (llvm ? `i32 %a${i}` : `let %p${i}: T`));
    const operand = (i: number) => {
      if (r.oneIn(8)) return llvm ? `%a${r.below(4)}` : `%p${r.below(4)}`;
      // Any register, even one defined later, or one close before.
      return register(r.oneIn(12) ? r.below(n) : Math.max(0, i - 1 - r.below(window)));
    };
    const body = Array.from({ length: n }, (_, i) => {
      const uses = r.some(5, () => operand(i));
      if (r.oneIn(10)) return llvm ? `\nb${i}:` : `%b${i}:`;
      if (llvm && r.oneIn(10)) {
        const cases = r.some(4, (j) => `    i32 ${j}, label %b${r.below(n)}`);
        return [`  switch i32 ${operand(i)}, label %b${r.below(n)} [`, ...cases, '  ]'].join('\n');
      }
      if (llvm && r.oneIn(4)) return `  store i32 ${uses.join(', ')}`;
      // Printers do not number registers in order.
      return `  ${register(r.oneIn(15) ? r.below(n) : i)} = op ${uses.join(', ')}`;
    });
    return [
      `${llvm ? 'define void @' : 'fun '}f${f}(${parameters.join(', ')}) {`,
      ...body,
      '}'
    ].join('\n');
  });
  return functions.join('\n\n');
}

/** Returns declarations of types, and functions whose values have names like theirs. */
function types(r: Random, dialect: Dialect): string {
  const name = () => r.pick(['%T', '%"T"', '%x', '%"x"', '%a0', '%"a0"', '%_', '%0', '%"0"']);
  const uses = () => r.some(4, name).join(', ');
  const declaration = () =>
    `${name()}${r.pick([' = ', '=', '\t= '])}${r.pick(['type', 'typed', 'type_', 'type{'])} {}`;
  const f = dialect === 'llvm' ? 'define @f' : 'fun f';
  const body = r.some(6, () => `  ${name()} = op ${uses()}`);
  return [
    ...r.some(4, declaration),
    `${f}(${uses()}) {`,
    ...body,
    ...r.some(3, () => `${r.pick(['T', 'x', '"x"', '0'])}:`),
    '}',
    ...r.some(2, () => `${r.pick(['blockaddress(', 'uselistorder_bb ', ''])}@f, ${name()}`),
    ...r.some(3, declaration)
  ].join('\n');
}

/** Returns a part of a file of the corpus with random edits. */
function mutation(r: Random, dialect: Dialect): string {
  const lines = r.pick(files.filter((f) => f.dialect === dialect)).text.split('\n');
  const start = r.below(lines.length);
  const part = r.oneIn(3) ? lines.slice(0, 80) : lines.slice(start, start + 80);
  for (let i = r.below(8); i > 0 && part.length > 1; i--) {
    const l = r.below(part.length);
    const c = r.below(part[l]!.length + 1);
    const edit = r.below(5);
    if (edit === 0) part.splice(l, 1);
    if (edit === 1) part.splice(l, 0, r.pick(part));
    if (edit === 2) part[l] = part[l]!.slice(0, c) + r.pick(fragments) + part[l]!.slice(c);
    if (edit === 3) part[l] = part[l]!.slice(0, c) + part[l]!.slice(c + 1);
    if (edit === 4) part[l] = part[l]!.slice(0, c);
  }
  return part.join('\n');
}

const newNames = [
  'x',
  '%x',
  '%r0',
  'r1',
  '0',
  '12',
  '1x',
  '',
  '%',
  '%%',
  'a b',
  'a.b',
  'é',
  'a0',
  '%"x"',
  'T',
  '_'
];

/** Returns the case determined by `seed`. */
export function generate(seed: number): Case {
  const r = new Random(seed);
  const dialect = r.pick(['hylo', 'llvm'] as const);
  // Lone surrogates, which deleting half of a pair makes, cannot be sent as UTF-8.
  const text = r.pick([soup, graph, mutation, types])(r, dialect).toWellFormed();
  return {
    text,
    dialect,
    maxLanes: [r.below(5), 20],
    newNames: [r.pick(newNames), r.pick(newNames), r.pick(newNames)],
    stride: 1
  };
}
