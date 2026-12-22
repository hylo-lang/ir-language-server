// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "ir-language-server",
  platforms: [.macOS(.v26)],
  products: [
    .library(name: "IRCore", targets: ["IRCore"]),
    .executable(name: "ir-language-server", targets: ["ir-language-server"]),
  ],
  dependencies: [
    // The versions that hylo-language-server uses; later ones of JSONRPC do not support Windows.
    .package(url: "https://github.com/ChimeHQ/JSONRPC.git", exact: "0.9.0"),
    .package(
      url: "https://github.com/ChimeHQ/LanguageServerProtocol",
      revision: "48ab36295c56c6cc5ba783a37a0c1324fef54ff6"),
  ],
  targets: [
    .target(name: "IRCore"),
    .target(
      name: "IRLanguageServer", dependencies: ["IRCore", "JSONRPC", "LanguageServerProtocol"]),
    .executableTarget(name: "ir-language-server", dependencies: ["IRLanguageServer"]),
    // Describes analyses for comparison with the JavaScript core; see `equivalence/`.
    .executableTarget(name: "ir-core-dump", dependencies: ["IRCore"]),
    .testTarget(name: "IRCoreTests", dependencies: ["IRCore"]),
    .testTarget(name: "IRLanguageServerTests", dependencies: ["IRLanguageServer"]),
  ]
)
