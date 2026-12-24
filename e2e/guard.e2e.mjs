// The guard at work in a headless browser: the app itself, told to connect to Intiface's default address and to another
// one, reaches neither, and each try is named. Something listens on both and counts what arrives. A test that leaves such a
// try behind ends with exit code 1. Run: npm run build && node e2e/guard.e2e.mjs
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, expected } from './guard.mjs';
import { fakeIntiface } from './fakeintiface.mjs';

if (process.argv[2] === 'leave') { try { new WebSocket('ws://127.0.0.1:9'); } catch { /* and the test goes on as if nothing happened */ } }
else {
  let calls = 0;
  const listen = (port) => new Promise((ok) => { const s = createServer((c) => { calls++; c.destroy(); }); s.on('error', () => ok(null)); s.listen(port, '127.0.0.1', () => ok(s)); });
  const own = await listen(12345), other = await listen(0);
  // the port is taken: that can be the real Intiface Central, so not even a try that is known to be refused is made there
  if (!own) console.log('NOT TESTED here: port 12345 is in use, so only another address was tried');
  const urls = [...(own ? ['ws://127.0.0.1:12345'] : []), `ws://127.0.0.1:${other.address().port}`, 'ws://192.0.2.1:12345'];
  const ifc = await fakeIntiface(), server = await preview({ preview: { port: 4187, strictPort: true, host: '127.0.0.1' } }), browser = await launch();
  try {
    const p = await browser.newPage();
    await p.goto('http://127.0.0.1:4187/');
    await p.keyboard.press('d');
    for (const u of urls) {
      await p.fill('[data-testid=device-url]', u);
      await p.click('[data-testid=device-connect]');
      await p.waitForFunction(() => document.querySelector('[data-testid=device-note]')?.textContent.trim() && !document.querySelector('[data-testid=device-connect]').disabled);
      assert.deepEqual(expected(), [`a WebSocket to ${u}${u.endsWith('/') ? '' : '/'}, from a page`]);
    }
    if (own) await p.evaluate(() => fetch('http://127.0.0.1:12345/', { mode: 'no-cors' }).catch(() => {}));
    await p.evaluate(() => [navigator.bluetooth, navigator.serial, navigator.hid, navigator.usb]);
    assert.deepEqual(expected().map((x) => x.split(' ').at(-1)), [...(own ? ['http://127.0.0.1:12345/'] : []), 'navigator.bluetooth', 'navigator.serial', 'navigator.hid', 'navigator.usb']);
    assert.equal(calls, 0, 'nothing arrived at either');
    await p.fill('[data-testid=device-url]', ifc.url);
    await p.click('[data-testid=device-connect]');
    await p.waitForFunction(() => /Scanning|device/.test(document.querySelector('[data-testid=device-state]')?.textContent ?? ''));
    assert.equal(ifc.got[0].type, 'RequestServerInfo', 'the fake is reached');
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'leave'], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 1, 'a test that tried fails');
    assert.match(r.stderr, /tried to reach a device that is not a fake:\n  a WebSocket to ws:\/\/127\.0\.0\.1:9/);
    console.log(`guard e2e ok: ${urls.join(', ')} refused`);
  } finally {
    await browser.close();
    await ifc.close();
    for (const s of [own, other]) s?.close();
    await new Promise((ok) => server.httpServer.close(ok));
  }
}
