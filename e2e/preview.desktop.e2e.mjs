// A preview from Pawscript in the real window (npm run build:app first; e2e/shell.mjs has the hidden desktop):
//  - --preview --at=<ms> <video> <bean>, in any order: the player opens at that time on that bean alone, not on the
//    scripts beside the video; an unknown option is noted in the console and never named as a missing file
//  - the bean written again and launched again: only the script and the time change. The video element, its sound, the
//    side panel, playback and a (fake) device that runs all stay, and the device gets one move of 300 ms or more
//  - a bean that cannot be read leaves the last one playing
//  - nothing is kept: no Continue row, no pick, no position; the same video opened by itself is kept as ever
//  - --at without --preview, also on the file that is open already
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { start, launchAgain, DIR } from './shell.mjs';
import { buildFixture, DOC } from './fixture.mjs';
import { fakeIntiface, STROKER } from './fakeintiface.mjs';
import { writeBean, parse } from '../src/vendor/paw.js';
import { addFiles, emptySession, sourcesOf, evaluateSource } from '../src/lib/load.js';
import { positionAt } from '../src/lib/play.js';

const fx = buildFixture(), root = join(DIR, 'preview'), lib = join(root, 'library'), data = join(root, 'data');
rmSync(root, { recursive: true, force: true });
for (const d of [lib, data]) mkdirSync(d, { recursive: true });
const video = join(lib, 'scene.mp4'), bean = join(root, 'try.bean');
copyFileSync(fx.paths['clip.mp4'], video);
copyFileSync(fx.paths['clip.bean'], join(lib, 'scene.bean'));
writeFileSync(join(data, 'index.json'), JSON.stringify({ folders: [lib] }));
const script = (stroke) => writeBean({ fingerprint: { durationMs: 4004, fps: [30000, 1001], frames: 120 }, documents: [{ apply: 'replace', paw: parse(JSON.stringify({ format: 'paw', version: 1, durationMs: 4004, meta: DOC.meta, channels: { stroke } })) }] });
const up = script([[0, 0], [4000, 1000]]), down = script([[0, 1000], [4000, 0]]);
const want = async (text, ms) => positionAt(evaluateSource(sourcesOf(await addFiles(emptySession(), [{ name: 'x.bean', blob: new Blob([text]) }]))[0], [{}]).channels, 'stroke', ms);

const seen = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
let a, ifc;
try {
  writeFileSync(bean, up);
  ifc = await fakeIntiface();
  a = await start(['--at=2500', video, '--loud', '--preview', bean], undefined, data, { PAWPLAYER_DEVICE: ifc.url });
  const P = a.page, status = () => P.textContent('[data-testid=status]');
  const now = () => P.evaluate(() => document.querySelector('video').currentTime);
  const near = (s) => P.waitForFunction((x) => { const v = document.querySelector('video'); return v?.readyState >= 2 && !v.seeking && Math.abs(v.currentTime - x) < 0.02; }, s, { timeout: 20000 });
  const names = () => P.evaluate(() => [...document.querySelectorAll('[data-testid=scripts] [data-name]')].map((b) => b.dataset.name));
  const marker = async () => { await P.evaluate(seen); return Number(await P.getAttribute('[data-testid=marker]', 'data-pos')); };
  await near(2.5);
  assert.equal((await status()).trim(), 'Preview from Pawscript · scene.mp4', 'and no option is named as a missing file');
  assert.deepEqual(await names(), ['try.bean'], 'not the bean beside the video');
  assert.equal(await marker(), await want(up, 2500));
  assert.equal(await P.locator('[data-testid=edit-open]').count(), 0, 'a preview is not edited here');
  await P.keyboard.press('i');
  await P.screenshot({ path: join(DIR, 'preview.png') });

  // a fake device plays it
  ifc.reply.StartScanning = (b) => { setTimeout(() => ifc.send({ DeviceAdded: STROKER }), 50); return { Ok: { Id: b.Id } }; };
  await P.keyboard.press('d');
  await P.check('[data-testid=bridge-intiface]');
  await P.fill('[data-testid=device-url]', ifc.url);
  await P.press('[data-testid=device-url]', 'Enter');
  await P.waitForSelector('[data-testid=device-list] [aria-selected=true]');
  await P.check('[data-testid=device-on]');
  await P.evaluate(() => { const v = document.querySelector('video'); v.dataset.same = '1'; v.volume = 0.35; v.playbackRate = 0.25; v.currentTime = 2; return v.play(); });
  const moves = () => ifc.got.filter((m) => m.type === 'LinearCmd').map((m) => m.Vectors[0]);
  await P.waitForFunction(() => document.querySelector('video').currentTime > 2.4);
  const before = moves().length;
  assert.ok(before >= 1, "the device plays it"); // a straight line at 0.25x is one or two long moves

  // Pawscript writes the bean again and launches again
  const warned = [];
  P.on('console', (m) => m.type() === 'warning' && warned.push(m.text()));
  writeFileSync(bean, down);
  assert.equal(await launchAgain([bean, video, '--loud', '--at=1000', '--preview'], data), 0);
  await P.waitForFunction(() => { const s = document.querySelector('video').currentTime; return s >= 1 && s < 1.9; }, null, { timeout: 15000 });
  assert.deepEqual(await P.evaluate(() => { const v = document.querySelector('video'); return [v.dataset.same, v.volume, v.playbackRate, v.paused]; }), ['1', 0.35, 0.25, false], 'the same element, its sound, rate and playback');
  assert.ok(warned.some((w) => w.includes('--loud')), 'the unknown option is in the console');
  await P.waitForTimeout(800);
  assert.equal(await P.isChecked('[data-testid=device-on]'), true, 'the device stays on');
  assert.equal(await P.isVisible('aside'), true, 'the panel stays open');
  const all = moves(), step = all.map((m, i) => (i ? Math.abs(m.Position - all[i - 1].Position) : 0));
  assert.ok(all.length > before && all.slice(before).some((m) => m.Duration >= 300), 'the move to the new script');
  assert.ok(all.every((m, i) => i < before || step[i] <= 0.05 || m.Duration >= 300), `no jump: ${JSON.stringify(all.slice(before))}`);
  await P.evaluate(() => document.querySelector('video').pause());
  await P.evaluate(() => { document.querySelector('video').currentTime = 1; });
  await near(1);
  assert.equal(await marker(), await want(down, 1000), 'the new script');
  assert.deepEqual(await names(), ['try.bean']);

  // one that cannot be read: said, and the last one stays
  writeFileSync(bean, '{ half a be');
  assert.equal(await launchAgain(['--preview', video, bean], data), 0);
  await P.waitForFunction(() => /try\.bean: /.test(document.querySelector('[data-testid=status]').textContent), null, { timeout: 15000 });
  assert.equal(await marker(), await want(down, 1000));
  assert.ok(Math.abs(await now() - 1) < 0.02, 'without --at the playhead stays');

  // nothing was kept
  const kept = () => JSON.parse(readFileSync(join(data, 'index.json'), 'utf8')).state ?? {};
  const key = `video:scene.mp4:${fx.video.length}`;
  await P.keyboard.press('Escape');
  await P.waitForSelector(`[data-testid=grid] [data-key="${key}"]`);
  assert.equal(await P.locator('[data-testid=recent]').count(), 0);
  assert.equal(await P.locator('[data-testid=grid] [data-testid=card]').count(), 1);
  assert.deepEqual(kept(), {});

  // the same video by itself is an ordinary open; --at works there too, also with the file open already
  for (const ms of [1500, 3000]) {
    assert.equal(await launchAgain([`--at=${ms}`, video], data), 0);
    await P.waitForFunction((x) => { const v = document.querySelector('video'); return v?.readyState >= 2 && !v.seeking && v.currentTime > x - 0.02 && v.currentTime < x + 0.95; }, ms / 1000, { timeout: 20000, polling: 50 }); // it plays from there
  }
  assert.match(await status(), /^scene\.mp4 · playing scene\.bean/);
  assert.ok(kept()[key]?.played, 'and it is remembered');
  assert.deepEqual(a.errors, []);
  console.log('preview e2e ok');
} finally {
  await ifc?.close();
  await a?.stop();
}
