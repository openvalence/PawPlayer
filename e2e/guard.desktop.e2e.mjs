// The guard at work in the real window (npm run build:app first): the app under test is told to start its built-in device
// server, to connect to Intiface's default address and to another one. None of it happens, and each try is named.
// Something listens on both addresses and counts what arrives. The fake it was started with is reached.
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { start } from './shell.mjs';
import { expected } from './guard.mjs';
import { fakeIntiface } from './fakeintiface.mjs';

let calls = 0;
const listen = (port) => new Promise((ok) => { const s = createServer((c) => { calls++; c.destroy(); }); s.on('error', () => ok(null)); s.listen(port, '127.0.0.1', () => ok(s)); });
const own = await listen(12345), other = await listen(0), ifc = await fakeIntiface();
if (!own) console.log('NOT TESTED here: port 12345 is in use, so only another address was tried');
await assert.rejects(start([], undefined, undefined, { PAWPLAYER_DEVICE: 'ws://127.0.0.1:12345' }), /is not a fakeIntiface/);
const a = await start([], undefined, undefined, { PAWPLAYER_DEVICE: ifc.url });
try {
  const P = a.page, off = () => P.waitForFunction(() => document.querySelector('[data-testid=device-note]')?.textContent.trim() && !document.querySelector('[data-testid=device-connect]').disabled);
  await P.keyboard.press('d');
  await P.check('[data-testid=bridge-embedded]');
  await P.click('[data-testid=device-connect]');
  await off();
  assert.match(await P.textContent('[data-testid=device-note]'), /does not start in a test/);
  assert.deepEqual(expected(), ['the app: its built-in device server']);
  await P.check('[data-testid=bridge-intiface]');
  const urls = [...(own ? ['ws://127.0.0.1:12345'] : []), `ws://127.0.0.1:${other.address().port}`, 'ws://192.0.2.1:12345'];
  for (const u of urls) {
    await P.fill('[data-testid=device-url]', u);
    await P.click('[data-testid=device-connect]');
    await off();
    const l = expected();
    assert.ok(l.length >= 1 && l.every((x) => x.includes(u)), `${u}: ${l.join(' | ')}`);
  }
  assert.equal(calls, 0, 'nothing arrived at either');
  await P.fill('[data-testid=device-url]', ifc.url);
  await P.click('[data-testid=device-connect]');
  await P.waitForSelector('[data-testid=device-list]');
  assert.equal(ifc.got[0].type, 'RequestServerInfo', 'the fake is reached');
  assert.deepEqual(expected(), []);
  console.log(`guard desktop e2e ok: the built-in server, ${urls.join(', ')} refused`);
} finally {
  await a.stop();
  await ifc.close();
  for (const s of [own, other]) s?.close();
}
