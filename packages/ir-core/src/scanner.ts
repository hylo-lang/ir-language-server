// The lexical structure of a line of IR. Kept in step with `Sources/IRCore/Scanner.swift`.

/** The syntax of an IR. */
export type Dialect = 'hylo' | 'llvm';

/** A function-local name on a line. */
export interface ScannedName {
  /** The name, including its leading `%`. */
  text: string;
  /** The column of the `%`. */
  start: number;
  /** The column past the last character. */
  end: number;
  /** `true` iff the name is of a block of a function that is written before it, in LLVM IR. */
  isQualified: boolean;
}

/** The parts of a line that matter to its def-use structure. */
export interface ScannedLine {
  /** The line without its comment and trailing blanks. */
  code: string;
  /** The names in `code`, in column order, except in string literals. */
  names: ScannedName[];
  /** The number of brackets that `code` opens minus those it closes. */
  depth: number;
}

/** Returns the lexical structure of `line`, written in `dialect`. */
export function scan(line: string, dialect: Dialect): ScannedLine {
  const names: ScannedName[] = [];
  let depth = 0;
  // The column of the name that the last global name qualifies, if any.
  let qualified = -1;
  let i = 0;
  while (i < line.length && !startsComment(line, i, dialect)) {
    const c = line[i]!;
    const end =
      c === '%' ? endOfName(line, i, dialect) : c === '"' ? endOfString(line, i) : undefined;
    if (end !== undefined) {
      if (c === '%') {
        names.push({ text: line.slice(i, end), start: i, end, isQualified: i === qualified });
      }
      i = end;
      continue;
    }
    if (c === '@' && dialect === 'llvm') qualified = qualifiedName(line, i);
    if (c === '(' || c === '[' || c === '{') depth++;
    if (c === ')' || c === ']' || c === '}') depth--;
    i++;
  }
  while (i > 0 && isBlank(line[i - 1])) i--;
  return { code: line.slice(0, i), names, depth };
}

/** Returns `true` iff a comment starts at `i` in `line`. */
function startsComment(line: string, i: number, dialect: Dialect): boolean {
  return dialect === 'llvm' ? line[i] === ';' : line[i] === '/' && line[i + 1] === '/';
}

/** Returns the column of the name of a block that the function whose `@` is at `i` qualifies, or -1. */
function qualifiedName(line: string, i: number): number {
  if (!['blockaddress(', 'uselistorder_bb '].some((s) => line.endsWith(s, i))) return -1;
  // Names of functions are written like those of values.
  const end = endOfName(line, i, 'llvm');
  return end !== undefined && line[end] === ',' ? skipWhile(line, end + 1, isBlank) : -1;
}

/** Returns the end of the string literal whose opening quote is at `i`, if it is closed. */
export function endOfString(line: string, i: number): number | undefined {
  // Neither IR escapes quotes with a backslash: LLVM writes them `\22`.
  const j = line.indexOf('"', i + 1);
  return j < 0 ? undefined : j + 1;
}

/** Returns the end of the name whose sigil is at `i`, if there is one. */
export function endOfName(line: string, i: number, dialect: Dialect): number | undefined {
  const start = i + 1;
  let test = isWord;
  if (dialect === 'llvm') {
    if (line[start] === '"') return endOfString(line, start);
    test = isDigit(line[start]) ? isDigit : isLLVMName;
  }
  const end = skipWhile(line, start, test);
  return end === start ? undefined : end;
}

/** Returns the first index from `i` whose character does not satisfy `test`. */
export function skipWhile(
  line: string,
  i: number,
  test: (c: string | undefined) => boolean
): number {
  while (i < line.length && test(line[i])) i++;
  return i;
}

/** Returns `true` iff `c` is a space or a tab. */
export function isBlank(c: string | undefined): boolean {
  return c === ' ' || c === '\t';
}

/** Returns `true` iff `c` is an ASCII digit. */
export function isDigit(c: string | undefined): boolean {
  return c !== undefined && c >= '0' && c <= '9';
}

/** Returns `true` iff `c` is an ASCII letter, an ASCII digit or an underscore. */
export function isWord(c: string | undefined): boolean {
  return (
    c !== undefined && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || isDigit(c))
  );
}

/** Returns `true` iff `c` may appear in an unquoted LLVM name. */
export function isLLVMName(c: string | undefined): boolean {
  return isWord(c) || c === '-' || c === '$' || c === '.';
}
