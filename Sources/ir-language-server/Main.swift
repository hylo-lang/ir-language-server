import Foundation
import IRLanguageServer

/// Serves the language server over standard input and output.
@main struct Main {

  static func main() {
    do {
      try serve()
    } catch {
      try? FileHandle.standardError.write(contentsOf: Data("ir-language-server: \(error)\n".utf8))
      exit(1)
    }
  }

  /// Answers messages until the client asks to exit or closes the input.
  private static func serve() throws -> Never {
    var server = Server()
    var buffer = MessageBuffer()
    while true {
      while let m = try buffer.next() {
        if let r = server.handle(m) { try FileHandle.standardOutput.write(contentsOf: framed(r)) }
        if let s = server.exitStatus { exit(s) }
      }
      let d = FileHandle.standardInput.availableData
      // The client is gone without having asked the server to exit.
      if d.isEmpty { exit(1) }
      buffer.append(d)
    }
  }

}
