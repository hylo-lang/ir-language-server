// A def-use model of IR text. Kept in step with `packages/ir-core/src/model.ts`.

/// What a name denotes.
public enum ValueKind: String, Sendable {

  /// The result of an instruction, or a name that the text does not define.
  case register

  /// A parameter of a function.
  case parameter

  /// A basic block.
  case block

}

/// An appearance of a value's name: a definition or a use.
public struct Occurrence: Hashable, Sendable {

  /// The zero-based line.
  public let line: Int

  /// The zero-based column of the first character, in UTF-16 code units.
  public let start: Int

  /// The column past the last character.
  public let end: Int

  /// The value named, as an index in `Module.values`.
  public let value: Int

  /// The instruction containing the occurrence, as an index in `Module.instructions`, if any.
  public let instruction: Int?

  /// `true` iff the name is written with its `%`, unlike in LLVM's labels.
  public let hasSigil: Bool

}

/// A register, parameter or block of a function.
public struct Value: Sendable {

  /// The code units of `name`.
  let units: CodeUnits

  /// What the name denotes; `register` if the text does not define it.
  public fileprivate(set) var kind = ValueKind.register

  /// The function to which the value belongs, as an index in `Module.signatures`.
  public let function: Int

  /// The definition, if any; the first one if the text has several.
  public fileprivate(set) var definition: Occurrence?

  /// The uses, in text order.
  public fileprivate(set) var uses: [Occurrence] = []

  /// Every occurrence, in text order.
  public fileprivate(set) var occurrences: [Occurrence] = []

  /// Creates a value of `function` without occurrences, named `units`.
  fileprivate init(_ units: CodeUnits, in function: Int) {
    self.units = units
    self.function = function
  }

  /// The name, including its leading `%`.
  public var name: String { .init(units) }

}

/// An instruction of a function body, which may span several lines.
public struct Instruction: Sendable {

  /// The text, without comments and the indentation of its first line.
  public fileprivate(set) var text: String

  /// The value that the instruction defines, if any.
  public fileprivate(set) var result: Int?

  /// The values used, in text order.
  public fileprivate(set) var operands: [Int] = []

}

/// A replacement of the columns `start ..< end` of line `line` by `text`.
public struct Edit: Hashable, Sendable {

  /// The zero-based line.
  public let line: Int

  /// The first column replaced.
  public let start: Int

  /// The column past the last one replaced.
  public let end: Int

  /// The replacement.
  public let text: String

}

/// The def-use structure of an IR text.
public struct Module: Sendable {

  /// The values of a function, by name.
  private typealias Scope = [CodeUnits: Int]

  /// The syntax of the text.
  public let dialect: Dialect

  /// The values, in the order in which they are first named.
  public private(set) var values: [Value] = []

  /// The instructions, in text order.
  public private(set) var instructions: [Instruction] = []

  /// The header of each function, without its trailing `{`.
  public private(set) var signatures: [String] = []

  /// The occurrences of each line, in column order.
  public private(set) var occurrences: [[Occurrence]] = []

  /// The names denoting types, in LLVM IR.
  private var types: Set<CodeUnits> = []

  /// The names of the blocks that LLVM IR refers to along with their function, from any place.
  private var qualifiedNames: Set<CodeUnits> = []

  /// Parses `text`, written in `dialect`.
  ///
  /// - Complexity: O(n) where n is the length of `text`.
  public init(_ text: String, in dialect: Dialect) {
    self.dialect = dialect
    // The values of the function being parsed, if any.
    var scope: Scope?
    // The instruction that the next line may continue, and the number of brackets it left open.
    var current: Int?
    var depth = 0

    for (l, line) in lines(of: text).enumerated() {
      let s = ScannedLine(line[...], in: dialect)
      occurrences.append([])
      for n in s.names where n.isQualified { qualifiedNames.insert(n.text) }
      if scope == nil {
        if let t = declaredType(s) {
          types.insert(t)
        } else if s.code.starts(with: (dialect == .llvm ? "define " : "fun ").utf16),
          s.code.last! == "{"
        {
          var values: Scope = [:]
          current = nil
          signatures.append(String(withoutTrailingBlanks(s.code.dropLast())))
          for n in valueNames(s) {
            define(n.text, as: .parameter, at: (l, n.start, n.end), by: nil, in: &values)
          }
          scope = values
        }
      } else if s.code.elementsEqual("}".utf16) {
        scope = nil
      } else if s.code.isEmpty {
        // A comment does not end an instruction.
        if line.allSatisfy(isBlank) { current = nil }
      } else if let i = current, continuesInstruction(s, leavingOpen: depth) {
        instructions[i].text += "\n" + String(s.code)
        depth += s.depth
        use(valueNames(s)[...], on: l, by: i, in: &scope!)
      } else {
        current = parseBodyLine(s, at: l, in: &scope!)
        depth = s.depth
      }
    }
  }

  /// Returns the occurrence at `column` of `line`, including just past its end, if any.
  public func occurrence(line: Int, column: Int) -> Occurrence? {
    guard occurrences.indices.contains(line) else { return nil }
    return occurrences[line].first(where: { ($0.start ... $0.end).contains(column) })
  }

  /// Returns the text defining `v`: its instruction, its label, or its function's header.
  public func definitionText(of v: Int) -> String {
    let x = values[v]
    switch x.kind {
    case .register:
      return x.definition?.instruction.map({ instructions[$0].text }) ?? x.name
    case .block:
      return x.name + ":"
    case .parameter:
      return signatures[x.function]
    }
  }

  /// Returns the edits renaming `v` to `name`, whose leading `%` may be omitted, or `nil` if `name`
  /// is not a valid name, is already used in the function of `v`, or if the edits would not preserve
  /// the meaning of the text.
  ///
  /// - Complexity: O(n) where n is the number of values of the module.
  public func renaming(_ v: Int, to name: String) -> [Edit]? {
    let units = Array(name.utf16)[...]
    let bare = units.starts(with: "%".utf16) ? units.dropFirst() : units
    // Names are restricted to what the compiler's tests treat as names in either IR.
    guard !bare.isEmpty, bare.allSatisfy(isWord) else { return nil }
    let renamed = Array("%\(String(bare))".utf16)[...]
    // LLVM requires numbers to increase.
    if dialect == .llvm && isDigit(bare.first!) && renamed != values[v].units { return nil }
    guard isRenamable(v) else { return nil }

    // LLVM's quotes are not part of a name.
    let spellings = [renamed, Array("%\"\(String(bare))\"".utf16)[...]]
    let isTaken = values.indices.contains { (w) in
      w != v && values[w].function == values[v].function && spellings.contains(values[w].units)
    }
    if isTaken || spellings.contains(where: types.contains) { return nil }
    return values[v].occurrences.map { (o) in
      Edit(line: o.line, start: o.start, end: o.end, text: String(o.hasSigil ? renamed : bare))
    }
  }

  /// Returns `true` iff every mention of `v` is known, and renaming it affects no other value.
  private func isRenamable(_ v: Int) -> Bool {
    let x = values[v]
    if x.definition == nil || types.contains(x.units) { return false }
    if x.kind == .block { return !qualifiedNames.contains(x.units) }
    // The entry block of an LLVM function may have no label; its number then follows the
    // parameters'. It is the only number that a function uses without defining it.
    func isNumber(_ w: Value) -> Bool { dialect == .llvm && isDigit(w.units.dropFirst().first!) }
    return
      !(x.kind == .parameter && isNumber(x)
      && values.contains(where: { (w) in
        w.function == x.function && w.definition == nil && isNumber(w)
      }))
  }

  /// Returns the name of the type that `s` declares, if any.
  private func declaredType(_ s: ScannedLine) -> CodeUnits? {
    guard dialect == .llvm, let n = s.names.first, n.start == 0 else { return nil }
    let i = skip(s.code, from: n.end, while: isBlank)
    guard i < s.code.endIndex, s.code[i] == "=" else { return nil }
    let t = s.code[skip(s.code, from: i + 1, while: isBlank)...]
    return t.starts(with: "type".utf16) && !(t.dropFirst(4).first.map(isWord) ?? false)
      ? n.text : nil
  }

  /// Returns the names of `s` that denote values of the function containing it.
  private func valueNames(_ s: ScannedLine) -> [ScannedName] {
    s.names.filter({ !$0.isQualified && !types.contains($0.text) })
  }

  /// Returns `true` iff `s` continues an instruction that left `depth` brackets open.
  private func continuesInstruction(_ s: ScannedLine, leavingOpen depth: Int) -> Bool {
    // LLVM writes the cases of a `switch` and the destinations of an `invoke` on their own lines.
    dialect == .llvm
      && (depth > 0
        || s.code[skip(s.code, from: 0, while: isBlank)...].starts(with: "to label ".utf16))
  }

  /// Parses `s`, line `l` of a function with values `scope`; returns its instruction, if any.
  private mutating func parseBodyLine(
    _ s: ScannedLine, at l: Int, in scope: inout Scope
  ) -> Int? {
    if let end = endOfLabel(s.code) {
      let name = s.code[..<end]
      let sigil = name.starts(with: "%".utf16) ? [] : Array("%".utf16)
      define((sigil + name)[...], as: .block, at: (l, 0, end), by: nil, in: &scope)
      return nil
    }

    let indentation = skip(s.code, from: 0, while: isBlank)
    let i = instructions.count
    instructions.append(.init(text: String(s.code[indentation...])))
    var names = valueNames(s)[...]
    if let n = names.first, n.start == indentation,
      s.code[skip(s.code, from: n.end, while: isBlank)...].starts(with: "=".utf16)
    {
      names.removeFirst()
      let r = define(n.text, as: .register, at: (l, n.start, n.end), by: i, in: &scope)
      instructions[i].result = r
    }
    use(names, on: l, by: i, in: &scope)
    return i
  }

  /// Returns the end of the name of the label that `code` is, if it is one.
  private func endOfLabel(_ code: CodeUnits) -> Int? {
    switch dialect {
    case .hylo:
      guard code.first! == "%", let end = endOfName(in: code, at: 0, in: .hylo) else { return nil }
      return code[end...].elementsEqual(":".utf16) ? end : nil
    case .llvm:
      let end =
        code.first! == "\"" ? endOfString(in: code, at: 0) : skip(code, from: 0, while: isLLVMName)
      guard let end, end > 0 else { return nil }
      return code[end...].starts(with: ":".utf16) ? end : nil
    }
  }

  /// Records the uses `names` of instruction `i` on line `l`.
  private mutating func use(
    _ names: ArraySlice<ScannedName>, on l: Int, by i: Int, in scope: inout Scope
  ) {
    for n in names {
      let v = demand(n.text, in: &scope)
      let o = Occurrence(
        line: l, start: n.start, end: n.end, value: v, instruction: i, hasSigil: true)
      values[v].uses.append(o)
      instructions[i].operands.append(v)
      record(o)
    }
  }

  /// Records that `name` is defined at `site` by instruction `i`, if any, and returns the value it
  /// denotes.
  @discardableResult
  private mutating func define(
    _ name: CodeUnits, as kind: ValueKind, at site: (line: Int, start: Int, end: Int), by i: Int?,
    in scope: inout Scope
  ) -> Int {
    let v = demand(name, in: &scope)
    let o = Occurrence(
      line: site.line, start: site.start, end: site.end, value: v, instruction: i,
      hasSigil: site.end - site.start == name.count)
    if values[v].definition == nil {
      values[v].kind = kind
      values[v].definition = o
    }
    record(o)
    return v
  }

  /// Adds `o` to the occurrences of its line and value.
  private mutating func record(_ o: Occurrence) {
    occurrences[o.line].append(o)
    values[o.value].occurrences.append(o)
  }

  /// Returns the value named `name` in `scope`, creating it if it was never seen.
  private mutating func demand(_ name: CodeUnits, in scope: inout Scope) -> Int {
    if let v = scope[name] { return v }
    values.append(.init(name, in: signatures.count - 1))
    scope[name] = values.count - 1
    return values.count - 1
  }

}

/// Returns the lines of `text`, which end with a line feed that a carriage return may precede.
private func lines(of text: String) -> [[UInt16]] {
  let ls = Array(text.utf16).split(separator: 0x0a, omittingEmptySubsequences: false)
  return ls.enumerated().map { (i, l) in
    Array(i < ls.count - 1 && l.last == 0x0d ? l.dropLast() : l)
  }
}
