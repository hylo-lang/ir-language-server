import assert from 'node:assert/strict';
import { test } from 'node:test';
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
  assert.deepEqual(
    m.values.map((v) => [v.name, v.kind, m.definitionText(v)]),
    [
      ['%p0', 'parameter', 'fun f(let %p0: S)'],
      ['%b0', 'block', '%b0:'],
      ['%r0', 'register', '%r0 = access [let] %p0'],
      ['%r1', 'register', '%r1 = end %r0']
    ]
  );
});

test('an occurrence covers the column past its end', () => {
  const { m } = parse('hylo', hylo);
  assert.equal(m.occurrence(2, 1), undefined);
  assert.equal(m.occurrence(2, 2)?.value.name, '%r0');
  assert.equal(m.occurrence(2, 5)?.value.name, '%r0');
  assert.equal(m.occurrence(2, 6), undefined);
  assert.equal(m.occurrence(99, 0), undefined);
});

test('names are local to their function', () => {
  const { m } = parse('hylo', `${hylo}\n\n${hylo}`);
  assert.equal(m.values.filter((v) => v.name === '%r0').length, 2);
});

test('a function without a body has no values', () => {
  assert.equal(parse('hylo', 'fun f(let %p0: S)\n\nfun g(let %p0: S)').m.values.length, 0);
});

test('comment markers in strings and quoted names do not start a comment', () => {
  const h = 'fun f(let %p0: S) {\n  %r0 = property "a//b %p0" of %p0 as T // %p0\n}';
  assert.deepEqual(linesOf('hylo', h, '%p0'), [0, 1]);
  const l = 'define void @f(i32 %"a;b") {\n  %c = add i32 %"a;b", 1 ; %"a;b"\n}';
  assert.deepEqual(linesOf('llvm', l, '%"a;b"'), [0, 1]);
});

test('an unclosed quote does not hide the rest of the line', () => {
  assert.deepEqual(linesOf('hylo', 'fun f(let %p0: S) {\n  %r0 = x " %p0\n}', '%p0'), [0, 1]);
});

test('a switch and an invoke are single instructions', () => {
  const s =
    'define void @f(i32 %x) {\n  switch i32 %x, label %d [\n    i32 0, label %a\n  ]\nd:\n  ret void\n}';
  const { m, v } = parse('llvm', s);
  assert.equal(m.instructions.length, 2);
  assert.equal(m.instructions[0]!.text, 'switch i32 %x, label %d [\n    i32 0, label %a\n  ]');
  assert.equal(v('%a').uses[0]!.instruction, v('%x').uses[0]!.instruction);

  const i =
    'define void @f() {\n  %r = invoke i32 @g()\n          to label %a unwind label %b\na:\n}';
  assert.equal(parse('llvm', i).v('%a').uses[0]!.instruction!.result!.name, '%r');
});

test('an unclosed bracket does not swallow the next block', () => {
  const s =
    'define void @f(i32 %x) {\n  call void @g(i32 %x\n\na:\n  ret void\n}\ndefine void @h(i32 %y) {\n}';
  const { v } = parse('llvm', s);
  assert.equal(v('%a').kind, 'block');
  assert.equal(v('%y').kind, 'parameter');
});

test("LLVM's named types are not values", () => {
  const s = '%T = type { i32 }\ndefine void @f(ptr %p) {\n  %x = load %T, ptr %p\n}';
  assert.deepEqual(
    parse('llvm', s).m.values.map((v) => v.name),
    ['%p', '%x']
  );
});

test('columns are in UTF-16 code units, and lines may end with CRLF', () => {
  const { v } = parse('hylo', 'fun f(let %p0: é𝄞, let %p1: S) {\r\n}\r\n');
  assert.equal(v('%p1').definition!.start, 'fun f(let %p0: é𝄞, let '.length);
});

test('a second definition is an occurrence but not the definition', () => {
  const { v } = parse('hylo', 'fun f() {\n  %x = a\n  %x = b %x\n}');
  assert.equal(v('%x').definition!.line, 1);
  assert.deepEqual(
    v('%x').occurrences.map((o) => o.line),
    [1, 2, 2]
  );
});

test('renaming edits every occurrence, with or without the sigil', () => {
  for (const to of ['place', '%place']) {
    assert.equal(renamed('hylo', hylo, '%r0', to), hylo.replaceAll('%r0', '%place'));
  }
  const expected = llvm.replaceAll('%2', '%exit').replace('\n2:', '\nexit:');
  assert.equal(renamed('llvm', llvm, '%2', 'exit'), expected);
});

test('renaming to an invalid or used name is refused', () => {
  for (const to of ['', '%', 'a b', 'a-b', 'é', '%%a', 'r1', '%p0', 'b0']) {
    assert.equal(renamed('hylo', hylo, '%r0', to), undefined, to);
  }
  assert.equal(renamed('hylo', hylo, '%r0', '%r0'), hylo);
  assert.equal(renamed('hylo', hylo, '%r0', '0'), hylo.replaceAll('%r0', '%0'));
  for (const to of ['1x', '0', '7']) assert.equal(renamed('llvm', llvm, '%2', to), undefined, to);
  assert.equal(renamed('llvm', llvm, '%2', '2'), llvm);
  const quoted = '%T = type {}\ndefine void @f(i32 %"a", i32 %b) {\n}';
  assert.equal(renamed('llvm', quoted, '%b', 'a'), undefined);
  assert.equal(renamed('llvm', quoted, '%b', 'T'), undefined);
});

test('renaming that would change the meaning of the text is refused', () => {
  // The name is of a type too, so some of its mentions are unknown.
  const type = '%T = type { i32 }\ndefine void @f() {\n  br label %T\nT:\n  ret void\n}';
  assert.equal(renamed('llvm', type, '%T', 'x'), undefined);
  // The text does not define the name.
  assert.equal(renamed('hylo', 'fun f() {\n  %r0 = end %r1\n}', '%r1', 'x'), undefined);
});

test("the number of LLVM's unlabeled entry block is preserved", () => {
  const f = (entry: string) =>
    `define i32 @f(i32 %0) {\n  br label %2\n2:\n  %3 = phi i32 [ 0, ${entry} ]\n  ret i32 %3\n}`;
  assert.equal(renamed('llvm', f('%1'), '%1', 'x'), undefined);
  assert.equal(renamed('llvm', f('%1'), '%0', 'x'), undefined);
  assert.notEqual(renamed('llvm', f('%1'), '%3', 'x'), undefined);
  assert.notEqual(renamed('llvm', f('%2'), '%0', 'x'), undefined);
});

test('blocks whose address is taken are not renamed', () => {
  const body = '{\n  br label %a\na:\n  br label %b\nb:\n  ret void\n}';
  for (const mention of [
    '@t = global ptr blockaddress(@f, %a)',
    '@t = global ptr blockaddress(@"f;g", %a)',
    'uselistorder_bb @f, %a, { 1, 0 }'
  ]) {
    const text = `define void @f() ${body}\n${mention}`;
    assert.equal(renamed('llvm', text, '%a', 'x'), undefined, mention);
    assert.notEqual(renamed('llvm', text, '%b', 'x'), undefined, mention);
  }
  // The block is not one of the function mentioning it.
  const other = 'define void @g(i1 %a) {\n  store ptr blockaddress(@f, %a), ptr @t\n}';
  assert.equal(parse('llvm', other).v('%a').uses.length, 0);
});

test('a line with only a comment does not end an instruction', () => {
  const s =
    'define void @f(i32 %x) {\n  switch i32 %x, label %d [\n  ; c\n    i32 0, label %a\n  ]\n}';
  assert.equal(parse('llvm', s).m.instructions.length, 1);
});

test('a line has the distance of its nearest definition', () => {
  const s =
    'define i32 @f(i32 %a, i32 %b) {\n  %x = add i32 %b, 1\n  %y = add i32 %x, %a\n  ret i32 %y\n}';
  assert.equal(new Slice(parse('llvm', s).v('%y')).lineDistance.get(0), -1);
});

test('lanes of many values are laid out quickly', () => {
  const n = 50_000;
  const uses = Array.from({ length: n }, (_, i) => `  %r${i} = access [let] %p0\n  end %r${i}`);
  const s = new Slice(parse('hylo', `fun f(let %p0: S) {\n${uses.join('\n')}\n}`).v('%p0'));
  const start = performance.now();
  assert.equal(laneLayout(s, 20).count, 2);
  // It took over 3 seconds when quadratic, and takes about 50 ms.
  assert.ok(performance.now() - start < 1000);
});

test('a slice follows def-use edges and not memory', () => {
  const { v } = parse(
    'hylo',
    'fun f(sink %p1: S) {\n%b0:\n  %r0 = alloca T\n  %r1 = property "x" of %p1 as T\n  %r2 = move %r1 to %r0\n  %r3 = access [let] %r0\n}'
  );
  const s = new Slice(v('%r1'));
  assert.deepEqual(
    s.members.map((m) => [m.value.name, m.distance]),
    [
      ['%r1', 0],
      ['%p1', -1],
      ['%r2', 1]
    ]
  );
  assert.deepEqual([...s.lineDistance].sort(), [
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
  assert.equal(s.members.find((m) => m.value.name === '%y')!.distance, 1);
});

test('lanes never overlap and respect the limit', () => {
  const { v } = parse('hylo', hylo);
  const s = new Slice(v('%r0'));
  const all = laneLayout(s, 10);
  assert.deepEqual(
    all.lanes.map((l) => [l.member.value.name, l.index, l.first, l.last]),
    [
      ['%p0', 1, 0, 2],
      ['%r0', 0, 2, 3]
    ]
  );
  assert.deepEqual(
    laneLayout(s, 1).lanes.map((l) => l.member.value.name),
    ['%r0']
  );
});
