// One headless Playwright pass over the built app: opens the synthetic pack, checks the marker follows the video, the
// controls re-evaluate, the strip seeks and the metadata shows. Headless only, muted: it makes no sound.
// Run: npm run build && node e2e/e2e.mjs
import { launch } from './guard.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync } from 'node:fs';
import { buildFixture } from './fixture.mjs';
import { still } from './fakestash.mjs';
import { addFiles, emptySession, sourcesOf, evaluateSource } from '../src/lib/load.js';
import { positionAt } from '../src/lib/play.js';

const fx = buildFixture();
const server = await preview({ preview: { port: 4179, strictPort: true, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && errors.push(m.text()));

const at = async (sec) => {
  await page.evaluate((s) => new Promise((ok) => { const v = document.querySelector('video'); v.onseeked = ok; v.currentTime = s; }), sec);
  await page.waitForTimeout(150);
  return Number(await page.getAttribute('[data-testid=marker]', 'data-pos'));
};
const url = 'http://127.0.0.1:4179/';
// the script list in the side panel: the one playing, and a click on one
const playing = () => page.evaluate(() => document.querySelector('[data-testid=scripts] [aria-pressed=true]')?.dataset.name);
const pick = (name) => page.click(`[data-testid=scripts] [data-name="${name}"]`);
try {
  // the pack
  await page.goto(url);
  await page.setInputFiles('[data-testid=file-input]', fx.paths['clip.paw']);
  await still(page);
  assert.match(await page.textContent('[data-testid=status]'), /clip\.paw/);
  await page.click('[data-testid=panel]'); // the player opens with the side panel closed

  // what the library says the position is, for the preset the pack starts with
  const s = await addFiles(emptySession(), [{ name: 'clip.paw', blob: new Blob([fx.pack]) }]);
  const src = sourcesOf(s)[0];
  const want = (ms, o = [{}]) => positionAt(evaluateSource(src, o).channels, 'stroke', ms);
  const a = await at(0.25), b = await at(1.5);
  assert.notEqual(a, b, 'the marker moves when the video seeks');
  assert.equal(a, want(250));
  assert.equal(b, want(1500));

  // it moves while the video plays, too
  await at(0);
  const p0 = Number(await page.getAttribute('[data-testid=marker]', 'data-pos'));
  await page.evaluate(() => document.querySelector('video').play());
  await page.waitForTimeout(600);
  const p1 = Number(await page.getAttribute('[data-testid=marker]', 'data-pos'));
  await page.evaluate(() => document.querySelector('video').pause());
  assert.notEqual(p0, p1, 'the marker moves during playback');

  // a preset re-evaluates at once
  await at(1.25);
  await page.selectOption('#preset0', 'wild');
  await page.waitForTimeout(200);
  const wild = Number(await page.getAttribute('[data-testid=marker]', 'data-pos'));
  assert.equal(wild, want(1250, [{ preset: 'wild' }]));
  assert.notEqual(wild, want(1250, [{ preset: 'gentle' }]));

  // the channel picker is there, the strip seeks
  await page.selectOption('#chan', 'roll');
  const roll = positionAt(evaluateSource(src, [{ preset: 'wild' }]).channels, 'roll', 1250);
  assert.notEqual(roll, wild, 'the two channels differ here');
  await page.waitForFunction((r) => Number(document.querySelector('[data-testid=marker]')?.dataset.pos) === r, roll);
  const box = await page.locator('[data-testid=strip]').boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + 8);
  await page.waitForTimeout(300);
  const t = await page.evaluate(() => document.querySelector('video').currentTime);
  assert.ok(Math.abs(t - 2) < 0.1, `strip click seeks to the middle, got ${t}`);

  // the metadata
  const meta = await page.textContent('aside');
  assert.match(meta, /Passed the check: paw 2\.1/);
  assert.match(meta, /exact, confidence 1/);
  assert.match(meta, /fixture cut/);
  assert.match(meta, /Skipped layer spurt \(kind orgasm@1\)/);
  assert.match(meta, /offset x1/);
  assert.match(meta, /climax/);
  assert.equal(await page.locator('[data-testid=scripts] button').count(), 3, 'two beans, and the funscript with its roll');
  mkdirSync(new URL('../docs/', import.meta.url), { recursive: true });
  await page.mouse.move(0, 0);
  await at(1.25);
  await page.screenshot({ path: new URL('./.out/pawplayer.png', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), fullPage: true });
  copyFileSync(new URL('./.out/pawplayer.png', import.meta.url), new URL('../docs/screenshot.png', import.meta.url));

  // adding a script to the open video keeps the element, the playhead and the pause, and plays the new script
  await page.evaluate(() => { document.querySelector('video').dataset.same = 'yes'; });
  await page.setInputFiles('[data-testid=file-input]', fx.paths['clip.wrong.bean']);
  await page.waitForFunction(() => document.querySelector('[data-testid=scripts] [aria-pressed=true]')?.dataset.name === 'clip.wrong.bean');
  const kept = await page.evaluate(() => { const v = document.querySelector('video'); return { same: v.dataset.same, t: v.currentTime, paused: v.paused }; });
  assert.deepEqual(kept, { same: 'yes', t: kept.t, paused: true }, 'the video element is kept');
  assert.ok(Math.abs(kept.t - 1.25) < 0.1, `the playhead stays at 1.25 s, got ${kept.t}`);
  assert.equal(await page.locator('[data-testid=scripts] button').count(), 4);

  // a bean for another video, then the video: said plainly
  await page.goto(url);
  await page.setInputFiles('[data-testid=file-input]', [fx.paths['clip.wrong.bean'], fx.paths['clip.mp4']]);
  await page.click('[data-testid=panel]');
  await page.waitForSelector('[data-testid=match]');
  assert.match(await page.textContent('[data-testid=match]'), /does not match this bean: the bean is 25 fps and the video is 29\.97 fps/);
  await page.setInputFiles('[data-testid=file-input]', fx.paths['clip.nohash.bean']);
  await pick('clip.nohash.bean');
  assert.equal(await playing(), 'clip.nohash.bean');
  await page.waitForFunction(() => /matches by length and frame rate/.test(document.querySelector('[data-testid=match]')?.textContent || ''));

  assert.deepEqual(errors, [], 'no console errors');
  console.log('e2e ok: marker', a, '->', b, '; playback', p0, '->', p1, '; screenshot e2e/.out/pawplayer.png');
} finally {
  await browser.close();
  await new Promise((ok) => server.httpServer.close(ok));
}
