// A device with every axis in a headless browser, over a fake TCode device on a WebSocket (faketcode.mjs): two funscripts
// beside each other play as one script, an axis with no script follows the stroke, the interpolation changes what is sent,
// the stroke parks after a pause, and quiet parts are skipped. Pictures: e2e/.out/axes-*.png.
// Run: npm run build && node e2e/axes.e2e.mjs
import { launch } from './guard.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakeTcode, placesOf } from './faketcode.mjs';

const out = (n) => fileURLToPath(new URL(`./.out/${n}`, import.meta.url));
mkdirSync(out(''), { recursive: true });
const film = out('axes.webm');
if (!existsSync(film)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=60', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-g', '24', film], { windowsHide: true });
// strokes from 20 s to 30 s and from 50 s to 58 s; the twist runs beside them
const run = (a, b, lo, hi) => { const l = []; for (let t = a, up = false; t <= b; t += 500, up = !up) l.push({ at: t, pos: up ? hi : lo }); return l; };
const script = (lo, hi) => JSON.stringify({ actions: [...run(20000, 30000, lo, hi), ...run(50000, 58000, lo, hi)] });
const files = [film, out('axes.funscript'), out('axes.twist.funscript')];
writeFileSync(files[1], script(5, 95)); writeFileSync(files[2], script(80, 20));

const dev = await fakeTcode();
const server = await preview({ preview: { port: 0, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } }), errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const at = () => p.evaluate(() => document.querySelector('video.film').currentTime);
  const to = (s, play) => p.evaluate(([x, go]) => new Promise((ok) => { const v = document.querySelector('video.film'); v.pause(); v.onseeked = () => { v.onseeked = null; if (go) v.play(); ok(); }; v.currentTime = x; }), [s, play]);
  await p.goto(server.resolvedUrls.local[0]);
  await p.setInputFiles('[data-testid=file-input]', files);
  await p.waitForFunction(() => document.querySelector('video.film')?.currentTime > 0);
  assert.equal(await p.locator('[data-testid=script]').count(), 0, 'the two files are one script');

  // quiet parts: a button to 2 s before the next move, gone where the script moves
  await to(1);
  await p.waitForSelector('[data-testid=skip]');
  assert.equal(await p.textContent('[data-testid=skip]'), 'Skip to 0:18');
  await p.waitForTimeout(150);
  await p.screenshot({ path: out('axes-skip.png') });
  await p.click('[data-testid=skip]');
  await p.waitForFunction(() => Math.abs(document.querySelector('video.film').currentTime - 18) < 0.1);
  await p.waitForSelector('[data-testid=skip]', { state: 'detached' });
  await to(33); await p.waitForSelector('[data-testid=skip]'); await p.keyboard.press('k');
  await p.waitForFunction(() => Math.abs(document.querySelector('video.film').currentTime - 48) < 0.1);

  // connect: the device's name and its axes
  await p.keyboard.press('d');
  await p.check('[data-testid=bridge-tcode]');
  assert.deepEqual(await p.$$eval('#via option', (o) => o.map((x) => x.value)), ['ws'], 'a page alone has no serial port and no UDP');
  await p.fill('[data-testid=device-url]', dev.host);
  await p.locator('.device-pane').screenshot({ path: out('axes-off.png') });
  await p.click('[data-testid=device-connect]');
  await p.click('[data-testid=preset]:text-is("As scripted")');
  await p.click('[data-testid=device-all]');
  await p.click('[data-testid=tab-axes]');
  await p.waitForSelector('[data-testid=axis-twist]');
  assert.match(await p.textContent('.head0 [data-testid=device-open]'), /Fake SR6/);
  assert.equal(await p.locator('[data-testid^=axis-]').count(), 6);
  assert.match(await p.textContent('[data-testid=axis-twist]'), /Script/);
  await p.selectOption('[data-testid=axis-roll] select', 'follow');
  await p.locator('[data-testid=axis-roll] input[type=range]').fill('40');
  await p.selectOption('[data-testid=axis-pitch] select', 'wander');
  assert.deepEqual(dev.got, [], 'nothing moves before playback is on');

  // it plays: the scripted axes, the one that follows inside its 40%, the one that drifts, and no other
  await to(20.5, false);
  await p.check('[data-testid=device-on]');
  await p.evaluate(() => document.querySelector('video.film').play());
  await p.waitForFunction(() => document.querySelector('video.film').currentTime > 24);
  await p.screenshot({ path: out('axes-on.png') });
  const fills = await p.evaluate(() => ['twist', 'surge'].map((a) => { const s = getComputedStyle(document.querySelector(`[data-testid=axis-${a}] .meter`), '::before'); return [s.backgroundColor !== 'rgba(0, 0, 0, 0)', Number(s.getPropertyValue('--u'))]; }));
  assert.ok(fills[0][0] && fills[0][1] > 0.1 && fills[1][1] === 0, `the name of an axis fills as far as it is: ${JSON.stringify(fills)}`);
  await p.setViewportSize({ width: 1440, height: 1330 }); await p.waitForTimeout(200);
  await p.locator('.device-pane').screenshot({ path: out('axes-panel.png') });
  await p.setViewportSize({ width: 1440, height: 1000 });
  for (const id of ['L0', 'R0', 'R1', 'R2']) assert.ok(placesOf(dev.got, id).length > 20, `${id} moves`);
  for (const id of ['L1', 'L2', 'V0']) assert.equal(placesOf(dev.got, id).length, 0, `${id} stays still`);
  const roll = placesOf(dev.got, 'R1');
  assert.ok(Math.min(...roll) >= 0.299 && Math.max(...roll) <= 0.701, 'the roll keeps to its amount');
  assert.ok(dev.got.some((l) => /L0\d+I\d+ .*R0\d+I\d+/.test(l)), 'the axes of one moment go in one line');
  // linear: one move a stroke instead of many
  const rateOf = async () => { const n = placesOf(dev.got, 'L0').length; await p.waitForTimeout(1500); return placesOf(dev.got, 'L0').length - n; };
  const curved = await rateOf();
  await p.click('[data-testid=motion-open]');
  await p.click('[data-testid=interp-linear]');
  await p.click('[data-testid=motion-open]');
  await p.waitForTimeout(600);
  const straight = await rateOf();
  assert.ok(straight <= 5 && curved > 2 * straight, `${curved} moves in 1.5 s with PCHIP, ${straight} with linear`);
  // stop: what moves is held, then DSTOP
  await p.click('[data-testid=device-stop]');
  await p.waitForTimeout(100);
  assert.equal(dev.got.at(-1), 'DSTOP\n');
  // after a pause the stroke goes to the bottom
  await p.click('[data-testid=tab-setup]');
  await p.selectOption('[data-testid=device-park]', 'bottom');
  await to(21, false);
  await p.check('[data-testid=device-on]');
  await p.evaluate(() => document.querySelector('video.film').play());
  await p.waitForTimeout(1500);
  await p.evaluate(() => document.querySelector('video.film').pause());
  await p.waitForTimeout(500);
  const n = dev.got.length;
  await p.waitForTimeout(3500);
  assert.equal(dev.got.length, n + 1, 'one move');
  assert.match(dev.got.at(-1), /^L00000I\d{4}\n$/);
  assert.ok(await p.evaluate(() => { const d = document.querySelector('.device-pane'); return d.scrollWidth <= d.clientWidth; }), 'nothing runs off the panel sideways');

  // skipping by itself, chosen in Settings: only where playback runs into a quiet part, never after a seek into one
  await p.click('[data-testid=device-stop]');
  await p.keyboard.press('d');
  await p.keyboard.press('Control+,'); await p.check('[data-testid=set-skip]'); await p.click('[data-testid=settings-close]');
  await to(35, true); await p.waitForTimeout(700);
  assert.ok((await at()) < 37, 'a seek into it stays');
  await to(29.4, true);
  await p.waitForFunction(() => document.querySelector('video.film').currentTime >= 48, null, { timeout: 5000 });
  assert.deepEqual(errors, []);
  console.log('axes e2e ok');
} finally {
  await browser.close();
  await dev.close();
  await new Promise((ok) => server.httpServer.close(ok));
}
