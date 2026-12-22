import Foundation
import IRLanguageServer
import Testing

private let hylo = "file:///a%20b.raw-ir.expected"
private let llvm = "file:///b.llvm-ir.expected"

/// Returns the answer of `s` to `message`, given and returned as JSON objects.
private func send(_ message: [String: Any], to s: inout Server) throws -> NSDictionary? {
  let m = message.merging(["jsonrpc": "2.0"], uniquingKeysWith: { (a, _) in a })
  let answer = s.handle(try JSONSerialization.data(withJSONObject: m))
  return try answer.map({ try JSONSerialization.jsonObject(with: $0) as! NSDictionary })
}

/// Returns an initialized server.
private func initializedServer() throws -> Server {
  var s = Server()
  _ = try send(["id": 0, "method": "initialize", "params": ["capabilities": [:]]], to: &s)
  return s
}

/// Returns a server with a document in each dialect.
private func serverWithDocuments() throws -> Server {
  var s = try initializedServer()
  let texts = [
    hylo: "fun f(let %p0: S) {\n%b0:\n  %r0 = property \"é𝄞\" of %p0 as T\n  %r1 = end %r0\n}\n",
    llvm: "define void @f(i1 %0) {\n  br i1 %0, label %2, label %2\n2:\n  ret void\n}\n",
  ]
  for (uri, text) in texts {
    let d: [String: Any] = ["uri": uri, "languageId": "plaintext", "version": 1, "text": text]
    #expect(
      try send(["method": "textDocument/didOpen", "params": ["textDocument": d]], to: &s) == nil)
  }
  return s
}

/// Returns the parameters of a request about `character` of `line` in `uri`, adding `others`.
private func at(
  _ uri: String, _ line: Int, _ character: Int, _ others: [String: Any] = [:]
) -> [String: Any] {
  let p: [String: Any] = [
    "textDocument": ["uri": uri], "position": ["line": line, "character": character],
  ]
  return p.merging(others, uniquingKeysWith: { (_, b) in b })
}

/// Returns the JSON of the columns `start ..< end` of `line`.
private func range(_ line: Int, _ start: Int, _ end: Int) -> [String: Any] {
  ["start": ["line": line, "character": start], "end": ["line": line, "character": end]]
}

/// Returns the member `key` of the answer to the request for `method` with `params`.
private func answer(
  _ method: String, _ params: [String: Any], _ key: String = "result"
) throws -> NSObject? {
  var s = try serverWithDocuments()
  return try send(["id": 1, "method": method, "params": params], to: &s)?[key] as? NSObject
}

@Test func capabilitiesAreAdvertised() throws {
  var s = Server()
  let r = try send(["id": 1, "method": "initialize", "params": [:]], to: &s)
  #expect(
    (r?["result"] as? NSDictionary)?["capabilities"] as? NSDictionary == [
      "textDocumentSync": 1, "definitionProvider": true, "referencesProvider": true,
      "documentHighlightProvider": true, "hoverProvider": true,
      "renameProvider": ["prepareProvider": true],
    ])
}

@Test(arguments: [
  ("file:///a.ll", "plaintext", true), ("file:///a", "llvm", true), ("file:///a", "llvm-ir", true),
  ("file:///a.llvm-ir.observed", "", true), ("git:/a.ll?%7B%7D", "", true),
  ("file:///a.ll.txt", "", false), ("file:///a.raw-ir.expected", "hylo-ir", false),
]) func dialectIsRecognized(uri: String, language: String, isLLVM: Bool) throws {
  var s = try initializedServer()
  let d: [String: Any] = [
    "uri": uri, "languageId": language, "version": 1, "text": "define void @f(i1 %0) {\n}",
  ]
  _ = try send(["method": "textDocument/didOpen", "params": ["textDocument": d]], to: &s)
  let r = try send(["id": 1, "method": "textDocument/hover", "params": at(uri, 0, 18)], to: &s)
  #expect(r?["result"] is NSDictionary == isLLVM)
}

@Test func definitionIsFoundFromAUse() throws {
  let r = try answer("textDocument/definition", at(hylo, 3, 14))
  #expect(r == ["uri": hylo, "range": range(2, 2, 5)] as NSDictionary)
}

@Test func referencesIncludeTheDefinitionOnRequest() throws {
  // The columns follow a character outside the Basic Multilingual Plane.
  let use = ["uri": hylo, "range": range(2, 26, 29)] as [String: Any]
  let definition = ["uri": hylo, "range": range(0, 10, 13)] as [String: Any]
  for (included, expected) in [(false, [use]), (true, [definition, use])] {
    let p = at(hylo, 0, 11, ["context": ["includeDeclaration": included]])
    #expect(try answer("textDocument/references", p) == expected as NSArray)
  }
}

@Test func highlightsTellDefinitionsFromUses() throws {
  let r = try answer("textDocument/documentHighlight", at(hylo, 2, 3))
  #expect(
    r == [["range": range(2, 2, 5), "kind": 3], ["range": range(3, 12, 15), "kind": 2]] as NSArray)
}

@Test func hoverShowsTheDefinition() throws {
  let r = try #require(try answer("textDocument/hover", at(hylo, 3, 3)) as? NSDictionary)
  #expect(
    r["contents"] as? NSDictionary
      == ["kind": "markdown", "value": "```hylo-ir\n%r1 = end %r0\n```\n0 uses"])
}

@Test func renamingAnLLVMLabelOmitsItsSigil() throws {
  #expect(
    try answer("textDocument/prepareRename", at(llvm, 2, 0)) == range(2, 0, 1) as NSDictionary)
  let r = try answer("textDocument/rename", at(llvm, 2, 0, ["newName": "exit"]))
  let edits: [[String: Any]] = [
    ["range": range(1, 18, 20), "newText": "%exit"],
    ["range": range(1, 28, 30), "newText": "%exit"],
    ["range": range(2, 0, 1), "newText": "exit"],
  ]
  #expect(r == ["changes": [llvm: edits]] as NSDictionary)
}

@Test func renamingToAUsedNameIsAnError() throws {
  let e = try answer("textDocument/rename", at(hylo, 3, 3, ["newName": "r0"]), "error")
  #expect((e as? NSDictionary)?["code"] as? Int == -32602)
}

@Test func sliceIsAnswered() throws {
  let r = try #require(try answer("hylo/irSlice", at(hylo, 2, 3)) as? NSDictionary)
  #expect(
    (r["members"] as? [NSDictionary])?.map({ $0["name"] as? String }) == ["%r0", "%p0", "%r1"])
  #expect(r["laneCount"] as? Int == 2)
  let limited = try answer("hylo/irSlice", at(hylo, 2, 3, ["maxLanes": 1])) as? NSDictionary
  #expect(limited?["laneCount"] as? Int == 1)
}

@Test func nothingIsFoundBetweenNames() throws {
  for m in ["definition", "references", "documentHighlight", "hover", "prepareRename", "rename"] {
    let p = at(hylo, 3, 9, ["newName": "x", "context": ["includeDeclaration": true]])
    #expect(try answer("textDocument/\(m)", p) == NSNull(), "\(m)")
  }
}

@Test func errorsAreReported() throws {
  for (method, code) in [("nope", -32601), ("textDocument/hover", -32602)] {
    let p = at("file:///unopened", 0, 0)
    #expect((try answer(method, p, "error") as? NSDictionary)?["code"] as? Int == code)
  }
  var s = Server()
  let r = s.handle(Data("{".utf8))
  #expect(String(decoding: try #require(r), as: UTF8.self).contains("-32700"))
  let q = s.handle(Data("[]".utf8))
  #expect(String(decoding: try #require(q), as: UTF8.self).contains("-32600"))
}

@Test func requestsAreRefusedBeforeInitializationAndAfterShutdown() throws {
  let hover: [String: Any] = ["id": 1, "method": "textDocument/hover", "params": at(hylo, 0, 11)]
  var s = Server()
  #expect((try send(hover, to: &s)?["error"] as? NSDictionary)?["code"] as? Int == -32002)
  s = try serverWithDocuments()
  _ = try send(["id": 1, "method": "shutdown"], to: &s)
  #expect((try send(hover, to: &s)?["error"] as? NSDictionary)?["code"] as? Int == -32600)
}

@Test func aMalformedChangeForgetsTheTextUntilTheNextChange() throws {
  var s = try serverWithDocuments()
  let hover: [String: Any] = ["id": 1, "method": "textDocument/hover", "params": at(hylo, 0, 11)]
  func change(_ text: String) -> Data {
    let p =
      #"{"textDocument":{"uri":"\#(hylo)","version":2},"contentChanges":[{"text":"\#(text)"}]}"#
    return Data(#"{"jsonrpc":"2.0","method":"textDocument/didChange","params":\#(p)}"#.utf8)
  }
  // JSON may escape half of a surrogate pair, which Swift cannot represent.
  #expect(s.handle(change(#"\ud83d"#)) == nil)
  #expect(try send(hover, to: &s)?["error"] is NSDictionary)
  #expect(s.handle(change(#"fun f(let %p0: S) {\n}"#)) == nil)
  #expect(try send(hover, to: &s)?["result"] is NSDictionary)
}

@Test func changesAndClosingAreFollowed() throws {
  var s = try serverWithDocuments()
  let d: [String: Any] = ["uri": hylo, "version": 2]
  let hover: [String: Any] = ["id": 1, "method": "textDocument/hover", "params": at(hylo, 0, 7)]
  _ = try send(
    [
      "method": "textDocument/didChange",
      "params": ["textDocument": d, "contentChanges": [["text": "fun f(%q: T) {\n}"]]],
    ], to: &s)
  #expect(try send(hover, to: &s)?["result"] is NSDictionary)
  _ = try send(["method": "textDocument/didClose", "params": ["textDocument": d]], to: &s)
  #expect(try send(hover, to: &s)?["error"] is NSDictionary)
}

@Test func exitStatusTellsWhetherShutdownWasRequested() throws {
  var s = Server()
  _ = try send(["method": "exit"], to: &s)
  #expect(s.exitStatus == 1)
  s = try initializedServer()
  let r = try send(["id": "a", "method": "shutdown"], to: &s)
  #expect(r?["result"] is NSNull && r?["id"] as? String == "a")
  _ = try send(["method": "exit"], to: &s)
  #expect(s.exitStatus == 0)
}

@Test func messagesAreReadFromAnyChunks() throws {
  let messages = ["{}", "\"é\r\n\r\n\"", ""].map({ Data($0.utf8) })
  let stream = messages.reduce(Data(), { $0 + framed($1) })
  for size in 1 ... stream.count {
    var b = MessageBuffer()
    var received: [Data] = []
    for i in stride(from: 0, to: stream.count, by: size) {
      b.append(stream[i ..< min(i + size, stream.count)])
      while let m = try b.next() { received.append(m) }
    }
    #expect(received == messages)
  }
  var b = MessageBuffer()
  b.append(Data("Content-Type: x\r\n\r\n".utf8))
  #expect(throws: FramingError.self) { try b.next() }
}
