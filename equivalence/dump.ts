// Describes everything the JavaScript core computes about a text, in the form in which
// `Sources/ir-core-dump` describes what the Swift core computes.

import { readdirSync, readFileSync } from 'node:fs';
import {
  IRModule,
  laneLayout,
  Slice,
  type Dialect,
  type IRValue
} from '../packages/ir-core/src/index.ts';

/** An input to both cores. */
export interface Case {
  /** The text to parse. */
  text: string;
  dialect: Dialect;
  /** The limits with which to lay out the lanes of every slice. */
  maxLanes: number[];
  /** The names to which to rename every value. */
  newNames: string[];
  /** Describe the slices and renamings of only one value in `stride`. */
  stride: number;
}

/** Returns the description of `c` as JSON, whose keys are sorted. */
export function dump(c: Case): string {
  const m = new IRModule(c.text, c.dialect);
  const position = (o: { line: number; start: number; end: number }) => [o.line, o.start, o.end];
  const sampled = m.values.filter((v) => v.index % c.stride === 0);
  return JSON.stringify({
    instructions: m.instructions.map((i) => ({
      operands: i.operands.map((v) => v.index),
      result: i.result?.index,
      text: i.text
    })),
    occurrences: m.occurrences.map((os) =>
      os.map((o) => ({
        end: o.end,
        hasSigil: o.hasSigil,
        instruction: o.instruction?.index,
        line: o.line,
        start: o.start,
        value: o.value.index
      }))
    ),
    // The value found at each of the first columns of each line.
    queries: m.occurrences.map((_, l) =>
      Array.from({ length: 24 }, (_x, i) => m.occurrence(l, i)?.value.index ?? -1)
    ),
    renamings: sampled.map((v) =>
      c.newNames.map((n) => ({
        edits: m
          .rename(v, n)
          ?.map((e) => ({ end: e.end, line: e.line, start: e.start, text: e.text }))
      }))
    ),
    signatures: m.signatures,
    slices: sampled.map((v) => describeSlice(v, c.maxLanes)),
    values: m.values.map((v) => ({
      definition: v.definition && position(v.definition),
      function: v.function,
      kind: v.kind,
      name: v.name,
      occurrences: v.occurrences.map(position),
      text: m.definitionText(v),
      uses: v.uses.map(position)
    }))
  });

  function describeSlice(v: IRValue, maxLanes: number[]) {
    const s = new Slice(v);
    const member = new Map(s.members.map((x, i) => [x, i]));
    return {
      layouts: maxLanes.map((limit) => {
        const { lanes, count } = laneLayout(s, limit);
        return { count, lanes: lanes.map((l) => [member.get(l.member), l.index, l.first, l.last]) };
      }),
      lines: [...s.lineDistance].toSorted((a, b) => a[0] - b[0]),
      members: s.members.map((x) => ({
        distance: x.distance,
        uses: x.uses.map(position),
        value: x.value.index
      }))
    };
  }
}

/** Returns the files of the corpus of IR printed by the compiler. */
export function corpus(): { name: string; dialect: Dialect; text: string }[] {
  const directory = new URL('../conformance/corpus/', import.meta.url);
  return readdirSync(directory)
    .toSorted()
    .map((name) => ({
      name,
      dialect: name.includes('.llvm-ir.') ? 'llvm' : 'hylo',
      text: readFileSync(new URL(name, directory), 'utf8')
    }));
}
