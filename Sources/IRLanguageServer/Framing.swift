import Foundation

/// The messages of a stream in which each is preceded by headers giving its length.
public struct MessageBuffer {

  /// The bytes received that belong to no message returned yet.
  private var bytes = Data()

  /// Creates an empty instance.
  public init() {}

  /// Adds `d` to the stream.
  public mutating func append(_ d: Data) {
    bytes.append(d)
  }

  /// Removes and returns the next message, if it was received entirely.
  ///
  /// - Throws: if the headers do not give the length of the message.
  public mutating func next() throws -> Data? {
    guard let headers = bytes.range(of: Data("\r\n\r\n".utf8)) else { return nil }
    let fields = String(decoding: bytes[..<headers.lowerBound], as: UTF8.self)
      .split(separator: "\r\n").map({ $0.split(separator: ":", maxSplits: 1) })
    let length = fields.first(where: { $0.first?.lowercased() == "content-length" })?.last
    guard let n = length.flatMap({ Int($0.filter({ $0 != " " })) }), n >= 0 else {
      throw FramingError.missingLength
    }
    guard bytes.endIndex - headers.upperBound >= n else { return nil }
    let end = headers.upperBound + n
    defer { bytes = Data(bytes[end...]) }
    return Data(bytes[headers.upperBound ..< end])
  }

}

/// An error in the framing of messages, after which a stream cannot be read further.
public enum FramingError: Error {

  /// The headers of a message do not give its length.
  case missingLength

}

/// Returns `message` preceded by its headers.
public func framed(_ message: Data) -> Data {
  Data("Content-Length: \(message.count)\r\n\r\n".utf8) + message
}
