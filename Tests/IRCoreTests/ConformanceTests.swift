import Foundation
import IRCore
import Testing

/// A case and what the core must compute about it.
private struct Golden: Decodable {

  let input: Case
  let expected: Description

  init(from decoder: any Decoder) throws {
    var c = try decoder.unkeyedContainer()
    input = try c.decode(Case.self)
    expected = try c.decode(Description.self)
  }

}

/// The results recorded by the JavaScript core's `npm run bless`.
@Test func computesWhatIsRecorded() throws {
  let file = URL(filePath: #filePath).deletingLastPathComponent()
    .appending(path: "../../conformance/expected.jsonl")
  let lines = try Data(contentsOf: file).split(separator: UInt8(ascii: "\n"))
  #expect(lines.count > 100)
  for (i, l) in lines.enumerated() {
    let g = try JSONDecoder().decode(Golden.self, from: l)
    #expect(Description(of: g.input) == g.expected, "line \(i + 1): \(g.input.text)")
  }
}

@Test func namesDifferingOnlyInNormalizationAreDistinct() {
  let m = Module("define void @f(i32 %\"\u{e9}\", i32 %\"e\u{301}\") {\n}", in: .llvm)
  #expect(m.values.count == 2)
}
