# IR language server

Def-use analysis of the IR that the Hylo compiler prints, both Hylo IR and LLVM IR: go to
definition, find references, highlight, hover, rename, and program slices with the lanes to draw
them.

| Path                                                     | Contents                                                                                                    |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `packages/ir-core`                                       | The core in TypeScript, for VS Code and the website, and the drawing of slices they share. No dependencies. |
| `Sources/IRCore`                                         | The same core in Swift, for native binaries.                                                                |
| `Sources/IRLanguageServer`, `Sources/ir-language-server` | The language server, over standard input and output.                                                        |
| `conformance`                                            | IR printed by the compiler, and results recorded for both cores to check.                                   |
| `equivalence`                                            | Comparison of the cores on random texts.                                                                    |

## Two cores

Both cores must compute the same. Each file of one names its counterpart in the other; change them
together, with a test in `packages/ir-core/test/model.test.ts`. Then:

```sh
npm ci
npm test                                     # The JavaScript core.
npm run bless                                # Record new results, if they are meant to change.
npm run fix                                  # Lint and format; `npm run check` only checks.
swift test                                   # The Swift core, against the recorded results.

swift build -c release --product ir-core-dump
node equivalence/run.ts --cases 100000       # Both cores, against each other.
node equivalence/mutations.ts                # Whether that notices deliberate mistakes.
node equivalence/recompile.ts                # Whether clang compiles renamed IR to the same code.
```

`run.ts` reduces an input on which the cores differ before printing it. It prints the seed of the
input too, which `--seed <seed> --cases 1` tries again.

When adding to a core, describe what it computes in both `equivalence/dump.ts` and
`Sources/IRCore/Description.swift`, and add a mistake to `equivalence/mutations.ts`.

## Language server

The dialect is LLVM IR if the client's language identifier starts with `llvm`, or if the file is
named `*.ll`, `*.llvm-ir.expected` or `*.llvm-ir.observed`; it is Hylo IR otherwise.

Besides the standard requests, `hylo/irSlice` takes a `textDocument`, a `position` and optionally
`maxLanes`, and returns what [SliceRequest.swift](Sources/IRLanguageServer/SliceRequest.swift)
describes. Slices follow def-use edges only, not memory.

## Renaming

A renaming is refused if it could change the meaning of the text. In LLVM IR, that concerns values
named like a type, blocks whose address is taken, the numbers of the parameters and of the entry
block of a function whose entry block has no label, and new names that are numbers.

Renaming an LLVM block makes a `.llvm-ir.expected` file fail: the compiler's tests ignore the names
of blocks only in labels that are numbers.

## Releasing

Set the version in `packages/ir-core/package.json` and `Sources/IRLanguageServer/Server.swift`, run
`npm install`, and push a tag of the same version, such as `v0.0.2`. The
release then holds the server for each platform and the package of the JavaScript core, which clients
can depend on by its address:

```sh
npm install https://github.com/hylo-lang/ir-language-server/releases/download/v0.0.2/hylo-lang-ir-core-0.0.2.tgz
```
