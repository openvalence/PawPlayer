// Device setup in a headless browser over a fake Intiface Central (no real device): one button to connect, a slow test,
// playback on, the limits, stop from the player, and what is kept for the next launch. Pictures: e2e/.out/device-*.png.
// Run: npm run build && node e2e/device.e2e.mjs
import { launch } from './guard.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixture.mjs';
import { still } from './fakestash.mjs';
import { fakeIntiface, STROKER } from './fakeintiface.mjs';

const out = (n) => fileURLToPath(new URL(`./.out/${n}`, import.meta.url));
mkdirSync(out(''), { recursive: true });
const fx = await buildFixture();
const ifc = await fakeIntiface();
ifc.reply.StartScanning = (b) => { setTimeout(() => ifc.send({ DeviceAdded: STROKER }), 50); return { Ok: { Id: b.Id } }; };
const moves = () => ifc.got.filter((m) => m.type === 'LinearCmd').map((m) => [m.Vectors[0].Position, m.Vectors[0].Duration]);
const server = await preview({ preview: { port: 4185, strictPort: true, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), errors = [];
  const open = async () => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto('http://127.0.0.1:4185/');
    return p;
  };
  const panel = (p, n) => p.locator('.device-pane').screenshot({ path: out(`device-${n}.png`) });
  const button = (p) => p.textContent('.head0 [data-testid=device-open]');
  let p = await open();
  await p.setInputFiles('[data-testid=file-input]', [fx.paths['clip.mp4'], fx.paths['clip.bean']]);
  await still(p);
  assert.equal(await button(p), 'Device');
  await p.keyboard.press('d');
  await p.fill('[data-testid=device-url]', ifc.url);
  await panel(p, 'off');
  await p.click('[data-testid=device-connect]'); // the address just typed, with no Enter
  await p.waitForSelector('[data-testid=device-list] [aria-selected=true]');
  assert.equal(await button(p), 'Fake stroker: off');
  await panel(p, 'ready');
  // connected and playing, playback off: nothing is sent
  await p.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 0; return v.play(); });
  await p.waitForTimeout(400);
  assert.deepEqual(moves(), []);
  await p.evaluate(() => document.querySelector('video').pause());
  // the test: three slow moves near the middle, then its button is back
  await p.click('[data-testid=device-test]');
  assert.equal(await button(p), 'Fake stroker: testing');
  await p.waitForFunction(() => !document.querySelector('[data-testid=device-test]').disabled, null, { timeout: 9000 });
  assert.deepEqual(moves(), [[0.4, 2500], [0.6, 1200], [0.4, 1200]]);
  // the range by its two lines on the scope, the speed limit by its bar, the rest under Settings
  const lo = p.locator('.range input').first(), box = await p.locator('.range').boundingBox();
  await p.mouse.move(box.x + 60, box.y + box.height - 8);
  await p.mouse.down();
  await p.mouse.move(box.x + 60, box.y + 8 + (box.height - 16) * 0.7, { steps: 4 });
  await p.mouse.up();
  assert.equal(await lo.inputValue(), '30');
  await p.locator('.range input').last().focus();
  for (let i = 0; i < 10; i++) await p.keyboard.press('ArrowDown');
  assert.equal(await p.textContent('[data-testid=device-range]'), '30 to 90%');
  // = and - take each end 5% out or in
  await p.locator('.range input').last().blur();
  await p.keyboard.press('=');
  assert.equal(await p.textContent('[data-testid=device-range]'), '25 to 95%');
  assert.equal(await p.textContent('[data-testid=said]'), 'Stroke 25 to 95%');
  await p.keyboard.press('-');
  assert.equal(await p.textContent('[data-testid=device-range]'), '30 to 90%');
  await p.locator('[aria-label="Speed limit"]').fill('150');
  assert.equal(await p.textContent('[data-testid=device-speed]'), '150% of the stroke/s');
  await p.click('.device-pane summary');
  assert.ok(await p.evaluate(() => { const d = document.querySelector('.device-pane'); return d.scrollWidth <= d.clientWidth; }), 'nothing runs off the panel sideways');
  await p.check('[data-testid=device-blurPause]');
  await p.check('[data-testid=device-auto]');
  await p.check('[data-testid=device-on]');
  await p.waitForTimeout(300);
  await panel(p, 'on');
  // it plays inside the range, starting slowly, and the player says so with its panel closed
  const n = moves().length;
  await p.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 0; return v.play(); });
  await p.waitForFunction(() => document.querySelector('video').currentTime > 2);
  const m = moves().slice(n);
  assert.ok(m.length > 5 && m[0][1] >= 1000 && m.every(([x]) => x >= 0.299 && x <= 0.901), JSON.stringify(m));
  await p.keyboard.press('d');
  assert.equal(await button(p), 'Fake stroker: on');
  await p.mouse.move(600, 300);
  await p.waitForTimeout(200);
  await p.screenshot({ path: out('device-player.png') });
  // another window: the video pauses, playback stays on; Stop in the player ends both
  await p.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await p.evaluate(() => document.querySelector('video').paused), true);
  assert.equal(await button(p), 'Fake stroker: on');
  await p.evaluate(() => document.querySelector('video').play());
  await p.click('.head0 [data-testid=stop]');
  assert.equal(await p.evaluate(() => document.querySelector('video').paused), true);
  assert.equal(await button(p), 'Fake stroker: off');
  assert.equal(ifc.got.at(-1).type, 'StopAllDevices');
  await p.close();
  // the next launch connects by itself, finds the device with its settings, and sends nothing
  await new Promise((ok) => setTimeout(ok, 300));
  const before = moves().length;
  p = await open();
  await p.waitForFunction(() => [...document.querySelectorAll('[data-testid=device-open]')].some((b) => b.textContent === 'Fake stroker: off'));
  await p.keyboard.press('d');
  assert.equal(await p.textContent('[data-testid=device-range]'), '30 to 90%');
  assert.equal(await p.isChecked('[data-testid=device-on]'), false);
  assert.equal(moves().length, before);
  assert.deepEqual(errors, []);
  console.log('device e2e ok');
} finally {
  await browser.close();
  await ifc.close();
  await new Promise((ok) => server.httpServer.close(ok));
}
