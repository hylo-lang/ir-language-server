import { expect, test } from 'vitest';
import { IRModule, laneLayout, Slice, type Dialect } from '../src/index.ts';

/** Returns `text` parsed in `dialect`, and the value first named `name`. */
function parse(dialect: Dialect, text: string) {
  const m = new IRModule(text, dialect);
  return { m, v: (name: string) => m.values.find((v) => v.name === name)! };
}

/** Returns the lines of the occurrences of the value first named `name`. */
const linesOf = (dialect: Dialect, text: string, name: string) =>
  parse(dialect, text)
    .v(name)
    ?.occurrences.map((o) => o.line);

/** Returns `text` with the value first named `name` renamed to `to`, if it can be. */
function renamed(dialect: Dialect, text: string, name: string, to: string): string | undefined {
  const { m, v } = parse(dialect, text);
  const lines = text.split('\n');
  const edits = m.rename(v(name), to);
  for (const e of edits?.toReversed() ?? []) {
    lines[e.line] = lines[e.line]!.slice(0, e.start) + e.text + lines[e.line]!.slice(e.end);
  }
  return edits && lines.join('\n');
}

const hylo = 'fun f(let %p0: S) {\n%b0:\n  %r0 = access [let] %p0\n  %r1 = end %r0\n}';
const llvm = 'define i32 @f(i1 %0) {\n  br i1 %0, label %2, label %2\n\n2:\n  ret i32 0\n}';

test('parameters, blocks and registers are told apart', () => {
  const { m } = parse('hylo', hylo);
  expect(m.values.map((v) => [v.name, v.kind, m.definitionText(v)])).toEqual([
    ['%p0', 'parameter', 'fun f(let %p0: S)'],
    ['%b0', 'block', '%b0:'],
    ['%r0', 'register', '%r0 = access [let] %p0'],
    ['%r1', 'register', '%r1 = end %r0']
  ]);
});

test('an occurrence covers the column past its end', () => {
  const { m } = parse('hylo', hylo);
  expect(m.occurrence(2, 1)).toBeUndefined();
  expect(m.occurrence(2, 2)?.value.name).toBe('%r0');
  expect(m.occurrence(2, 5)?.value.name).toBe('%r0');
  expect(m.occurrence(2, 6)).toBeUndefined();
  expect(m.occurrence(99, 0)).toBeUndefined();
});

test('names are local to their function', () => {
  const { m } = parse('hylo', `${hylo}\n\n${hylo}`);
  expect(m.values.filter((v) => v.name === '%r0').length).toBe(2);
});

test('a function without a body has no values', () => {
  expect(parse('hylo', 'fun f(let %p0: S)\n\nfun g(let %p0: S)').m.values.length).toBe(0);
});

test('comment markers in strings and quoted names do not start a comment', () => {
  const h = 'fun f(let %p0: S) {\n  %r0 = property "a//b %p0" of %p0 as T // %p0\n}';
  expect(linesOf('hylo', h, '%p0')).toEqual([0, 1]);
  const l = 'define void @f(i32 %"a;b") {\n  %c = add i32 %"a;b", 1 ; %"a;b"\n}';
  expect(linesOf('llvm', l, '%"a;b"')).toEqual([0, 1]);
});

test('an unclosed quote does not hide the rest of the line', () => {
  expect(linesOf('hylo', 'fun f(let %p0: S) {\n  %r0 = x " %p0\n}', '%p0')).toEqual([0, 1]);
});

test('a switch and an invoke are single instructions', () => {
  const s =
    'define void @f(i32 %x) {\n  switch i32 %x, label %d [\n    i32 0, label %a\n  ]\nd:\n  ret void\n}';
  const { m, v } = parse('llvm', s);
  expect(m.instructions.length).toBe(2);
  expect(m.instructions[0]!.text).toBe('switch i32 %x, label %d [\n    i32 0, label %a\n  ]');
  expect(v('%a').uses[0]!.instruction).toBe(v('%x').uses[0]!.instruction);

  const i =
    'define void @f() {\n  %r = invoke i32 @g()\n          to label %a unwind label %b\na:\n}';
  expect(parse('llvm', i).v('%a').uses[0]!.instruction!.result!.name).toBe('%r');
});

test('an unclosed bracket does not swallow the next block', () => {
  const s =
    'define void @f(i32 %x) {\n  call void @g(i32 %x\n\na:\n  ret void\n}\ndefine void @h(i32 %y) {\n}';
  const { v } = parse('llvm', s);
  expect(v('%a').kind).toBe('block');
  expect(v('%y').kind).toBe('parameter');
});

test("LLVM's named types are not values", () => {
  const s = '%T = type { i32 }\ndefine void @f(ptr %p) {\n  %x = load %T, ptr %p\n}';
  expect(parse('llvm', s).m.values.map((v) => v.name)).toEqual(['%p', '%x']);
});

test('columns are in UTF-16 code units, and lines may end with CRLF', () => {
  const { v } = parse('hylo', 'fun f(let %p0: é𝄞, let %p1: S) {\r\n}\r\n');
  expect(v('%p1').definition!.start).toBe('fun f(let %p0: é𝄞, let '.length);
});

test('a second definition is an occurrence but not the definition', () => {
  const { v } = parse('hylo', 'fun f() {\n  %x = a\n  %x = b %x\n}');
  expect(v('%x').definition!.line).toBe(1);
  expect(v('%x').occurrences.map((o) => o.line)).toEqual([1, 2, 2]);
});

test('renaming edits every occurrence, with or without the sigil', () => {
  for (const to of ['place', '%place']) {
    expect(renamed('hylo', hylo, '%r0', to)).toBe(hylo.replaceAll('%r0', '%place'));
  }
  const expected = llvm.replaceAll('%2', '%exit').replace('\n2:', '\nexit:');
  expect(renamed('llvm', llvm, '%2', 'exit')).toBe(expected);
});

test('renaming to an invalid or used name is refused', () => {
  for (const to of ['', '%', 'a b', 'a-b', 'é', '%%a', 'r1', '%p0', 'b0']) {
    expect(renamed('hylo', hylo, '%r0', to), to).toBeUndefined();
  }
  expect(renamed('hylo', hylo, '%r0', '%r0')).toBe(hylo);
  expect(renamed('hylo', hylo, '%r0', '0')).toBe(hylo.replaceAll('%r0', '%0'));
  for (const to of ['1x', '0', '7']) expect(renamed('llvm', llvm, '%2', to), to).toBeUndefined();
  expect(renamed('llvm', llvm, '%2', '2')).toBe(llvm);
  const quoted = '%T = type {}\ndefine void @f(i32 %"a", i32 %b) {\n}';
  expect(renamed('llvm', quoted, '%b', 'a')).toBeUndefined();
  expect(renamed('llvm', quoted, '%b', 'T')).toBeUndefined();
});

test('renaming that would change the meaning of the text is refused', () => {
  // The name is of a type too, so some of its mentions are unknown.
  const type = '%T = type { i32 }\ndefine void @f() {\n  br label %T\nT:\n  ret void\n}';
  expect(renamed('llvm', type, '%T', 'x')).toBeUndefined();
  // The text does not define the name.
  expect(renamed('hylo', 'fun f() {\n  %r0 = end %r1\n}', '%r1', 'x')).toBeUndefined();
});

test("the number of LLVM's unlabeled entry block is preserved", () => {
  const f = (entry: string) =>
    `define i32 @f(i32 %0) {\n  br label %2\n2:\n  %3 = phi i32 [ 0, ${entry} ]\n  ret i32 %3\n}`;
  expect(renamed('llvm', f('%1'), '%1', 'x')).toBeUndefined();
  expect(renamed('llvm', f('%1'), '%0', 'x')).toBeUndefined();
  expect(renamed('llvm', f('%1'), '%3', 'x')).toBeDefined();
  expect(renamed('llvm', f('%2'), '%0', 'x')).toBeDefined();
});

test('blocks whose address is taken are not renamed', () => {
  const body = '{\n  br label %a\na:\n  br label %b\nb:\n  ret void\n}';
  for (const mention of [
    '@t = global ptr blockaddress(@f, %a)',
    '@t = global ptr blockaddress(@"f;g", %a)',
    'uselistorder_bb @f, %a, { 1, 0 }'
  ]) {
    const text = `define void @f() ${body}\n${mention}`;
    expect(renamed('llvm', text, '%a', 'x'), mention).toBeUndefined();
    expect(renamed('llvm', text, '%b', 'x'), mention).toBeDefined();
  }
  // The block is not one of the function mentioning it.
  const other = 'define void @g(i1 %a) {\n  store ptr blockaddress(@f, %a), ptr @t\n}';
  expect(parse('llvm', other).v('%a').uses.length).toBe(0);
});

test('a line with only a comment does not end an instruction', () => {
  const s =
    'define void @f(i32 %x) {\n  switch i32 %x, label %d [\n  ; c\n    i32 0, label %a\n  ]\n}';
  expect(parse('llvm', s).m.instructions.length).toBe(1);
});

test('a line has the distance of its nearest definition', () => {
  const s =
    'define i32 @f(i32 %a, i32 %b) {\n  %x = add i32 %b, 1\n  %y = add i32 %x, %a\n  ret i32 %y\n}';
  expect(new Slice(parse('llvm', s).v('%y')).lineDistance.get(0)).toBe(-1);
});

test('lanes of many values are laid out quickly', () => {
  const n = 50_000;
  const uses = Array.from({ length: n }, (_, i) => `  %r${i} = access [let] %p0\n  end %r${i}`);
  const s = new Slice(parse('hylo', `fun f(let %p0: S) {\n${uses.join('\n')}\n}`).v('%p0'));
  const start = performance.now();
  expect(laneLayout(s, 20).count).toBe(2);
  // It took over 3 seconds when quadratic, and takes about 50 ms.
  expect(performance.now() - start < 1000).toBe(true);
});

test('a slice follows def-use edges and not memory', () => {
  const { v } = parse(
    'hylo',
    'fun f(sink %p1: S) {\n%b0:\n  %r0 = alloca T\n  %r1 = property "x" of %p1 as T\n  %r2 = move %r1 to %r0\n  %r3 = access [let] %r0\n}'
  );
  const s = new Slice(v('%r1'));
  expect(s.members.map((m) => [m.value.name, m.distance])).toEqual([
    ['%r1', 0],
    ['%p1', -1],
    ['%r2', 1]
  ]);
  expect([...s.lineDistance].toSorted(([a], [b]) => a - b)).toEqual([
    [0, -1],
    [3, 0],
    [4, 1]
  ]);
});

test('a slice through a cycle ends', () => {
  const loop =
    'define void @f(i32 %a) {\nl:\n  %x = phi i32 [ %a, %0 ], [ %y, %l ]\n  %y = add i32 %x, 1\n  br label %l\n}';
  const s = new Slice(parse('llvm', loop).v('%x'));
  // `%y` is both before and after `%x`; the forward slice takes precedence.
  expect(s.members.find((m) => m.value.name === '%y')!.distance).toBe(1);
});

test('lanes never overlap and respect the limit', () => {
  const { v } = parse('hylo', hylo);
  const s = new Slice(v('%r0'));
  const all = laneLayout(s, 10);
  expect(all.lanes.map((l) => [l.member.value.name, l.index, l.first, l.last])).toEqual([
    ['%p0', 1, 0, 2],
    ['%r0', 0, 2, 3]
  ]);
  expect(laneLayout(s, 1).lanes.map((l) => l.member.value.name)).toEqual(['%r0']);
});
