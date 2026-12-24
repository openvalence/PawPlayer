// The desktop app in a real WebView2 window: the release exe (npm run build:app first), started on a hidden Win32 desktop
// (e2e/hidden-desktop.cs) so it never shows on screen or takes focus, and driven over CDP. Each start has its own WebView2
// profile and debugging port, so nothing mixes with an installed PawPlayer. Muted: it makes no sound.
//  - a pack named on the command line opens, plays and seeks; one past the 4 GiB mark too
//  - the theatre layout and the side panel on I; the strip's playhead reads the frame on screen; the keys; B steps the
//    script list and the pick is kept
//  - a bean named on the command line brings its video from its folder and matches it; a missing file is said
//  - files dropped on the window open (CDP's drag events, with real file paths)
//  - Open from Stash against the fake Stash goes through Rust: no CORS preflight reaches Stash
//  - the library opens first: a folder of fixtures lists its cards with frame, strip, length and axes, search narrows
//    them, a card plays, Esc goes back, and the recent row has it with its position; nothing is written in the folder
//  - device playback: D opens the panel; through a fake Intiface Central the playing video sends LinearCmd, Shift+Esc
//    stops all from a field and so does Pause; the window closes while connected, without hanging
// Run: npm run build:app && node e2e/desktop.e2e.mjs
import { request } from 'node:http';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { start, launchAgain, DIR } from './shell.mjs';
import { buildFixture, buildBigPack } from './fixture.mjs';
import { startFakeStash, fakeLibrary, stashPanel, still } from './fakestash.mjs';
import { fakeIntiface, STROKER } from './fakeintiface.mjs';
import { addFiles, emptySession, sourcesOf, evaluateSource } from '../src/lib/load.js';
import { positionAt } from '../src/lib/play.js';
import { frameStep } from '../src/lib/clock.js';

const fx = buildFixture(), big = buildBigPack(fx);
const s0 = await addFiles(emptySession(), [{ name: 'clip.paw', blob: new Blob([fx.pack]) }]);
const want = (ms) => positionAt(evaluateSource(sourcesOf(s0)[0], [{}]).channels, 'stroke', ms);
const marker = (page) => page.getAttribute('[data-testid=marker]', 'data-pos').then(Number);
const at = async (page, sec) => {
  // seeked, then two frames: the playhead follows the video on animation frames
  await page.evaluate((s) => new Promise((ok) => { const v = document.querySelector('video'); v.onseeked = () => requestAnimationFrame(() => requestAnimationFrame(ok)); v.currentTime = s; }), sec);
  return marker(page);
};
const ready = still;
const shot = (page, name) => page.screenshot({ path: join(DIR, name) });
const vget = (page, f) => page.evaluate(`(${f})(document.querySelector('video'))`);
const playingScript = (page) => page.evaluate(() => document.querySelector('[data-testid=scripts] [aria-pressed=true]')?.dataset.name);
// a key, then the seek it started and two animation frames, so the playhead has read the clock
const key = async (page, k) => {
  await page.keyboard.press(k);
  await page.waitForFunction(() => !document.querySelector('video').seeking);
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
};
const app = [];
let offMax;

try {
  // a pack named on the command line ("Open with", a double-click)
  let a = await start([fx.paths['clip.paw']]);
  app.push(a);
  await ready(a.page);
  assert.match(await a.page.textContent('[data-testid=status]'), /clip\.paw · clip\.mp4 · playing clip\.bean/);
  assert.equal(await a.page.title(), 'clip.mp4 – PawPlayer', 'a pack with no title is named by its video (spec/paw.md)');
  // theatre: the video at the screen's full width, the side panel closed until I opens it
  assert.equal(await a.page.isVisible('aside'), false);
  const full = async () => (await a.page.locator('video').boundingBox()).width / (await a.page.locator('main').boundingBox()).width;
  assert.ok(await full() > 0.95, 'the video spans the screen');
  await a.page.keyboard.press('i');
  assert.equal(await a.page.isVisible('aside'), true);
  assert.ok(await full() < 0.8, 'the panel takes a column beside the video');
  assert.equal(await playingScript(a.page), 'clip.bean');
  await a.page.keyboard.press('i');
  assert.equal(await a.page.isVisible('aside'), false);
  // the one clock: while the video plays the strip's playhead never goes back, across 1x, 2x and 0.5x, and stays
  // within about a frame of the frame on screen (read in the animation frame after requestVideoFrameCallback reported it)
  const run = await a.page.evaluate(() => new Promise((ok) => {
    const v = document.querySelector('video'), head = document.querySelector('[data-testid=head]'), ts = [], off = [];
    const done = () => { v.pause(); v.playbackRate = 1; ok({ ts, off }); };
    const on = (_, m) => requestAnimationFrame(() => {
      const t = Number(head.dataset.t);
      ts.push(t); off.push(t - m.mediaTime * 1000);
      if (ts.length === 20) v.playbackRate = 2;
      if (ts.length === 40) v.playbackRate = 0.5;
      if (ts.length < 60) v.requestVideoFrameCallback(on); else done();
    });
    setTimeout(done, 8000);
    v.currentTime = 0;
    v.play().then(() => v.requestVideoFrameCallback(on));
  }));
  assert.ok(run.ts.length >= 50, `requestVideoFrameCallback reported ${run.ts.length} frames`);
  const back = run.ts.findIndex((t, i) => i && t < run.ts[i - 1]);
  assert.equal(back, -1, `the playhead went back at frame ${back}: ${run.ts.join(', ')}`);
  assert.ok(run.ts.at(-1) - run.ts[0] > 1000, 'and it moved');
  offMax = Math.max(...run.off.map(Math.abs));
  // in film time: at 2x a screen refresh that comes one late is 33 ms of film
  const worst = (i, j) => Math.max(...run.off.slice(i, j).map(Math.abs)).toFixed(1);
  console.log(`playhead off the frame on screen, ms of film: 1x ${worst(1, 20)}, 2x ${worst(21, 40)}, 0.5x ${worst(41)}, the change of speed ${worst(20, 21)} and ${worst(40, 41)}`);
  // two refreshes of a 60 Hz screen, in film time: 34 ms at 1x and below, 67 ms at 2x (samples 20 to 40)
  assert.ok(run.off.every((d, i) => Math.abs(d) <= (i >= 20 && i <= 40 ? 67 : 34)), `the playhead is off the frame on screen by ${run.off.map(Math.round).join(', ')} ms`);
  assert.equal(await at(a.page, 0.25), want(250));
  assert.equal(await at(a.page, 1.5), want(1500));
  // the strip: a press seeks, a drag keeps seeking
  const box = await a.page.locator('[data-testid=strip]').boundingBox(), vt = () => a.page.evaluate(() => document.querySelector('video').currentTime);
  await a.page.mouse.move(box.x + box.width * 0.2, box.y + 5);
  await a.page.mouse.down();
  await a.page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 0.8008) < 0.05);
  await a.page.mouse.move(box.x + box.width * 0.5, box.y + 40, { steps: 5 });
  await a.page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 2.002) < 0.05);
  await a.page.mouse.up();
  // keys: Space plays and pauses, also right after a click on a header button; Left and Right seek 5 s
  await stashPanel(a.page);
  await stashPanel(a.page);
  await a.page.keyboard.press(' ');
  await a.page.waitForTimeout(500);
  assert.ok(await vt() > 2.2, 'Space plays');
  assert.equal(await a.page.isVisible('[data-testid=stash]'), false, 'Space did not press the button clicked last');
  await a.page.keyboard.press(' ');
  assert.ok(await a.page.evaluate(() => document.querySelector('video').paused), 'Space pauses');
  await a.page.keyboard.press('ArrowLeft');
  await a.page.waitForFunction(() => document.querySelector('video').currentTime === 0);
  await a.page.keyboard.press('ArrowRight');
  await a.page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 4.004) < 0.05);
  // Shift+Left and Right seek 1 s; , and . step one frame while paused
  await at(a.page, 1.5);
  await key(a.page, 'Shift+ArrowLeft');
  assert.equal(await vget(a.page, (v) => v.currentTime), 0.5);
  await key(a.page, 'Shift+ArrowRight');
  await key(a.page, 'Shift+ArrowRight');
  assert.equal(await vget(a.page, (v) => v.currentTime), 2.5);
  const ntsc = [30000, 1001];
  let ms = 2500;
  for (const [k, dir] of [['.', 1], ['.', 1], [',', -1]]) {
    await key(a.page, k);
    ms = Math.round(frameStep(ms, ntsc, dir));
    assert.equal(await vget(a.page, (v) => v.currentTime), ms / 1000, `frame step ${k}`);
  }
  assert.equal(Number(await a.page.getAttribute('[data-testid=head]', 'data-t')), ms);
  // B steps the script list and the item keeps the pick
  await a.page.keyboard.press('b');
  assert.equal(await playingScript(a.page), 'clip.nohash.bean');
  assert.match(await a.page.textContent('[data-testid=status]'), /playing clip\.nohash\.bean/);
  // F fills the screen with the player, Esc leaves
  await a.page.keyboard.press('f');
  await a.page.waitForFunction(() => document.fullscreenElement?.matches('.app'));
  await a.page.keyboard.press('Escape');
  await a.page.waitForFunction(() => !document.fullscreenElement);
  // / opens the Stash list over the player, full screen as it is
  await a.page.keyboard.press('f');
  await a.page.waitForFunction(() => document.fullscreenElement?.matches('.app'));
  await a.page.keyboard.press('/');
  assert.equal(await a.page.isVisible('[data-testid=stash]'), true);
  await a.page.waitForFunction(() => document.activeElement?.dataset.testid === 'stash-q');
  await stashPanel(a.page);
  await a.page.evaluate(() => document.activeElement.blur());
  await a.page.keyboard.press('Escape');
  await a.page.waitForFunction(() => !document.fullscreenElement);
  // a click on the script that plays keeps its controls
  await a.page.keyboard.press('i');
  await a.page.selectOption('#preset0', 'wild');
  await a.page.click('[data-testid=scripts] [aria-pressed=true]');
  assert.equal(await a.page.inputValue('#preset0'), 'wild');
  await a.page.evaluate(() => document.activeElement.blur());
  await a.page.keyboard.press('i');
  // the sound as it was last set: muted the first time, then what the controls left it at
  assert.equal(await a.page.evaluate(() => document.querySelector('video').muted), true);
  await a.page.evaluate(() => { const v = document.querySelector('video'); v.muted = false; v.volume = 0.4; });
  await a.page.waitForFunction(() => JSON.parse(localStorage.getItem('pawplayer.audio'))?.volume === 0.4); // volumechange is queued
  await a.page.reload();
  await ready(a.page);
  assert.deepEqual(await a.page.evaluate(() => { const v = document.querySelector('video'); return [v.muted, v.volume]; }), [false, 0.4]);
  assert.equal(await playingScript(a.page), 'clip.nohash.bean', 'the pack opens on the script picked last');
  // Up and Down set the volume in steps of 0.05, M mutes
  await a.page.keyboard.press('ArrowUp');
  await a.page.keyboard.press('ArrowDown');
  await a.page.keyboard.press('ArrowDown');
  await a.page.keyboard.press('m');
  assert.deepEqual(await vget(a.page, (v) => [v.muted, v.volume]), [true, 0.35]);
  // no key fires while typing in a text field: real key presses into one (put on the page for the test, since the only
  // text fields are the Stash list's, where every key is off anyway)
  const state = () => a.page.evaluate(() => {
    const v = document.querySelector('video');
    return { script: document.querySelector('[data-testid=scripts] [aria-pressed=true]')?.dataset.name, panel: getComputedStyle(document.querySelector('aside')).display !== 'none',
      muted: v.muted, volume: v.volume, paused: v.paused, time: v.currentTime, full: !!document.fullscreenElement, stash: !!document.querySelector('[data-testid=stash]')?.checkVisibility() };
  });
  const before = await state();
  await a.page.evaluate(() => { const i = document.createElement('input'); i.id = 'typing'; document.body.append(i); i.focus(); });
  await a.page.keyboard.type('bimf ,./');
  for (const k of ['Space', 'ArrowLeft', 'Shift+ArrowRight', 'ArrowUp']) await a.page.keyboard.press(k);
  assert.equal(await a.page.inputValue('#typing'), 'bimf ,./ ');
  assert.deepEqual(await state(), before, 'no key acted while typing');
  // a list keeps its letters: r picks roll in the Channel list, b, i, m and f do nothing else
  await a.page.evaluate(() => document.querySelector('#typing').remove());
  await a.page.keyboard.press('i');
  await a.page.focus('#chan');
  await a.page.keyboard.press('r');
  assert.equal(await a.page.inputValue('#chan'), 'roll');
  for (const k of ['b', 'i', 'm', 'f']) await a.page.keyboard.press(k);
  assert.deepEqual(await state(), { ...before, panel: true }, 'no key acted on the list');
  await a.page.evaluate(() => document.activeElement.blur());
  await a.page.keyboard.press('i');
  await a.page.mouse.move(0, 0);
  await shot(a.page, 'pack.png');
  assert.deepEqual(a.errors, []);
  await a.stop();

  // a pack past the 4 GiB mark: read by slices, its video plays and seeks from the end of the file
  a = await start([big]);
  app.push(a);
  await ready(a.page);
  assert.match(await a.page.textContent('[data-testid=status]'), /big\.paw · clip\.mp4 · playing clip\.bean/);
  assert.equal(await at(a.page, 3.5), want(3500));
  assert.match(await a.page.textContent('aside'), /filler\.bin/);
  assert.deepEqual(a.errors, []);
  await a.stop();

  // a bean named on the command line brings its video (clip.mp4 beside it); a file that is not there is said
  a = await start([fx.paths['clip.bean'], join(DIR, 'gone.bean')]);
  app.push(a);
  await ready(a.page);
  assert.match(await a.page.textContent('[data-testid=status]'), /clip\.mp4 · playing clip\.bean/);
  assert.match(await a.page.textContent('[data-testid=status]'), /gone\.bean: there is no such file\./);
  assert.match(await a.page.textContent('[data-testid=match]'), /the SHA-256 is the same/);
  assert.equal(await a.page.title(), 'clip.mp4 – PawPlayer');
  // the video comes from the app's own server, which answers only the page's token, its own Host and the app's Origin
  {
    const src = await a.page.evaluate(() => document.querySelector('video').currentSrc);
    assert.match(src, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/\d+\/0-\d+\?type=video\/mp4$/, 'no path in the address');
    const u = new URL(src);
    const ask = (path, headers = {}, method = 'GET') => new Promise((ok, no) => {
      const q = request({ host: '127.0.0.1', port: u.port, path, method, headers: { Range: 'bytes=0-9', ...headers } }, (r) => { const b = []; r.on('data', (d) => b.push(d)).on('end', () => ok([r.statusCode, Buffer.concat(b)])); });
      q.on('error', no).end();
    });
    const path = u.pathname + u.search, status = async (...x) => (await ask(...x))[0];
    assert.deepEqual(await ask(path), [206, readFileSync(fx.paths['clip.mp4']).subarray(0, 10)]);
    assert.equal(await status(path.replace(/[0-9a-f]{32}/, '0'.repeat(32))), 404, 'another token');
    assert.equal(await status(path.replace(/\/\d+\/0-/, '/999/0-')), 404, 'an id never handed over');
    assert.equal(await status(path, { Host: 'evil.example' }), 403, 'a rebound name');
    assert.equal(await status(path, { Origin: 'https://evil.example' }), 403, 'another page');
    assert.equal(await status(path, {}, 'POST'), 405);
    assert.equal(await status('/'), 404);
  }
  assert.deepEqual(a.errors, []);
  await a.stop();

  // the library opens first, with its folders: a pack, a video with a bean and a funscript, a funscript alone, and a
  // video with no script, which is not listed
  const lib = join(DIR, 'library'), data = join(DIR, 'library-data');
  for (const d of [lib, data]) rmSync(d, { recursive: true, force: true });
  mkdirSync(join(lib, 'sub'), { recursive: true });
  mkdirSync(data);
  for (const [from, to] of [['clip.paw', 'clip.paw'], ['clip.mp4', 'scene.mp4'], ['clip.bean', 'scene.bean'], ['clip.funscript', 'scene.roll.funscript'], ['clip.funscript', 'sub/alone.funscript'], ['clip.mp4', 'novideo.mp4']]) copyFileSync(fx.paths[from], join(lib, to));
  writeFileSync(join(data, 'index.json'), JSON.stringify({ folders: [lib] }));
  const listing = (d) => readdirSync(d, { recursive: true }).sort().map((n) => { const st = statSync(join(d, n)); return st.isFile() ? `${n} ${st.size} ${st.mtimeMs}` : n; });
  const untouched = listing(lib);
  a = await start([], undefined, data);
  app.push(a);
  const card = (key) => `[data-testid=grid] [data-key="${key}"]`;
  const pack = card('paw:clip.paw:2026-12-14T12:00:00.000Z'), scene = card(`video:scene.mp4:${fx.video.length}`), alone = card('script:alone.funscript');
  assert.equal((await a.page.textContent('[data-testid=status]')).trim(), 'Library');
  await a.page.waitForSelector(pack);
  assert.equal(await a.page.locator('[data-testid=grid] [data-testid=card]').count(), 3, 'three items; a video with no script is not listed');
  // the frames are taken by the page's own video element, one at a time, and kept in the index's thumbs folder
  await a.page.waitForFunction((sels) => sels.every((s) => document.querySelector(`${s} img`)?.naturalWidth === 640), [pack, scene], { timeout: 30000 });
  assert.equal(readdirSync(join(data, 'thumbs')).length, 2);
  assert.equal(await a.page.isVisible(`${alone} img`), false, 'a funscript alone has no frame');
  for (const c of [pack, scene, alone]) assert.ok(await a.page.isVisible(`${c} [data-testid=card-strip]`), `${c} has its strip`);
  assert.equal(await a.page.textContent(`${pack} [data-testid=card-facts]`), '2 beans, 2 funscripts · stroke, roll');
  assert.equal(await a.page.textContent(`${pack} .len`), '0:04');
  assert.equal(await a.page.getAttribute(pack, 'data-match'), 'exact');
  // the loose video's length and frame rate come with its frame, so its bean is then matched
  await a.page.waitForFunction((s) => document.querySelector(s)?.dataset.match === 'coarse', scene, { timeout: 10000 });
  assert.equal(await a.page.textContent(`${scene} [data-testid=card-facts]`), '1 bean, 1 funscript · stroke, roll');
  assert.equal(await a.page.textContent(`${alone} [data-testid=card-facts]`), '1 funscript · stroke');
  await shot(a.page, 'library.png');
  // / searches the library; search narrows the cards
  await a.page.keyboard.press('/');
  assert.equal(await a.page.evaluate(() => document.activeElement?.dataset.testid), 'lib-q');
  await a.page.keyboard.type('alone');
  await a.page.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 1);
  assert.ok(await a.page.isVisible(alone));
  await a.page.fill('[data-testid=lib-q]', 'no hash'); // the label of the pack's second bean
  await a.page.waitForFunction((s) => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 1 && document.querySelector(s), pack);
  await a.page.fill('[data-testid=lib-q]', '');
  await a.page.evaluate(() => document.activeElement.blur());
  // a card plays its item; Esc goes back to the library, which has it in the recent row with how far it got
  await a.page.click(pack);
  await ready(a.page);
  assert.match(await a.page.textContent('[data-testid=status]'), /clip\.paw · clip\.mp4 · playing clip\.bean/);
  assert.equal(await a.page.isVisible('[data-testid=library]'), false);
  await at(a.page, 2.5);
  await a.page.keyboard.press('Escape');
  await a.page.waitForSelector('[data-testid=library]');
  const recentPack = '[data-testid=recent] [data-testid=card]';
  await a.page.waitForSelector(`${recentPack} [data-testid=progress]`);
  assert.equal(await a.page.locator(recentPack).count(), 1);
  assert.equal(await a.page.getAttribute(recentPack, 'data-key'), 'paw:clip.paw:2026-12-14T12:00:00.000Z');
  assert.ok(Math.abs(Number(await a.page.getAttribute(`${recentPack} [data-testid=progress]`, 'data-p')) - 2500 / 4004) < 0.01);
  // the recent card resumes where it stopped, on the script picked last
  await a.page.click(recentPack);
  await ready(a.page);
  const back2 = await vget(a.page, (v) => v.currentTime); // it played on for the moment before the pause
  assert.ok(back2 > 2.45 && back2 < 3.9, `resumed at ${back2}`);
  await at(a.page, 2.5);
  await a.page.keyboard.press('b');
  assert.equal(await playingScript(a.page), 'clip.nohash.bean');
  await a.page.click('[data-testid=to-library]');
  await a.page.waitForSelector('[data-testid=library]');
  // the index keeps the position and the pick; the folder is as it was, nothing written in it
  await a.page.waitForTimeout(500); // the library button saves the state at once, over IPC
  const index = JSON.parse(readFileSync(join(data, 'index.json'), 'utf8'));
  const kept = index.state['paw:clip.paw:2026-12-14T12:00:00.000Z'];
  assert.ok(Math.abs(kept.pos - 2500) < 500, `kept ${kept.pos}`); // a move of less than half a second is not saved again
  assert.equal(kept.pick, 'clip.nohash.bean');
  assert.deepEqual(listing(lib), untouched, 'nothing was written in the library folder');
  await shot(a.page, 'library-recent.png');
  // one PawPlayer per index: a second launch hands its file to this window and ends
  assert.equal(await launchAgain([fx.paths['clip.bean']], data), 0, 'the second launch ends');
  await ready(a.page);
  assert.match(await a.page.textContent('[data-testid=status]'), /clip\.mp4 · playing clip\.bean/);
  // a card whose open is cut short by Esc does not play behind the library
  await a.page.keyboard.press('Escape');
  await a.page.waitForSelector('[data-testid=library]');
  await a.page.click(scene);
  await a.page.keyboard.press('Escape');
  await a.page.waitForTimeout(1500);
  assert.equal(await a.page.isVisible('[data-testid=library]'), true);
  assert.equal(await a.page.evaluate(() => document.querySelector('video')?.src ?? ''), '', 'nothing loads behind the library');
  assert.ok(!JSON.parse(readFileSync(join(data, 'index.json'), 'utf8')).state[`video:scene.mp4:${fx.video.length}`]?.played, 'and it is not marked played');
  assert.deepEqual(a.errors, []);
  await a.stop();

  // nothing named and no folder: the library says what to do; dropped files open, here a bean for another video
  a = await start();
  app.push(a);
  assert.equal((await a.page.textContent('[data-testid=status]')).trim(), 'Library');
  assert.match(await a.page.textContent('[data-testid=lib-empty]'), /^Add a folder/);
  await shot(a.page, 'empty.png');
  const cdp = await a.page.context().newCDPSession(a.page);
  const drag = { items: [], files: [fx.paths['clip.wrong.bean'], fx.paths['clip.mp4']], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 400, y: 300, data: drag });
  await ready(a.page);
  assert.match(await a.page.textContent('[data-testid=match]'), /does not match this bean/);
  assert.match(await a.page.textContent('[data-testid=status]'), /playing clip\.wrong\.bean\s+The video does not match this bean\./);
  await shot(a.page, 'wrong-bean.png');

  // Open from Stash, through the http plugin: Stash sees the GraphQL posts and never a CORS preflight
  const fake = await startFakeStash(fakeLibrary(fx));
  try {
    await stashPanel(a.page);
    await a.page.fill('#stash-url', fake.url);
    await a.page.fill('#stash-key', 'test-key');
    await a.page.click('text=Test');
    await a.page.waitForFunction(() => /Connected to Stash/.test(document.querySelector('[data-testid=stash-test]')?.textContent));
    await a.page.waitForFunction(() => document.querySelector('[data-testid=stash-scenes] .b')?.textContent === '2 beans');
    await shot(a.page, 'stash-list.png');
    await a.page.click('[data-testid=stash-scenes] button >> text=Fixture clip');
    await a.page.waitForFunction((u) => document.querySelector('video')?.src.startsWith(u), fake.url);
    await ready(a.page);
    assert.equal(await a.page.getAttribute('video', 'src'), `${fake.url}/scene/1/stream?apikey=test-key`);
    assert.match(await a.page.textContent('[data-testid=match]'), /matches by length and frame rate/);
    assert.equal(await at(a.page, 1.5), want(1500));
    assert.ok(fake.requests.some((r) => r.method === 'POST' && r.path === '/graphql'));
    assert.deepEqual(fake.requests.filter((r) => r.method === 'OPTIONS'), [], 'no CORS preflight: the requests came from Rust');
    await a.page.mouse.move(0, 0);
    await shot(a.page, 'stash.png');
    // the library lists the scenes tagged Paw with Stash's screenshot and the plugin's bean count, and Stash's tags and
    // performers are searched; a Stash card plays its scene
    await a.page.click('[data-testid=to-library]');
    const stashCard = `[data-testid=grid] [data-key="stash:${fake.url}/1"]`;
    await a.page.waitForFunction((s) => /2 beans, 1 funscript/.test(document.querySelector(s)?.textContent), stashCard);
    // its scripts are read from the plugin for the card: the strip, the axes and a coarse match (Stash keeps no SHA-256)
    await a.page.waitForSelector(`${stashCard} [data-testid=card-strip]`);
    assert.equal(await a.page.textContent(`${stashCard} [data-testid=card-facts]`), 'Fixture Studio · 2 beans, 1 funscript · stroke, roll', 'the studio as the artist');
    assert.equal(await a.page.getAttribute(stashCard, 'data-match'), 'coarse');
    assert.equal(await a.page.locator('[data-testid=grid] [data-testid=card]').count(), 3);
    assert.equal(await a.page.getAttribute(`${stashCard} img`, 'src'), `${fake.url}/scene/1/screenshot?apikey=test-key`);
    await a.page.fill('[data-testid=lib-q]', 'fox');
    await a.page.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 1);
    await a.page.click(stashCard);
    await ready(a.page);
    assert.equal(await a.page.getAttribute('video', 'src'), `${fake.url}/scene/1/stream?apikey=test-key`);
  } finally { await fake.close(); }
  assert.deepEqual(a.errors, []);
  await a.stop();
  // device playback, on a fake Intiface Central: the built-in server would look for real devices, so no test starts it
  // (guard.mjs) and its hook that stops every device as the window closes is not tested here
  const ifc = await fakeIntiface();
  try {
    ifc.reply.StartScanning = (b) => { setTimeout(() => ifc.send({ DeviceAdded: STROKER }), 50); return { Ok: { Id: b.Id } }; };
    a = await start([fx.paths['clip.paw']], undefined, undefined, { PAWPLAYER_DEVICE: ifc.url });
    app.push(a);
    await ready(a.page);
    const P = a.page, connected = () => P.waitForSelector('[data-testid=device-list] [aria-selected=true]');
    await P.keyboard.press('d');
    await P.waitForSelector('[data-testid=device-panel]');
    assert.deepEqual(await P.$$eval('#bridge option', (o) => o.map((x) => x.value)), ['embedded', 'intiface', 'tcode', 'valence']);
    assert.equal(await P.locator('[data-testid=device-on]').count(), 0, 'nothing to turn on before a connect');
    await P.selectOption('#bridge', 'intiface');
    await P.fill('[data-testid=device-url]', ifc.url);
    await P.press('[data-testid=device-url]', 'Enter');
    await connected();
    assert.equal(await P.isChecked('[data-testid=device-on]'), false, 'playback stays off');
    // [ and ] step the offset 10 ms; Shift+Esc from a field pauses the video and stops every device
    await P.click('.device-pane summary');
    await P.click('[data-testid=device-state]');
    await P.keyboard.press(']'); await P.keyboard.press(']'); await P.keyboard.press('[');
    assert.equal(await P.inputValue('[data-testid=device-offset]'), '10');
    assert.match(await P.textContent('[data-testid=device-lead]'), /less the \+10 ms offset\./);
    await P.fill('[data-testid=device-offset]', '');   // an empty field is refused and shows the offset in use again
    await P.press('[data-testid=device-offset]', 'Enter');
    await P.click('[data-testid=device-state]');
    assert.equal(await P.inputValue('[data-testid=device-offset]'), '10');
    await P.keyboard.press('[');
    await P.evaluate(() => document.querySelector('video').play());
    await P.focus('[data-testid=device-offset]');
    await P.keyboard.press('Shift+Escape');
    assert.equal(await vget(P, (v) => v.paused), true, 'Shift+Esc pauses');
    assert.equal(await P.textContent('[data-testid=device-note]'), 'Stopped. Device playback is off.');
    // the video drives the stroker; Pause stops all
    await P.check('[data-testid=device-on]');
    await P.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 0; return v.play(); });
    await P.waitForFunction(() => document.querySelector('video').currentTime > 2);
    const moves = ifc.got.filter((m) => m.type === 'LinearCmd');
    assert.ok(moves.length >= 10 && moves.length <= 40, `${moves.length} moves in 2 s of video (85 ms sub-steps)`);
    assert.ok(moves.every((m) => m.DeviceIndex === 3 && m.Vectors[0].Position >= 0 && m.Vectors[0].Position <= 1));
    assert.ok(moves[0].Vectors[0].Duration >= 1000, 'the first move, from an unknown position, takes 1 s or more');
    await shot(P, 'device-intiface.png');
    await P.keyboard.press('Pause');
    await P.waitForFunction(() => !document.querySelector('[data-testid=device-on]').checked);
    assert.equal(await vget(P, (v) => v.paused), true);
    await new Promise((ok) => setTimeout(ok, 300));
    assert.equal(ifc.got.at(-1).type, 'StopAllDevices');
    const after = ifc.got.length;
    await new Promise((ok) => setTimeout(ok, 500));
    assert.equal(ifc.got.length, after, 'nothing after stop all');
    // the window closes while it is connected
    assert.deepEqual(a.errors, []);
    const closedIn = await a.close();
    assert.ok(closedIn !== null, 'the app ended within 10 s of WM_CLOSE');
    console.log(`device: ${moves.length} moves through the fake Intiface; closed in ${closedIn} ms`);
  } finally { await ifc.close(); }

  console.log(`desktop e2e ok; the playhead never went back and was within ${offMax.toFixed(1)} ms of the frame on screen; screenshots in ${DIR}`);
} finally {
  for (const x of app) await x.stop();
}
