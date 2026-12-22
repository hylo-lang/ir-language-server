// Places the lanes of a slice like a layered graph turned sideways. Kept in step with
// `packages/ir-core/src/lane-layout.ts`.

/// The lanes of a slice, ordered from left to right by signed distance.
///
/// The farthest values of the backward slice are leftmost and the farthest values of the forward
/// slice closest to the code. Values at the same distance whose spans do not overlap share a lane;
/// otherwise they are ordered by the lane of their neighbor toward the criterion, keeping subtrees
/// together. Values occurring once have no lane.
public struct LaneLayout: Sendable {

  /// A member of a slice drawn in a lane, spanning lines `first ... last`.
  public struct Lane: Sendable {

    /// The member drawn, as an index in `Slice.members`.
    public let member: Int

    /// The position of the lane, 0 being the closest to the code.
    public fileprivate(set) var index = 0

    /// The first line of the lane.
    public let first: Int

    /// The last line of the lane.
    public let last: Int

    /// The position of the lane among those at the same distance.
    fileprivate var sublane = 0

  }

  /// The lanes, by signed distance.
  public let lanes: [Lane]

  /// The number of positions that the lanes occupy.
  public let count: Int

  /// Creates the layout of `s`, a slice of `m`, dropping the farthest distances first to use at
  /// most `maxLanes` lanes, except that the criterion's is always kept.
  ///
  /// - Complexity: O(n · k · log(n)) where n is the number of values of `s` and k the number of
  ///   lanes before dropping any.
  public init(_ s: Slice, in m: Module, maxLanes: Int) {
    // The lanes at each signed distance.
    var levels: [Int: [Lane]] = [:]
    for (i, x) in s.members.enumerated() {
      let lines = ((m.values[x.value].definition.map({ [$0] }) ?? []) + x.uses).map(\.line)
      if lines.count > 1 {
        levels[x.distance, default: []].append(
          .init(member: i, first: lines.min()!, last: lines.max()!))
      }
    }

    // Fill distances outward from the criterion, so that each value's neighbor is placed first.
    let reach = levels.keys.map(abs).max() ?? 0
    var sublaneOf: [Int: Int] = [:]
    var widths: [Int: Int] = [:]
    for i in 0 ... 2 * reach {
      let d = i.isMultiple(of: 2) ? -(i / 2) : (i + 1) / 2
      let keyed = (levels[d] ?? []).map { (l) in
        (key: neighborSublane(of: s.members[l.member], in: s, m, sublaneOf), lane: l)
      }
      // Members break ties because the order must be stable, which `sorted` does not promise.
      var level = keyed.sorted(by: { (a, b) in
        (a.key, a.lane.first, a.lane.member) < (b.key, b.lane.first, b.lane.member)
      }).map(\.lane)
      var occupied: [[ClosedRange<Int>]] = []
      for j in level.indices {
        let span = level[j].first ... level[j].last
        var k = 0
        while k < occupied.count && !insert(span, in: &occupied[k]) { k += 1 }
        if k == occupied.count { occupied.append([span]) }
        level[j].sublane = k
        sublaneOf[s.members[level[j].member].value] = k
      }
      levels[d] = level
      widths[d] = occupied.count
    }

    // Drop the farthest distances until the lanes fit.
    let distances = levels.filter({ !$0.value.isEmpty }).keys
    var from = min(0, distances.min() ?? 0)
    var to = max(0, distances.max() ?? 0)
    var count = widths.values.reduce(0, +)
    while count > maxLanes && from < to {
      if to > -from {
        count -= widths[to]!
        to -= 1
      } else {
        count -= widths[from]!
        from += 1
      }
    }

    // Number positions from the left; in the backward slice, sublane 0 is next to the criterion.
    var lanes: [Lane] = []
    var left = 0
    for d in from ... to {
      let width = widths[d]!
      for var l in levels[d]! {
        l.index = count - 1 - left - (d < 0 ? width - 1 - l.sublane : l.sublane)
        lanes.append(l)
      }
      left += width
    }
    self.lanes = lanes
    self.count = count
  }

}

/// Inserts `s` in `spans`, which are disjoint and in order, unless it overlaps one of them.
private func insert(_ s: ClosedRange<Int>, in spans: inout [ClosedRange<Int>]) -> Bool {
  // Find the number of spans starting no later than the end of `s`.
  var (low, high) = (0, spans.count)
  while low < high {
    let middle = (low + high) / 2
    if spans[middle].lowerBound <= s.upperBound { low = middle + 1 } else { high = middle }
  }
  if low > 0 && spans[low - 1].upperBound >= s.lowerBound { return false }
  spans.insert(s, at: low)
  return true
}

/// Returns the smallest sublane among the neighbors of `x` one edge closer to the criterion of `s`,
/// a slice of `m`, according to `sublaneOf`, or 0 if none is placed.
private func neighborSublane(
  of x: Slice.Member, in s: Slice, _ m: Module, _ sublaneOf: [Int: Int]
) -> Int {
  let closer = x.distance - x.distance.signum()
  let neighbors = x.distance > 0 ? m.operands(defining: x.value) : m.results(of: x.uses)
  return neighbors.compactMap({ s.distance[$0] == closer ? sublaneOf[$0] : nil }).min() ?? 0
}
