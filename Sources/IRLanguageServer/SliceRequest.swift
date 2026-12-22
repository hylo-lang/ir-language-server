import IRCore
import LanguageServerProtocol

/// The parameters of `hylo/irSlice`, a request for the slice of the value at a position.
public struct SliceParams: Codable, Sendable {

  /// The document.
  public let textDocument: TextDocumentIdentifier

  /// The position of the value.
  public let position: Position

  /// The largest number of lanes to lay out, 20 by default.
  public let maxLanes: Int?

}

/// The slice of a value and the lanes to draw for it.
public struct SliceResponse: Codable, Sendable {

  /// A value of the slice.
  public struct Member: Codable, Sendable {

    /// The name, including its leading `%`.
    public let name: String

    /// The signed distance from the criterion.
    public let distance: Int

    /// Where the value is defined, if it is.
    public let definition: LSPRange?

    /// Where the value is used along the slice's def-use edges.
    public let uses: [LSPRange]

  }

  /// A lane drawing a member.
  public struct Lane: Codable, Sendable {

    /// The index of the member in `members`.
    public let member: Int

    /// The position of the lane, 0 being the closest to the code.
    public let index: Int

    /// The first line of the lane.
    public let first: Int

    /// The last line of the lane.
    public let last: Int

  }

  /// The signed distance of a line.
  public struct Line: Codable, Sendable {

    /// The zero-based line.
    public let line: Int

    /// The signed distance from the criterion.
    public let distance: Int

  }

  /// The values of the slice, the criterion first.
  public let members: [Member]

  /// The lines of the slice, in order.
  public let lines: [Line]

  /// The lanes, by signed distance.
  public let lanes: [Lane]

  /// The number of positions that the lanes occupy.
  public let laneCount: Int

  /// Creates the slice of `v` in `m`, with at most `maxLanes` lanes.
  init(_ v: Int, in m: Module, maxLanes: Int) {
    let s = Slice(of: v, in: m)
    let l = LaneLayout(s, in: m, maxLanes: maxLanes)
    members = s.members.map { (x) in
      Member(
        name: m.values[x.value].name, distance: x.distance,
        definition: m.values[x.value].definition.map({ LSPRange($0) }),
        uses: x.uses.map({ LSPRange($0) }))
    }
    lines = s.lineDistance.sorted(by: { $0.key < $1.key }).map { (l) in
      Line(line: l.key, distance: l.value)
    }
    lanes = l.lanes.map({ Lane(member: $0.member, index: $0.index, first: $0.first, last: $0.last) }
    )
    laneCount = l.count
  }

}
