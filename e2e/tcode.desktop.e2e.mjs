// A TCode device over UDP in the real window (npm run build:app first): src-tauri/src/tcode.rs carries the lines, a test
// sees no serial port and reaches no address but its fake's, and closing the window stops the device.
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { buildFixture } from './fixture.mjs';
import { start } from './shell.mjs';
import { expected } from './guard.mjs';
import { fakeTcode, placesOf } from './faketcode.mjs';

const fx = await buildFixture(), dev = await fakeTcode(true), other = createSocket('udp4');
let calls = 0;
other.on('message', () => calls++);
await new Promise((ok) => other.bind(0, '127.0.0.1', ok));
await assert.rejects(start([], undefined, undefined, { PAWPLAYER_TCODE: 'tcode.local:8000' }), /is not a fakeTcode/);
const a = await start([fx.paths['clip.paw']], undefined, undefined, { PAWPLAYER_TCODE: dev.host });
try {
  const P = a.page;
  await P.waitForFunction(() => document.querySelector('video.film')?.readyState >= 2);
  await P.evaluate(() => document.querySelector('video.film').pause());
  await P.keyboard.press('d');
  await P.check('[data-testid=bridge-tcode]');
  await P.waitForFunction(() => document.querySelector('#via').value === 'udp');   // the choice made when there is no port
  assert.deepEqual(await P.$$eval('#via option', (o) => o.map((x) => x.value)), ['udp', 'ws'], 'no serial port is listed');
  const wrong = `127.0.0.1:${other.address().port}`;
  await P.fill('[data-testid=device-url]', wrong);
  await P.click('[data-testid=device-connect]');
  await P.waitForFunction(() => /no real device/.test(document.querySelector('[data-testid=device-note]')?.textContent));
  assert.deepEqual(expected(), [`the app: a TCode device on udp ${wrong}`]);
  await P.fill('[data-testid=device-url]', dev.host);
  await P.click('[data-testid=device-connect]');
  await P.click('[data-testid=device-all]');
  await P.click('[data-testid=tab-axes]');
  await P.waitForSelector('[data-testid=axis-roll]');
  await P.check('[data-testid=device-on]');
  await P.evaluate(() => { const v = document.querySelector('video.film'); v.currentTime = 0; return v.play(); });
  await P.waitForFunction(() => document.querySelector('video.film').currentTime > 2);
  assert.ok(placesOf(dev.got, 'L0').length > 10 && placesOf(dev.got, 'R1').length > 5, 'the stroke and the roll move');
  assert.notEqual(await a.close(), null, 'the app ended');
  await new Promise((ok) => setTimeout(ok, 100));
  assert.ok(dev.got.slice(-2).some((l) => /DSTOP/.test(l)), `closing the window stops it: ${dev.got.slice(-3)}`);
  assert.equal(calls, 0, 'nothing arrived at the other address');
  assert.deepEqual(a.errors, []);
  assert.deepEqual(expected(), []);
  console.log('tcode desktop e2e ok');
} finally {
  await a.stop();
  await dev.close();
  other.close();
}
