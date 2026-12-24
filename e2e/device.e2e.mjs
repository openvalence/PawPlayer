// Device setup in a headless browser over a fake Intiface Central (no real device): one button to connect, a slow test,
// playback on, the limits, the intensity, the soft start, the beat, stop from the player, a connection that is lost and found
// again, a range for one video, and what is kept for the next launch. Pictures: e2e/.out/device-*.png.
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
const server = await preview({ preview: { port: 0, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), errors = [];
  const open = async () => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(server.resolvedUrls.local[0]);
    return p;
  };
  const panel = (p, n) => p.locator('.device-pane').screenshot({ path: out(`device-${n}.png`) });
  const button = (p) => p.textContent('.head0 [data-testid=device-open]');
  let p = await open();
  await p.setInputFiles('[data-testid=file-input]', [fx.paths['clip.mp4'], fx.paths['clip.bean']]);
  await still(p);
  assert.equal(await button(p), 'Device');
  await p.keyboard.press('d');
  // nothing there: what is wrong is said beside the button, and it does not try again by itself unless that is chosen
  const dead = await fakeIntiface();
  await dead.close();
  await p.fill('[data-testid=device-url]', dead.url);
  await p.click('[data-testid=device-connect]');
  await p.waitForSelector('[data-testid=device-note].warn');
  assert.match(await p.textContent('[data-testid=device-note]'), /^Nothing answered at ws.*Start the server in Intiface Central/);
  assert.equal(await p.locator('[data-testid=device-calm]').count(), 0);
  await panel(p, 'failed');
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
  // the first time with a device: its steps, and the instrument over them. Everything in sight fits
  assert.equal(await p.locator('[data-testid=device-first] li').count(), 3);
  assert.equal(await p.textContent('[data-testid=device-range]'), '25 to 75%', 'a new device starts gently');
  assert.equal(await p.getAttribute('[data-testid=preset]:text-is("Gentle")', 'aria-pressed'), 'true');
  await p.click('[data-testid=preset]:text-is("As scripted")');
  for (const id of ['device-on', 'device-stop', 'intensity', 'device-test']) assert.ok(await p.evaluate((t) => { const r = document.querySelector(`[data-testid=${t}]`).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, id), `${id} is in sight`);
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
  await p.locator('.range input[aria-label$=top]').focus();
  for (let i = 0; i < 10; i++) await p.keyboard.press('ArrowDown');
  assert.equal(await p.textContent('[data-testid=device-range]'), '30 to 90%');
  // = and - take each end 5% out or in
  await p.locator('.range input[aria-label$=top]').blur();
  await p.keyboard.press('=');
  assert.equal(await p.textContent('[data-testid=device-range]'), '25 to 95%');
  assert.equal(await p.textContent('[data-testid=said]'), 'Stroke 25 to 95%');
  await p.keyboard.press('-');
  assert.equal(await p.textContent('[data-testid=device-range]'), '30 to 90%');
  // small to begin with, in one press; then all of the settings, in tabs the arrows go through
  await p.click('[data-testid=preset]:text-is("Gentle")');
  assert.equal(await p.textContent('[data-testid=device-range]'), '25 to 75%');
  assert.equal(await p.locator('[data-testid=device-first] li.done').count(), 2);
  await p.click('[data-testid=device-all]');
  assert.equal(await p.inputValue('[data-testid=device-soft]'), '4');
  await p.locator('[data-testid=device-soft]').fill('0');
  await p.locator('.range input[aria-label$=top]').fill('90'); await p.locator('.range input[aria-label$=bottom]').fill('30');
  await p.locator('[aria-label="Speed limit"]').fill('150');
  assert.equal(await p.textContent('[data-testid=device-speed]'), '150% of the stroke/s');
  await p.focus('[data-testid=tab-feel]');
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.testid), 'tab-timing');
  // the beat: a tap a second, and the flash with it; another tab ends it
  const b0 = moves().length;
  await p.click('[data-testid=device-beat]');
  await p.waitForFunction(() => document.querySelector('.beat.lit'), null, { polling: 'raf', timeout: 5000 }); // it is lit 0.1 s of every 1 s: a selector's wait looks every 0.5 s and can miss them all
  await panel(p, 'beat');
  await p.waitForTimeout(2500);
  assert.ok(moves().length - b0 >= 8 && moves().slice(b0).every(([x]) => x >= 0.53 && x <= 0.67), `small, in the range: ${JSON.stringify(moves().slice(b0))}`);
  await p.click('[data-testid=tab-setup]');
  await p.waitForTimeout(100);
  const b1 = moves().length;
  await p.waitForTimeout(1200);
  assert.equal(moves().length, b1, 'and nothing after it');
  await p.click('[data-testid=home-middle]');
  await p.waitForFunction(() => !document.querySelector('[data-testid=device-test]').disabled, null, { timeout: 9000 });
  assert.deepEqual(moves().slice(b1), [[0.6, 4500]], 'to the middle, once');
  assert.ok(await p.evaluate(() => { const d = document.querySelector('.device-pane'); return d.scrollWidth <= d.clientWidth; }), 'nothing runs off the panel sideways');
  await p.check('[data-testid=device-blurPause]');
  await p.check('[data-testid=device-auto]');
  assert.match(await p.textContent('[data-testid=device-log]'), /Found Fake stroker\..*Connected through Intiface Central\..*Nothing answered/);
  await p.check('[data-testid=device-on]');
  await p.waitForTimeout(300);
  await panel(p, 'on');
  // it plays inside the range, starting slowly, and the player says so with its panel closed
  const n = moves().length;
  await p.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 0; return v.play(); });
  await p.waitForFunction(() => document.querySelector('video').currentTime > 2);
  const m = moves().slice(n);
  assert.ok(m.length > 5 && m[0][1] >= 1000 && m.every(([x]) => x >= 0.299 && x <= 0.901), JSON.stringify(m));
  // the intensity, by its key: said, drawn and sent, without a cut
  for (let i = 0; i < 12; i++) await p.keyboard.press('Shift+ArrowDown');
  assert.equal(await p.textContent('[data-testid=said]'), 'Intensity 40%');
  assert.equal(await p.textContent('[data-testid=device-intensity]'), '40%');
  await p.waitForTimeout(700);
  const n1 = moves().length;
  await p.evaluate(() => { document.querySelector('video').currentTime = 0.5; });
  await p.waitForTimeout(1700);
  const small = moves().slice(n1).map(([x]) => x);
  assert.ok(small.length > 5 && small.every((x) => x >= 0.47 && x <= 0.73), `40% around 60: ${small}`);
  await p.locator('[data-testid=intensity]').click({ button: 'right', position: { x: 40, y: 10 } });
  assert.equal(await p.textContent('[data-testid=device-intensity]'), '100%', 'a right-click puts it back');
  // this video alone
  await p.click('[data-testid=device-own]');
  await p.locator('[data-testid=intensity]').fill('70');
  await p.click('[data-testid=device-shared]');
  assert.equal(await p.textContent('[data-testid=device-intensity]'), '100%');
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
  // the page hangs while it plays: the device is stopped as it comes back, rests, and goes on with a slow move
  await p.keyboard.press('d');
  await p.check('[data-testid=device-on]');
  await p.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 0; return v.play(); });
  await p.waitForFunction(() => document.querySelector('video').currentTime > 0.6);
  const h = ifc.got.length;
  await p.evaluate(() => { for (const end = performance.now() + 1500; performance.now() < end;); });
  await p.waitForTimeout(500);
  assert.deepEqual(ifc.got.slice(h).map((m) => m.type).filter((k) => k !== 'Ping').slice(-1), ['StopAllDevices'], 'stopped, and nothing since');
  assert.equal(await p.isChecked('[data-testid=device-on]'), true);
  await p.evaluate(() => { document.querySelector('video').currentTime = 0; });
  await p.waitForTimeout(900);
  const back = ifc.got.slice(h).filter((m) => m.type === 'LinearCmd').at(-1);
  assert.ok(back.Vectors[0].Duration >= 1000, `slowly: ${back.Vectors[0].Duration} ms`);
  await p.click('[data-testid=tab-setup]');
  assert.match(await p.textContent('[data-testid=device-log]'), /The page stood still for 1\.\d s, so the device was stopped\./);
  await p.click('[data-testid=device-stop]');
  await p.keyboard.press('d');
  // the server goes away while it plays: playback is off and said; the connection comes back by itself, playback does not
  await p.keyboard.press('d');
  await p.check('[data-testid=device-on]');
  await p.evaluate(() => document.querySelector('video').play());
  await p.waitForTimeout(400);
  ifc.drop();
  await p.waitForSelector('[data-testid=device-calm]');
  assert.match(await p.textContent('[data-testid=device-note]'), /closed the connection/);
  await p.waitForSelector('[data-testid=device-on]', { state: 'attached', timeout: 9000 });
  assert.equal(await p.isChecked('[data-testid=device-on]'), false);
  // low and narrow: the intensity, playback and stop stay in sight while the rest scrolls
  await p.setViewportSize({ width: 480, height: 800 });
  for (const y of [0, 9999]) {
    await p.evaluate((to) => document.querySelector('.device-pane').scrollTo(0, to), y);
    await p.waitForTimeout(100);
    for (const id of ['device-on', 'device-stop', 'intensity']) assert.ok(await p.evaluate((t) => { const r = document.querySelector(`[data-testid=${t}]`).getBoundingClientRect(), d = document.querySelector('.device-pane').getBoundingClientRect(); return r.top >= d.top - 1 && r.bottom <= d.bottom + 1; }, id), `${id} is in sight at ${y}`);
  }
  await p.setViewportSize({ width: 1280, height: 800 });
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
