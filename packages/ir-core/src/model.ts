// A def-use model of IR text. Kept in step with `Sources/IRCore/Module.swift`.

import {
  endOfName,
  endOfString,
  isBlank,
  isDigit,
  isLLVMName,
  isWord,
  scan,
  skipWhile,
  type Dialect,
  type ScannedLine
} from './scanner.ts';

export type { Dialect };

/** What a name denotes. */
export type ValueKind = 'register' | 'parameter' | 'block';

/** An appearance of a value's name: a definition or a use. */
export interface Occurrence {
  /** The zero-based line. */
  line: number;
  /** The zero-based column of the first character, in UTF-16 code units. */
  start: number;
  /** The column past the last character. */
  end: number;
  /** The value named. */
  value: IRValue;
  /** The instruction containing the occurrence, if any. */
  instruction: Instruction | undefined;
  /** `true` iff the name is written with its `%`, unlike in LLVM's labels. */
  hasSigil: boolean;
}

/** A register, parameter or block of a function. */
export interface IRValue {
  /** The index of the value in its module. */
  index: number;
  /** The name, including its leading `%`. */
  name: string;
  /** What the name denotes; `register` if the text does not define it. */
  kind: ValueKind;
  /** The index in the module of the function the value belongs to. */
  function: number;
  /** The definition, if any; the first one if the text has several. */
  definition: Occurrence | undefined;
  /** The uses, in text order. */
  uses: Occurrence[];
  /** Every occurrence, in text order. */
  occurrences: Occurrence[];
}

/** An instruction of a function body, which may span several lines. */
export interface Instruction {
  /** The index of the instruction in its module. */
  index: number;
  /** The text, without comments and the indentation of its first line. */
  text: string;
  /** The value the instruction defines, if any. */
  result: IRValue | undefined;
  /** The values used, in text order. */
  operands: IRValue[];
}

/** A replacement of the columns `start` to `end` of line `line` by `text`. */
export interface Edit {
  line: number;
  start: number;
  end: number;
  text: string;
}

/** The def-use structure of an IR text. */
export class IRModule {
  readonly dialect: Dialect;

  /** The values, in the order in which they are first named. */
  readonly values: IRValue[] = [];

  /** The instructions, in text order. */
  readonly instructions: Instruction[] = [];

  /** The header of each function, without its trailing `{`. */
  readonly signatures: string[] = [];

  /** The occurrences of each line, in column order. */
  readonly occurrences: Occurrence[][] = [];

  /** The names denoting types, in LLVM IR. */
  private readonly types = new Set<string>();

  /** The names of the blocks that LLVM IR refers to along with their function, from any place. */
  private readonly qualifiedNames = new Set<string>();

  /** Parses `text`, written in `dialect`; performance: O(n) where n is the length of `text`. */
  constructor(text: string, dialect: Dialect) {
    this.dialect = dialect;
    // The values of the function being parsed, by name, if any.
    let scope: Map<string, IRValue> | undefined;
    // The instruction that the next line may continue, and the number of brackets it left open.
    let current: Instruction | undefined;
    let depth = 0;

    for (const [l, line] of text.split(/\r?\n/).entries()) {
      const s = scan(line, dialect);
      this.occurrences.push([]);
      for (const n of s.names) {
        if (n.isQualified) this.qualifiedNames.add(n.text);
      }
      if (scope === undefined) {
        const type = this.declaredType(s);
        if (type !== undefined) {
          this.types.add(type);
        } else if (
          s.code.startsWith(dialect === 'llvm' ? 'define ' : 'fun ') &&
          s.code.endsWith('{')
        ) {
          scope = new Map();
          current = undefined;
          this.signatures.push(withoutTrailingBlanks(s.code.slice(0, -1)));
          for (const n of this.valueNames(s)) {
            this.define(scope, n.text, 'parameter', l, n.start, n.end, undefined);
          }
        }
      } else if (s.code === '}') {
        scope = undefined;
      } else if (s.code === '') {
        // A comment does not end an instruction.
        if (skipWhile(line, 0, isBlank) === line.length) current = undefined;
      } else if (current !== undefined && this.continuesInstruction(s, depth)) {
        current.text += '\n' + s.code;
        depth += s.depth;
        this.use(scope, this.valueNames(s), l, current);
      } else {
        current = this.parseBodyLine(s, l, scope);
        depth = s.depth;
      }
    }
  }

  /** Returns the occurrence at `column` of `line`, including just past its end, if any. */
  occurrence(line: number, column: number): Occurrence | undefined {
    return this.occurrences[line]?.find((o) => o.start <= column && column <= o.end);
  }

  /** Returns the text defining `v`: its instruction, its label, or its function's header. */
  definitionText(v: IRValue): string {
    switch (v.kind) {
      case 'register':
        return v.definition?.instruction?.text ?? v.name;
      case 'block':
        return `${v.name}:`;
      case 'parameter':
        return this.signatures[v.function]!;
    }
  }

  /**
   * Returns the edits renaming `v` to `name`, whose leading `%` may be omitted, or `undefined` if
   * `name` is not a valid name, is already used in the function of `v`, or if the edits would not
   * preserve the meaning of the text.
   *
   * Performance: O(n) where n is the number of values of the module.
   */
  rename(v: IRValue, name: string): Edit[] | undefined {
    const bare = name.startsWith('%') ? name.slice(1) : name;
    // Names are restricted to what the compiler's tests treat as names in either IR.
    if (bare === '' || skipWhile(bare, 0, isWord) !== bare.length) return undefined;
    const renamed = `%${bare}`;
    // LLVM requires numbers to increase.
    if (this.dialect === 'llvm' && isDigit(bare[0]) && renamed !== v.name) return undefined;
    if (!this.isRenamable(v)) return undefined;

    // LLVM's quotes are not part of a name.
    const spellings = [renamed, `%"${bare}"`];
    const isTaken = (w: IRValue) =>
      w !== v && w.function === v.function && spellings.includes(w.name);
    if (spellings.some((s) => this.types.has(s)) || this.values.some(isTaken)) return undefined;
    return v.occurrences.map(({ line, start, end, hasSigil }) => ({
      line,
      start,
      end,
      text: hasSigil ? renamed : bare
    }));
  }

  /** Returns `true` iff every mention of `v` is known, and renaming it affects no other value. */
  private isRenamable(v: IRValue): boolean {
    if (v.definition === undefined || this.types.has(v.name)) return false;
    if (v.kind === 'block') return !this.qualifiedNames.has(v.name);
    // The entry block of an LLVM function may have no label; its number then follows the
    // parameters'. It is the only number that a function uses without defining it.
    const isNumber = (w: IRValue) => this.dialect === 'llvm' && isDigit(w.name[1]);
    return !(
      v.kind === 'parameter' &&
      isNumber(v) &&
      this.values.some((w) => w.function === v.function && !w.definition && isNumber(w))
    );
  }

  /** Returns the name of the type that `s` declares, if any. */
  private declaredType(s: ScannedLine): string | undefined {
    const n = s.names[0];
    if (this.dialect !== 'llvm' || n?.start !== 0) return undefined;
    const i = skipWhile(s.code, n.end, isBlank);
    if (s.code[i] !== '=') return undefined;
    const j = skipWhile(s.code, i + 1, isBlank);
    return s.code.startsWith('type', j) && !isWord(s.code[j + 4]) ? n.text : undefined;
  }

  /** Returns the names of `s` that denote values of the function containing it. */
  private valueNames(s: ScannedLine) {
    return s.names.filter((n) => !n.isQualified && !this.types.has(n.text));
  }

  /** Returns `true` iff `s` continues an instruction that left `depth` brackets open. */
  private continuesInstruction(s: ScannedLine, depth: number): boolean {
    // LLVM writes the cases of a `switch` and the destinations of an `invoke` on their own lines.
    return (
      this.dialect === 'llvm' &&
      (depth > 0 || s.code.startsWith('to label ', skipWhile(s.code, 0, isBlank)))
    );
  }

  /** Parses `s`, line `l` of a function with values `scope`; returns its instruction, if any. */
  private parseBodyLine(
    s: ScannedLine,
    l: number,
    scope: Map<string, IRValue>
  ): Instruction | undefined {
    const label = this.endOfLabel(s.code);
    if (label !== undefined) {
      const name = s.code.slice(0, label);
      this.define(scope, name.startsWith('%') ? name : `%${name}`, 'block', l, 0, label, undefined);
      return undefined;
    }

    const indentation = skipWhile(s.code, 0, isBlank);
    const text = s.code.slice(indentation);
    const i: Instruction = {
      index: this.instructions.length,
      text,
      result: undefined,
      operands: []
    };
    this.instructions.push(i);
    let names = this.valueNames(s);
    const n = names[0];
    if (n?.start === indentation && s.code[skipWhile(s.code, n.end, isBlank)] === '=') {
      names = names.slice(1);
      i.result = this.define(scope, n.text, 'register', l, n.start, n.end, i);
    }
    this.use(scope, names, l, i);
    return i;
  }

  /** Returns the end of the name of the label that `code` is, if it is one. */
  private endOfLabel(code: string): number | undefined {
    if (this.dialect === 'hylo') {
      const end = code.startsWith('%') ? endOfName(code, 0, 'hylo') : undefined;
      return end !== undefined && end === code.length - 1 && code[end] === ':' ? end : undefined;
    }
    const end = code.startsWith('"') ? endOfString(code, 0) : skipWhile(code, 0, isLLVMName);
    return end !== undefined && end > 0 && code[end] === ':' ? end : undefined;
  }

  /** Records the uses `names` of `instruction` on line `line`. */
  private use(
    scope: Map<string, IRValue>,
    names: ScannedLine['names'],
    line: number,
    instruction: Instruction
  ) {
    for (const { text, start, end } of names) {
      const value = this.demand(scope, text);
      const o = { line, start, end, value, instruction, hasSigil: true };
      value.uses.push(o);
      instruction.operands.push(value);
      this.record(o);
    }
  }

  /** Records that `name` is defined on line `line`, and returns the value it denotes. */
  private define(
    scope: Map<string, IRValue>,
    name: string,
    kind: ValueKind,
    line: number,
    start: number,
    end: number,
    instruction: Instruction | undefined
  ): IRValue {
    const value = this.demand(scope, name);
    const hasSigil = end - start === name.length;
    const o: Occurrence = { line, start, end, value, instruction, hasSigil };
    if (value.definition === undefined) {
      value.kind = kind;
      value.definition = o;
    }
    this.record(o);
    return value;
  }

  /** Adds `o` to the occurrences of its line and value. */
  private record(o: Occurrence) {
    this.occurrences[o.line]!.push(o);
    o.value.occurrences.push(o);
  }

  /** Returns the value named `name` in `scope`, creating it if it was never seen. */
  private demand(scope: Map<string, IRValue>, name: string): IRValue {
    let v = scope.get(name);
    if (v === undefined) {
      v = {
        index: this.values.length,
        name,
        kind: 'register',
        function: this.signatures.length - 1,
        definition: undefined,
        uses: [],
        occurrences: []
      };
      this.values.push(v);
      scope.set(name, v);
    }
    return v;
  }
}

/** Returns `s` without its trailing blanks. */
function withoutTrailingBlanks(s: string): string {
  let end = s.length;
  while (end > 0 && isBlank(s[end - 1])) end--;
  return s.slice(0, end);
}
