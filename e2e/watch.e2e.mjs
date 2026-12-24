// From a card to the player and back, over the fake Stash's scenes and a fake Intiface Central (no real device): the card's
// picture stays until the video has its own, the video plays on small in a corner over the library and the device with it, Esc
// stops the device whatever it closes, and the subtitles stored in an MP4 show. Pictures: e2e/.out/watch-*.png. Muted.
// Run: npm run build && node e2e/watch.e2e.mjs
import { launch } from './guard.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixture.mjs';
import { startFakeStash, fakeLibrary } from './fakestash.mjs';
import { fakeIntiface, STROKER } from './fakeintiface.mjs';

const out = (n) => fileURLToPath(new URL(`./.out/${n}`, import.meta.url));
mkdirSync(out(''), { recursive: true });
const fx = await buildFixture(), fake = await startFakeStash(fakeLibrary(fx)), ifc = await fakeIntiface();
ifc.reply.StartScanning = (b) => { setTimeout(() => ifc.send({ DeviceAdded: STROKER }), 50); return { Ok: { Id: b.Id } }; };
const server = await preview({ preview: { port: 0, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
const T = (id) => `[data-testid=${id}]`;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), errors = [];
  await ctx.addInitScript((url) => {
    localStorage.setItem('pawplayer.stash', JSON.stringify({ url, apiKey: 'test-key' }));
    // every black frame a person could see as a card opens: the stage is on screen with neither the card's picture nor a frame of the video
    window.black = [];
    const look = () => {
      const s = document.querySelector('main.screen .stage'), v = s?.querySelector('video.film'), c = s?.querySelector('.cover img');
      if (window.watch && s?.checkVisibility() && !(c?.complete && c.naturalWidth) && !(v?.readyState >= 2 && !v.seeking)) window.black.push(Math.round(performance.now()));
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, fake.url);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(server.resolvedUrls.local[0]);
  const card = p.locator(`[data-testid=card][data-key="stash:${fake.url}/1"]`).first();
  await card.waitFor();
  await p.waitForFunction((k) => document.querySelector(`[data-key="${k}"] img`)?.complete, `stash:${fake.url}/1`);
  const film = (f) => p.evaluate(`((v) => ${f})(document.querySelector('video.film'))`);
  const plays = () => p.waitForFunction(() => { const v = document.querySelector('video.film'); return v?.readyState >= 2 && !v.paused && v.currentTime > 0.1; }, null, { timeout: 15000 });

  // ---- opening from a card: its picture is there until the video's own
  await p.evaluate(() => { window.watch = true; });
  await card.click();
  await plays();
  await p.waitForSelector(T('cover'), { state: 'detached' });
  const black = await p.evaluate(() => window.black);
  assert.ok(black.length <= 1, `${black.length} frames with nothing to see`);
  await p.evaluate(() => { window.watch = false; });
  assert.equal(await p.locator(T('wait')).count(), 0);

  // ---- a device that plays, and the video small over the library: both go on
  await p.keyboard.press('d');
  await p.fill(T('device-url'), ifc.url);
  await p.click(T('device-connect'));
  await p.waitForSelector(`${T('device-list')} [aria-selected=true]`);
  await p.check(T('device-on'));
  await p.keyboard.press('d');
  await p.evaluate(() => { const v = document.querySelector('video.film'); v.loop = true; return v.play(); });
  const moves = () => ifc.got.filter((m) => m.type === 'LinearCmd').length, stops = () => ifc.got.filter((m) => m.type === 'StopAllDevices').length;
  await p.evaluate(() => { document.querySelector('video.film').dataset.same = 'yes'; });
  await p.keyboard.press('s');
  await p.waitForSelector(T('library'));
  await p.waitForTimeout(400);
  const box = () => p.locator('main.screen').boundingBox(), small = await box();
  assert.ok(small.width < 400 && small.x > 800 && small.y > 500, JSON.stringify(small));
  assert.equal(await film('v.dataset.same'), 'yes', 'the same video, not loaded again');
  assert.equal(await film('v.paused'), false);
  const n = moves();
  await p.waitForTimeout(1500);
  assert.ok(moves() > n, 'what is seen to play is played on the device');
  await p.mouse.move(small.x + 100, small.y + 60);
  await p.waitForTimeout(200);
  await p.screenshot({ path: out('watch-mini.png') });
  // a drag takes it to another corner, the wheel sizes it, and both are kept
  await p.mouse.down(); await p.mouse.move(200, 150, { steps: 6 }); await p.mouse.up();
  await p.waitForTimeout(300);
  const other = await box();
  assert.ok(other.x < 40 && other.y < 40, JSON.stringify(other));
  await p.mouse.wheel(0, -120);
  assert.equal(await p.evaluate(() => { const m = JSON.parse(localStorage.getItem('pawplayer.prefs')).mini; return `${m.at} ${m.w}`; }), 'tl 416');
  // its own pause, then the device: Esc in the library stops it, and closes nothing
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.querySelector('video.film').paused);
  assert.equal(await p.locator(T('stop')).count(), 0, 'playback on the device is off');
  assert.ok(stops() > 0);
  await p.hover(T('mini'), { position: { x: 60, y: 40 } }); // its buttons take a press only while it is pointed at
  await p.click(T('mini-play'));
  await plays();
  // back to the whole player by a click, then by its card
  await p.mouse.click(other.x + 60, other.y + 60);
  await p.waitForFunction(() => document.querySelector('main.screen').clientWidth === 1280);
  assert.equal(await film('v.dataset.same'), 'yes');
  await p.click(T('to-mini'));
  await p.waitForSelector(T('mini'));
  await p.waitForTimeout(250);
  await card.click({ position: { x: 20, y: 60 }, force: true }).catch(() => {});
  if (await p.locator(T('mini')).count()) await p.keyboard.press('s');
  await p.waitForFunction(() => document.querySelector('main.screen').clientWidth === 1280);
  assert.equal(await film('v.dataset.same'), 'yes');

  // and by Resume in the library's big picture, which is this video's now: the same one goes on, not a new start
  await p.click(T('to-mini'));
  await p.waitForSelector(T('mini'));
  await p.click(T('hero-play'));
  await p.waitForFunction(() => document.querySelector('main.screen').clientWidth === 1280);
  assert.equal(await film('v.dataset.same'), 'yes');

  // ---- Esc stops a device that plays, whatever it closes: Options, Settings, the menu
  const on = async () => { await p.keyboard.press('d'); await p.check(T('device-on')); await p.keyboard.press('d'); await film('v.play()'); await p.waitForSelector(`.head0 ${T('stop')}`, { state: 'attached' }); };
  const off = async (what) => { await p.keyboard.press('Escape'); await p.waitForFunction(() => document.querySelector('video.film').paused, null, { timeout: 1000 }); assert.equal(await p.locator(`.head0 ${T('stop')}`).count(), 0, what); assert.ok(await p.isVisible('main.screen'), what); };
  await on(); await p.click(T('more')); await off('Options');
  assert.equal(await p.locator(T('options')).count(), 0);
  await on(); await p.keyboard.press('Control+,'); await p.waitForSelector(T('settings')); await off('Settings');
  await on(); await p.mouse.click(640, 300, { button: 'right' }); await p.waitForSelector(T('player-menu')); await off('the menu');
  await on(); await p.keyboard.press('?'); await p.waitForSelector(T('sheet')); await off('the key sheet');

  // ---- the way back: closed by itself, or small when Settings says so; the corner's own close
  await p.keyboard.press('Escape');
  await p.waitForSelector(T('library'));
  assert.equal(await p.locator('video.film').count(), 0);
  await p.keyboard.press('Control+,');
  await p.click(T('set-leave-mini'));
  await p.click(T('settings-close'));
  await card.click();
  await plays();
  await p.keyboard.press('Escape');
  await p.waitForSelector(T('mini'));
  assert.equal(await film('v.paused'), false);
  await p.hover(T('mini'));
  await p.hover(T('mini'), { position: { x: 60, y: 40 } }); // its buttons take a press only while it is pointed at
  await p.click(T('mini-close'));
  assert.equal(await p.locator('video.film').count(), 0);

  // ---- subtitles stored in an MP4 are in the list by their language, and show
  const srt = out('inside.srt'), inside = out('inside.mp4');
  writeFileSync(srt, '1\n00:00:00,500 --> 00:00:01,500\nInside one\n\n2\n00:00:02,000 --> 00:00:03,000\nTwo\nlines\n');
  if (!existsSync(inside)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', fx.paths['clip.mp4'], '-i', srt, '-map', '0', '-map', '1', '-c:v', 'copy', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=fre', inside]);
  await p.setInputFiles(T('file-input'), inside);
  await plays();
  await film('(v.pause(), v.currentTime = 2.5)');
  await p.waitForSelector(T('cue'));
  assert.equal(await p.innerText(T('cue')), 'Two\nlines');
  await p.click(T('more')); await p.click(T('opt-tracks'));
  assert.deepEqual(await p.locator(`${T('subs')} option`).allTextContents(), ['Off', 'French']);
  // black borders in the video are measured and cut off: what is inside, 320 x 120, fills a window of the same shape
  const boxed = out('boxed.mp4');
  if (!existsSync(boxed)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', fx.paths['clip.mp4'], '-vf', 'crop=320:120,pad=320:180:0:30:black', '-c:v', 'libvpx-vp9', '-b:v', '300k', '-pix_fmt', 'yuv420p', boxed]);
  await p.setInputFiles(T('file-input'), boxed);
  await p.waitForFunction(() => /boxed/.test(document.querySelector('.head0 h1')?.textContent));
  await p.setViewportSize({ width: 1280, height: 480 });
  await p.click(T('opt-picture'));
  await p.click(T('crop-find'));
  await p.waitForFunction(() => /Detected, 2\.6\d:1/.test(document.querySelector('[data-testid=crop]').selectedOptions[0].textContent), null, { timeout: 15000 });
  const cut = await p.locator('video.film').boundingBox();
  assert.ok(Math.abs(cut.width - 1920) < 12 && Math.abs(cut.height - 720) < 8 && Math.abs(cut.y + 120) < 5, JSON.stringify(cut));
  assert.deepEqual(errors, []);
  console.log('watch e2e ok');
} finally {
  await browser.close();
  await fake.close().catch(() => {});
  await ifc.close();
  await new Promise((ok) => server.httpServer.close(ok));
}
