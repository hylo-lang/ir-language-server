// Checks that a build of the language server answers over standard input and output.
//
// Usage: node Tests/smoke-test.mjs <path of the server>

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const uri = 'file:///a.raw-ir.expected';
const text = 'fun f(let %p0: S) {\n%b0:\n  %r0 = property "é𝄞" of %p0 as T\n}\n';
const position = { textDocument: { uri }, position: { line: 2, character: 27 } };
const requests = [
  { id: 1, method: 'initialize', params: { processId: null, rootUri: null, capabilities: {} } },
  { method: 'initialized', params: {} },
  {
    method: 'textDocument/didOpen',
    params: { textDocument: { uri, languageId: 'hylo-ir', version: 1, text } }
  },
  { id: 2, method: 'textDocument/definition', params: position },
  { id: 3, method: 'shutdown' },
  { method: 'exit' }
];

const server = spawn(resolve(process.argv[2]), { stdio: ['pipe', 'pipe', 'inherit'] });
const chunks = [];
server.stdout.on('data', (c) => chunks.push(c));
for (const r of requests) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...r }));
  server.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
  server.stdin.write(body);
}
const timeout = setTimeout(() => server.kill(), 30_000);
const status = await new Promise((done, fail) => server.on('close', done).on('error', fail));
clearTimeout(timeout);
assert.equal(status, 0);

let output = Buffer.concat(chunks);
const answers = new Map();
while (output.length > 0) {
  // Windows would add carriage returns to a stream in text mode.
  const [header, length] = /^Content-Length: (\d+)\r\n\r\n/.exec(output.toString('latin1'));
  const end = header.length + Number(length);
  const answer = JSON.parse(output.subarray(header.length, end).toString());
  answers.set(answer.id, answer.result);
  output = output.subarray(end);
}
assert.ok(answers.get(1).capabilities.renameProvider);
assert.deepEqual(answers.get(2).range.start, { line: 0, character: 10 });
assert.equal(answers.get(3), null);
console.log('The server answers.');
