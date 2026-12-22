// A description of everything that the core computes, to compare it with the JavaScript core. Kept
// in step with `equivalence/dump.ts`.

/// An input to both cores.
package struct Case: Codable {

  /// The text to parse.
  package let text: String

  /// The syntax of `text`.
  package let dialect: Dialect

  /// The limits with which to lay out the lanes of every slice.
  package let maxLanes: [Int]

  /// The names to which to rename every value.
  package let newNames: [String]

  /// The slices and renamings of only one value in `stride` are described.
  package let stride: Int

}

/// What the core computes about a case.
package struct Description: Codable, Equatable {

  struct Instruction: Codable, Equatable {
    let text: String
    let result: Int?
    let operands: [Int]
  }

  struct Occurrence: Codable, Equatable {
    let line, start, end, value: Int
    let instruction: Int?
    let hasSigil: Bool
  }

  struct Value: Codable, Equatable {
    let name, kind, text: String
    let function: Int
    let definition: [Int]?
    let uses, occurrences: [[Int]]
  }

  struct Edit: Codable, Equatable {
    let line, start, end: Int
    let text: String
  }

  struct Renaming: Codable, Equatable {
    let edits: [Edit]?
  }

  struct Member: Codable, Equatable {
    let value, distance: Int
    let uses: [[Int]]
  }

  struct Layout: Codable, Equatable {
    let count: Int
    let lanes: [[Int]]
  }

  struct Slice: Codable, Equatable {
    let members: [Member]
    let lines: [[Int]]
    let layouts: [Layout]
  }

  let instructions: [Instruction]
  let occurrences: [[Occurrence]]
  let queries: [[Int]]
  let renamings: [[Renaming]]
  let signatures: [String]
  let slices: [Slice]
  let values: [Value]

  /// Creates the description of `c`.
  package init(of c: Case) {
    func position(_ o: IRCore.Occurrence) -> [Int] { [o.line, o.start, o.end] }

    let m = Module(c.text, in: c.dialect)
    let sampled = m.values.indices.filter({ $0.isMultiple(of: c.stride) })
    instructions = m.instructions.map({
      .init(text: $0.text, result: $0.result, operands: $0.operands)
    })
    occurrences = m.occurrences.map { (os) in
      os.map { (o) in
        .init(
          line: o.line, start: o.start, end: o.end, value: o.value, instruction: o.instruction,
          hasSigil: o.hasSigil)
      }
    }
    queries = m.occurrences.indices.map { (l) in
      (0 ..< 24).map({ m.occurrence(line: l, column: $0)?.value ?? -1 })
    }
    renamings = sampled.map { (v) in
      c.newNames.map { (n) in
        Renaming(
          edits: m.renaming(v, to: n)?.map { (e) in
            .init(line: e.line, start: e.start, end: e.end, text: e.text)
          })
      }
    }
    signatures = m.signatures
    slices = sampled.map { (v) in
      let s = IRCore.Slice(of: v, in: m)
      return Slice(
        members: s.members.map { (x) in
          .init(value: x.value, distance: x.distance, uses: x.uses.map(position))
        },
        lines: s.lineDistance.sorted(by: { $0.key < $1.key }).map({ [$0.key, $0.value] }),
        layouts: c.maxLanes.map { (limit) in
          let l = LaneLayout(s, in: m, maxLanes: limit)
          return .init(
            count: l.count, lanes: l.lanes.map({ [$0.member, $0.index, $0.first, $0.last] }))
        })
    }
    values = m.values.indices.map { (v) in
      let x = m.values[v]
      return .init(
        name: x.name, kind: x.kind.rawValue, text: m.definitionText(of: v), function: x.function,
        definition: x.definition.map(position), uses: x.uses.map(position),
        occurrences: x.occurrences.map(position))
    }
  }

}
