// Program slices over def-use edges. Kept in step with `packages/ir-core/src/slice.ts`.

/// The program slice of a value, its criterion: the values it transitively depends on (the
/// backward slice) and the values transitively depending on it (the forward slice).
///
/// Only def-use edges are followed: a slice does not say what flows through memory.
public struct Slice: Sendable {

  /// A value of a slice.
  public struct Member: Sendable {

    /// The value, as an index in `Module.values`.
    public let value: Int

    /// The signed number of def-use edges between the criterion and `value`: positive in the
    /// forward slice, negative in the backward slice, 0 for the criterion.
    public let distance: Int

    /// The uses of `value` along the slice's def-use edges.
    public let uses: [Occurrence]

  }

  /// The values of the slice, the criterion first.
  public let members: [Member]

  /// The signed distance of each value of the slice; see `Member.distance`.
  public let distance: [Int: Int]

  /// The signed distance of each line of the slice: the distance of the nearest use or definition it
  /// contains, forward distances taking precedence, 0 for the criterion's definition.
  public let lineDistance: [Int: Int]

  /// Creates the slice of `criterion` in `m`.
  ///
  /// - Complexity: O(n) where n is the number of occurrences in the criterion's function.
  public init(of criterion: Int, in m: Module) {
    var order: [Int] = []
    var distance: [Int: Int] = [:]
    var lineDistance: [Int: Int] = [:]
    for (v, d) in reach(criterion, through: m.operands(defining:)) {
      order.append(v)
      distance[v] = -d
      // Values come nearest first.
      if let o = m.values[v].definition, lineDistance[o.line] == nil { lineDistance[o.line] = -d }
    }
    for (v, d) in reach(criterion, through: { m.results(of: m.values[$0].uses) }) {
      if distance.updateValue(d, forKey: v) == nil { order.append(v) }
      for u in m.values[v].uses {
        // A forward distance already set is no greater.
        if (lineDistance[u.line] ?? 0) <= 0 { lineDistance[u.line] = d + 1 }
      }
    }
    if let o = m.values[criterion].definition { lineDistance[o.line] = 0 }

    self.members = order.map { (v) in
      let uses = m.values[v].uses.filter { (u) in
        // A value of the backward slice may have uses outside the slice.
        distance[v]! >= 0 || m.results(of: [u]).contains(where: { (distance[$0] ?? 1) <= 0 })
      }
      return Member(value: v, distance: distance[v]!, uses: uses)
    }
    self.distance = distance
    self.lineDistance = lineDistance
  }

}

extension Module {

  /// Returns the operands of the instruction defining `v`, if any.
  func operands(defining v: Int) -> [Int] {
    values[v].definition?.instruction.map({ instructions[$0].operands }) ?? []
  }

  /// Returns the values defined by the instructions containing `uses`.
  func results(of uses: [Occurrence]) -> [Int] {
    uses.compactMap({ (u) in u.instruction.flatMap({ instructions[$0].result }) })
  }

}

/// Returns the values reached from `start` through `next`, `start` included, each with the smallest
/// number of steps reaching it, in order of steps.
private func reach(_ start: Int, through next: (Int) -> [Int]) -> [(value: Int, steps: Int)] {
  var seen: Set = [start]
  var result = [(value: start, steps: 0)]
  var i = 0
  while i < result.count {
    let (v, d) = result[i]
    for w in next(v) where seen.insert(w).inserted {
      result.append((w, d + 1))
    }
    i += 1
  }
  return result
}
