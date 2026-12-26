// Every way to a device goes through the guard (e2e/guard.mjs): one file here opens a WebSocket, no file uses the browser's
// device APIs, no test starts a browser or the app on its own, and Node's own WebSocket refuses what is not a fake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { readdirSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expected } from '../e2e/guard.mjs';
import { intifaceBridge } from '../src/lib/intiface.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = (d) => readdirSync(join(root, d), { withFileTypes: true, recursive: true }).filter((f) => f.isFile() && /\.(m?js|svelte)$/.test(f.name) && !/[\\/]\.out([\\/]|$)/.test(f.parentPath)).map((f) => join(f.parentPath, f.name));
const having = (re, dirs, not = []) => dirs.flatMap(files).filter((f) => !not.includes(basename(f)) && re.test(readFileSync(f, 'utf8'))).map((f) => basename(f));
const me = 'guard.test.mjs';

test('the code has one way to a device server and none to the browser\'s device APIs', () => {
  const opens = /(new\s+|globalThis\.|window\.|self\.|=\s*)WebSocket\b/; // the word alone is in tooltips and comments
  assert.deepEqual(having(opens, ['src']).sort(), ['intiface.js', 'tcode.js']);
  assert.deepEqual(having(opens, ['packages/device']), []);
  assert.deepEqual(having(/navigator\s*[.?[]+\s*['"]?(bluetooth|serial|hid|usb)\b/, ['src', 'packages/device']), []);
});
test('tests get a browser and the app only through the guard', () => {
  assert.deepEqual(having(/\bchromium\b|from 'playwright/, ['e2e', 'dev', 'test'], ['guard.mjs', 'shell.mjs', me]), []);
  assert.deepEqual(having(/pawplayer(\.exe)?['"`]/, ['e2e', 'dev', 'test'], ['shell.mjs', me]).filter((f) => !['rig.mjs', 'rig.test.mjs', 'make-notices.mjs'].includes(f)), [], 'the exe is started by shell.mjs alone');
  const s = readFileSync(join(root, 'e2e/shell.mjs'), 'utf8');
  assert.equal(s.match(/PAWTEST_CMD:/g).length, s.match(/\.\.\.sealed\(/g).length, 'each start of the exe carries the switch');
});
test("a test's own WebSocket reaches a fake and nothing else", async () => {
  let calls = 0;
  const s = createServer((c) => { calls++; c.destroy(); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const url = `ws://127.0.0.1:${s.address().port}`;
  await assert.rejects(intifaceBridge({ url }).start());
  assert.equal(calls, 0, 'nothing arrived');
  assert.deepEqual(expected(), [`a WebSocket to ${url}, from the test itself`]);
  await new Promise((ok) => s.close(ok));
});
