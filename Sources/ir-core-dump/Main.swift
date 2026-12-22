import Foundation
import IRCore

/// Reads cases from standard input, a JSON object per line, and writes the description of what
/// the core computes about each as a line of JSON.
///
/// `equivalence/dump.ts` describes what the JavaScript core computes in the same form.
@main struct Main {

  static func main() throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    while let line = readLine() {
      let c = try JSONDecoder().decode(Case.self, from: Data(line.utf8))
      try FileHandle.standardOutput.write(
        contentsOf: encoder.encode(Description(of: c)) + Data("\n".utf8))
    }
  }

}
