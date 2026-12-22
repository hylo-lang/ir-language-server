// The lexical structure of a line of IR. Kept in step with `packages/ir-core/src/scanner.ts`.

/// The syntax of an IR.
public enum Dialect: String, Codable, Sendable {

  /// Hylo IR, raw or refined.
  case hylo

  /// LLVM IR.
  case llvm

}

/// Text as UTF-16 code units, which the columns of LSP and JavaScript count.
///
/// Unlike strings, two instances are equal iff they have the same code units.
typealias CodeUnits = ArraySlice<UInt16>

/// A function-local name on a line.
struct ScannedName {

  /// The name, including its leading `%`.
  let text: CodeUnits

  /// The column of the `%`.
  let start: Int

  /// The column past the last character.
  let end: Int

  /// `true` iff the name is of a block of a function that is written before it, in LLVM IR.
  let isQualified: Bool

}

/// The parts of a line that matter to its def-use structure.
struct ScannedLine {

  /// The line without its comment and trailing blanks, indexed by column.
  let code: CodeUnits

  /// The names in `code`, in column order, except in string literals.
  let names: [ScannedName]

  /// The number of brackets that `code` opens minus those it closes.
  let depth: Int

  /// Creates the lexical structure of `line`, written in `dialect` and indexed from 0.
  init(_ line: CodeUnits, in dialect: Dialect) {
    var names: [ScannedName] = []
    var depth = 0
    // The column of the name that the last global name qualifies, if any.
    var qualified: Int?
    var i = 0
    while i < line.endIndex && !startsComment(line, at: i, in: dialect) {
      let c = line[i]
      if c == "%", let e = endOfName(in: line, at: i, in: dialect) {
        names.append(.init(text: line[i ..< e], start: i, end: e, isQualified: i == qualified))
        i = e
      } else if c == "\"", let e = endOfString(in: line, at: i) {
        i = e
      } else {
        if c == "@" && dialect == .llvm { qualified = qualifiedName(in: line, at: i) }
        if c == "(" || c == "[" || c == "{" { depth += 1 }
        if c == ")" || c == "]" || c == "}" { depth -= 1 }
        i += 1
      }
    }
    self.code = withoutTrailingBlanks(line[..<i])
    self.names = names
    self.depth = depth
  }

}

/// Returns `true` iff a comment starts at `i` in `line`.
private func startsComment(_ line: CodeUnits, at i: Int, in dialect: Dialect) -> Bool {
  switch dialect {
  case .llvm: line[i] == ";"
  case .hylo: line[i...].starts(with: "//".utf16)
  }
}

/// Returns the column of the name of a block that the function whose `@` is at `i` qualifies, if
/// any.
private func qualifiedName(in line: CodeUnits, at i: Int) -> Int? {
  let isQualifier = ["blockaddress(", "uselistorder_bb "].contains { (s) in
    line[..<i].suffix(s.utf16.count).elementsEqual(s.utf16)
  }
  // Names of functions are written like those of values.
  guard isQualifier, let end = endOfName(in: line, at: i, in: .llvm),
    end < line.endIndex, line[end] == ","
  else { return nil }
  return skip(line, from: end + 1, while: isBlank)
}

/// Returns the end of the string literal whose opening quote is at `i`, if it is closed.
func endOfString(in line: CodeUnits, at i: Int) -> Int? {
  // Neither IR escapes quotes with a backslash: LLVM writes them `\22`.
  line[(i + 1)...].firstIndex(where: { $0 == "\"" }).map({ $0 + 1 })
}

/// Returns the end of the name whose sigil is at `i`, if there is one.
func endOfName(in line: CodeUnits, at i: Int, in dialect: Dialect) -> Int? {
  let start = i + 1
  guard start < line.endIndex else { return nil }
  var test = isWord
  if dialect == .llvm {
    if line[start] == "\"" { return endOfString(in: line, at: start) }
    test = isDigit(line[start]) ? isDigit : isLLVMName
  }
  let end = skip(line, from: start, while: test)
  return end == start ? nil : end
}

/// Returns the first index of `line` from `i` whose code unit does not satisfy `test`.
func skip(_ line: CodeUnits, from i: Int, while test: (UInt16) -> Bool) -> Int {
  line[i...].firstIndex(where: { !test($0) }) ?? line.endIndex
}

/// Returns `line` without its trailing blanks.
func withoutTrailingBlanks(_ line: CodeUnits) -> CodeUnits {
  line[..<(line.lastIndex(where: { !isBlank($0) }).map({ $0 + 1 }) ?? line.startIndex)]
}

/// Returns `true` iff `c` is a space or a tab.
func isBlank(_ c: UInt16) -> Bool {
  c == " " || c == "\t"
}

/// Returns `true` iff `c` is an ASCII digit.
func isDigit(_ c: UInt16) -> Bool {
  (0x30 ... 0x39).contains(c)
}

/// Returns `true` iff `c` is an ASCII letter, an ASCII digit or an underscore.
func isWord(_ c: UInt16) -> Bool {
  (0x61 ... 0x7a).contains(c) || (0x41 ... 0x5a).contains(c) || c == "_" || isDigit(c)
}

/// Returns `true` iff `c` may appear in an unquoted LLVM name.
func isLLVMName(_ c: UInt16) -> Bool {
  isWord(c) || c == "-" || c == "$" || c == "."
}

/// Returns `true` iff `a` is the code unit of `b`.
///
/// - Requires: `b` is in the Basic Multilingual Plane.
func == (a: UInt16, b: Unicode.Scalar) -> Bool {
  UInt32(a) == b.value
}

extension String {

  /// Creates an instance from its UTF-16 code units.
  init(_ s: CodeUnits) {
    self.init(decoding: s, as: UTF16.self)
  }

}
