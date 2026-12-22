import Foundation
import IRCore
import JSONRPC
import LanguageServerProtocol

/// A language server for IR, exchanging JSON-RPC messages with its client one at a time.
public struct Server {

  /// The dialects of the open documents.
  private var dialects: [DocumentUri: Dialect] = [:]

  /// The open documents whose text is known.
  private var documents: [DocumentUri: Module] = [:]

  /// `true` iff the client initialized the server.
  private var isInitialized = false

  /// `true` iff the client requested the server to shut down.
  private var isShutDown = false

  /// The status with which the process must exit, once the client asked for it.
  public private(set) var exitStatus: Int32?

  /// Creates an instance without documents.
  public init() {}

  /// Returns the answer to `message`, a JSON-RPC message, if it calls for one.
  public mutating func handle(_ message: Data) -> Data? {
    let h: Header
    do {
      h = try JSONDecoder().decode(Header.self, from: message)
    } catch {
      let isJSON =
        (try? JSONSerialization.jsonObject(with: message, options: .fragmentsAllowed)) != nil
      let e = AnyJSONRPCResponseError(
        code: isJSON ? ErrorCodes.InvalidRequest : ErrorCodes.ParseError, message: "\(error)")
      return encoded(JSONRPCMessage.undecodableId(e))
    }

    // Messages without a method are responses, and the server sends no request.
    guard let method = h.method else { return nil }
    guard let id = h.id else {
      notice(method, in: message)
      return nil
    }
    do {
      return try answer(to: method, id: id, in: message)
    } catch let e as AnyJSONRPCResponseError {
      return failure(id, e)
    } catch {
      return failure(id, .init(code: ErrorCodes.InvalidParams, message: "\(error)"))
    }
  }

  /// Returns the response to the request `id` for `method` encoded in `message`.
  private mutating func answer(to method: String, id: JSONId, in message: Data) throws -> Data {
    func respond<P: Decodable, R: Encodable>(_ f: (P) throws -> R) throws -> Data {
      encoded(JSONRPCResponse(id: id, result: try f(parameters(of: message))))
    }

    if isShutDown {
      throw AnyJSONRPCResponseError(
        code: ErrorCodes.InvalidRequest, message: "The server is shut down")
    }
    if !isInitialized && method != "initialize" {
      throw AnyJSONRPCResponseError(
        code: ErrorCodes.ServerNotInitialized, message: "The server is not initialized")
    }

    switch method {
    case "initialize":
      isInitialized = true
      return encoded(JSONRPCResponse(id: id, result: initializationResponse))
    case "shutdown":
      isShutDown = true
      return encoded(JSONRPCResponse(id: id, result: nil as JSONValue?))
    case "textDocument/definition":
      return try respond(definition)
    case "textDocument/references":
      return try respond(references)
    case "textDocument/documentHighlight":
      return try respond(documentHighlight)
    case "textDocument/hover":
      return try respond(hover)
    case "textDocument/prepareRename":
      return try respond(prepareRename)
    case "textDocument/rename":
      return try respond(rename)
    case "hylo/irSlice":
      return try respond(slice)
    default:
      throw AnyJSONRPCResponseError(
        code: ErrorCodes.MethodNotFound, message: "Unknown method: \(method)")
    }
  }

  /// Handles the notification of `method` encoded in `message`, ignoring it if it is malformed.
  ///
  /// A document with a malformed change is forgotten until its next change, so that no answer is
  /// about an old text.
  private mutating func notice(_ method: String, in message: Data) {
    switch method {
    case "exit":
      exitStatus = isShutDown ? 0 : 1
    case "textDocument/didOpen":
      guard let p: DidOpenTextDocumentParams = try? parameters(of: message) else { return }
      let d = p.textDocument
      let l = dialect(of: d.uri, language: d.languageId)
      dialects[d.uri] = l
      documents[d.uri] = Module(d.text, in: l)
    case "textDocument/didChange":
      // Changes hold the whole text, as the capabilities of the server ask.
      guard let d: ChangedDocument = try? parameters(of: message),
        let dialect = dialects[d.textDocument.uri]
      else { return }
      let p: DidChangeTextDocumentParams? = try? parameters(of: message)
      documents[d.textDocument.uri] = (p?.contentChanges.last).map({ Module($0.text, in: dialect) })
    case "textDocument/didClose":
      guard let p: DidCloseTextDocumentParams = try? parameters(of: message) else { return }
      dialects[p.textDocument.uri] = nil
      documents[p.textDocument.uri] = nil
    default:
      break
    }
  }

  /// Returns the document at `uri` and its occurrence at `p`, if any.
  private func target(
    _ uri: DocumentUri, _ p: Position
  ) throws -> (module: Module, occurrence: Occurrence)? {
    guard let m = documents[uri] else {
      throw AnyJSONRPCResponseError(
        code: ErrorCodes.InvalidParams, message: "Document is not open: \(uri)")
    }
    return m.occurrence(line: p.line, column: p.character).map({ (m, $0) })
  }

  /// Returns the definition of the value at the position in `p`.
  private func definition(_ p: TextDocumentPositionParams) throws -> DefinitionResponse {
    guard let (m, o) = try target(p.textDocument.uri, p.position) else { return nil }
    return m.values[o.value].definition.map { (d) in
      .optionA(Location(uri: p.textDocument.uri, range: LSPRange(d)))
    }
  }

  /// Returns the uses of the value at the position in `p`, and its definitions if requested.
  private func references(_ p: ReferenceParams) throws -> ReferenceResponse {
    guard let (m, o) = try target(p.textDocument.uri, p.position) else { return nil }
    let v = m.values[o.value]
    return (p.context.includeDeclaration ? v.occurrences : v.uses).map { (o) in
      Location(uri: p.textDocument.uri, range: LSPRange(o))
    }
  }

  /// Returns the occurrences of the value at the position in `p`.
  private func documentHighlight(
    _ p: TextDocumentPositionParams
  ) throws -> DocumentHighlightResponse {
    guard let (m, o) = try target(p.textDocument.uri, p.position) else { return nil }
    let uses = Set(m.values[o.value].uses)
    return m.values[o.value].occurrences.map { (o) in
      DocumentHighlight(range: LSPRange(o), kind: uses.contains(o) ? .Read : .Write)
    }
  }

  /// Returns the text defining the value at the position in `p`, and its number of uses.
  private func hover(_ p: TextDocumentPositionParams) throws -> HoverResponse {
    guard let (m, o) = try target(p.textDocument.uri, p.position) else { return nil }
    let language = m.dialect == .llvm ? "llvm" : "hylo-ir"
    let n = m.values[o.value].uses.count
    let text = """
      ```\(language)
      \(m.definitionText(of: o.value))
      ```
      \(n) use\(n == 1 ? "" : "s")
      """
    return Hover(
      contents: .optionC(MarkupContent(kind: .markdown, value: text)), range: LSPRange(o))
  }

  /// Returns the range of the name at the position in `p`.
  private func prepareRename(_ p: PrepareRenameParams) throws -> PrepareRenameResponse {
    try target(p.textDocument.uri, p.position).map({ .optionA(LSPRange($0.occurrence)) })
  }

  /// Returns the edits renaming the value at the position in `p`.
  private func rename(_ p: RenameParams) throws -> RenameResponse {
    guard let (m, o) = try target(p.textDocument.uri, p.position) else { return nil }
    guard let edits = m.renaming(o.value, to: p.newName) else {
      throw AnyJSONRPCResponseError(
        code: ErrorCodes.InvalidParams,
        message: "'\(m.values[o.value].name)' cannot be renamed to '\(p.newName)'")
    }
    let changes = edits.map { (e) in
      TextEdit(range: LSPRange(line: e.line, start: e.start, end: e.end), newText: e.text)
    }
    return WorkspaceEdit(changes: [p.textDocument.uri: changes], documentChanges: nil)
  }

  /// Returns the slice of the value at the position in `p`, with its lanes.
  private func slice(_ p: SliceParams) throws -> SliceResponse? {
    guard let (m, o) = try target(p.textDocument.uri, p.position) else { return nil }
    return SliceResponse(o.value, in: m, maxLanes: p.maxLanes ?? 20)
  }

}

/// The answer to a client's `initialize` request.
private let initializationResponse: InitializationResponse = {
  var c = ServerCapabilities()
  c.textDocumentSync = .optionB(.full)
  c.definitionProvider = .optionA(true)
  c.referencesProvider = .optionA(true)
  c.documentHighlightProvider = .optionA(true)
  c.hoverProvider = .optionA(true)
  c.renameProvider = .optionB(RenameOptions(prepareProvider: true))
  return .init(
    capabilities: c, serverInfo: ServerInfo(name: "ir-language-server", version: "0.0.2"))
}()

/// Returns the dialect of the document at `uri`, whose language the client identifies as
/// `language`.
private func dialect(of uri: DocumentUri, language: String) -> Dialect {
  let extensions = [".ll", ".llvm-ir.expected", ".llvm-ir.observed"]
  // Editors show old versions of files at addresses with a query.
  let path = uri.prefix(while: { $0 != "?" && $0 != "#" })
  let isLLVM = language.hasPrefix("llvm") || extensions.contains(where: path.hasSuffix)
  return isLLVM ? .llvm : .hylo
}

/// Returns the response reporting `e` to the request `id`.
private func failure(_ id: JSONId, _ e: AnyJSONRPCResponseError) -> Data {
  encoded(JSONRPCResponse<JSONValue>(id: id, content: .failure(e)))
}

/// Returns the parameters of `message`, a JSON-RPC request or notification.
private func parameters<P: Decodable>(of message: Data) throws -> P {
  try JSONDecoder().decode(Parameters<P>.self, from: message).params
}

/// Returns `m` encoded as JSON.
private func encoded<T: Encodable>(_ m: T) -> Data {
  do {
    return try JSONEncoder().encode(m)
  } catch {
    preconditionFailure("cannot encode \(m): \(error)")
  }
}

/// The parts of a JSON-RPC message telling its kind.
private struct Header: Decodable {

  /// The identity of the request or response, if any.
  let id: JSONId?

  /// The method of the request or notification, if any.
  let method: String?

}

/// The parameters of a JSON-RPC request or notification.
private struct Parameters<P: Decodable>: Decodable {

  /// The parameters.
  let params: P

}

/// The part of the parameters of a `textDocument/didChange` notification naming the document.
private struct ChangedDocument: Decodable {

  /// The document that changed.
  let textDocument: TextDocumentIdentifier

}

extension LSPRange {

  /// Creates the range of the columns `start ..< end` of `line`.
  fileprivate init(line: Int, start: Int, end: Int) {
    self.init(
      start: Position(line: line, character: start), end: Position(line: line, character: end))
  }

  /// Creates the range of `o`.
  init(_ o: Occurrence) {
    self.init(line: o.line, start: o.start, end: o.end)
  }

}
