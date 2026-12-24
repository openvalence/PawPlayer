// Settings, the keys, and the player's Options in a headless browser: what each does on the screen, and that it is kept.
// Pictures go to e2e/.out/settings-*.png. Muted.
// Run: npm run build && node e2e/settings.e2e.mjs
import { launch } from './guard.mjs';
import { tracksFixture } from './fixture.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const out = (n) => fileURLToPath(new URL(`./.out/${n}`, import.meta.url));
const { film, script, subs } = tracksFixture();
const files = [film, script, subs];

const server = await preview({ preview: { port: 0, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required', '--enable-blink-features=AudioVideoTracks'] });
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const $ = (id) => `[data-testid=${id}]`;
  const video = (f) => p.evaluate(`((v) => ${f})(document.querySelector('video.film'))`);
  const open = async () => {
    await p.goto(server.resolvedUrls.local[0]);
    await p.setInputFiles($('file-input'), files);
    await p.waitForFunction(() => document.querySelector('video.film')?.currentTime > 0.2, null, { timeout: 20000 });
    await video('v.pause()');
  };
  const drawn = () => p.evaluate(() => document.querySelector('[data-testid=strip] canvas').toDataURL());
  const shot = (n) => p.screenshot({ path: out(`settings-${n}.png`) });
  await open();

  // ---- when the controls hide
  const hides = async (after) => {
    await p.keyboard.press('Control+,');
    await p.click($(`set-hide-${after}`));
    await p.click($('settings-close'));
    await video('v.play()');
    await p.mouse.move(640, 260); await p.mouse.move(650, 260);
    const t0 = Date.now();
    await p.waitForFunction(() => document.querySelector('main.screen').classList.contains('quiet'), null, { timeout: 3500 }).catch(() => {});
    const ms = Date.now() - t0;
    await video('v.pause()');
    return ms;
  };
  const never = await hides('0'), one = await hides('1');
  assert.ok(never >= 3500, `Never: hidden after ${never} ms`);
  assert.ok(one > 800 && one < 2000, `1 s: hidden after ${one} ms`);

  // ---- Settings
  await p.keyboard.press('Control+,');
  await p.waitForSelector($('settings'));
  await shot('dialog');
  // a key: K plays, Space does not, the tooltip says so
  await p.click($('key-play'));
  await p.keyboard.press('k');
  assert.equal(await p.textContent($('key-play')), 'K');
  // a key another command has: that one is left with none, and it is said
  await p.click($('key-mute'));
  await p.keyboard.press('f');
  assert.equal(await p.textContent($('key-full')), 'None');
  assert.match(await p.textContent(`${$('settings')} [role=status]`), /Full screen has no key now/);
  // Esc keeps the old key and Settings open; Esc again closes it, and the player is still there
  await p.click($('key-next'));
  await p.keyboard.press('Escape');
  assert.equal(await p.textContent($('key-next')), 'N');
  assert.ok(await p.isVisible($('settings')));
  // stop all works while it waits for a key
  await video('v.play()');
  await p.click($('key-next'));
  await p.keyboard.press('Shift+Escape');
  await p.waitForFunction(() => document.querySelector('video.film').paused, null, { timeout: 1000 });
  assert.equal(await video('v.ended'), false);
  if (!(await p.isVisible($('settings')))) await p.keyboard.press('Control+,');
  // a theme, a background and speed colors act at once, everywhere; Reset puts the part back
  const token = (k) => p.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), k), was = [await token('--highlight'), await token('--bg'), await drawn()];
  await p.click($('set-theme-ember'));
  await p.click($('set-ground-slate'));
  assert.equal(await token('--highlight'), '#FF6B3D');
  assert.equal(await token('--bg'), '#14171C');
  await p.click($('set-heat-classic'));
  await p.waitForFunction((d) => document.querySelector('[data-testid=strip] canvas').toDataURL() !== d, was[2]);
  await p.click($('look-reset'));
  assert.deepEqual([await token('--highlight'), await token('--bg')], was.slice(0, 2));
  await p.waitForFunction((d) => document.querySelector('[data-testid=strip] canvas').toDataURL() === d, was[2]);
  // a button for the bar, and finding a command
  await p.click($('set-bar-loop'));
  assert.equal(await p.locator($('bar-loop')).count(), 1);
  const found = () => p.$$eval(`${$('settings')} .row, ${$('settings')} .found`, (l) => l.filter((x) => x.checkVisibility()).map((x) => x.textContent.trim().replace(/\s+/g, ' ')));
  await p.fill($('set-find'), 'glow');
  assert.deepEqual((await found()).length, 1);
  await p.fill($('set-find'), 'subtit');
  assert.deepEqual((await found()).length, 4, 'the bar, and three commands');
  await p.fill($('set-find'), 'h');
  assert.match((await found()).join(), /^Mark this moment, or remove the mark/, 'a key finds its command');
  await p.fill($('set-find'), 'zzz');
  assert.match(await p.textContent($('settings')), /No setting matches/);
  await p.keyboard.press('Escape'); // the search first, then Settings
  assert.equal(await p.inputValue($('set-find')), '');
  assert.ok(await p.isVisible($('settings')));
  // a gamepad button is given another command, and goes back to its own
  await p.selectOption($('pad-l3'), 'mark');
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('pawplayer.prefs')).pad), { l3: 'mark' });
  await p.selectOption($('pad-l3'), '');
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('pawplayer.prefs')).pad), {});
  // a file of them: saved, everything put back, the file used, and that undone; one that is something else is refused
  await p.evaluate(() => { delete window.showSaveFilePicker; });
  const [file] = await Promise.all([p.waitForEvent('download'), p.click($('file-save'))]), kept = out('settings-kept.json');
  await file.saveAs(kept);
  await p.click($('file-reset'));
  assert.equal(await p.locator($('bar-loop')).count(), 0);
  await p.setInputFiles($('file-input-settings'), kept);
  await p.waitForSelector($('bar-loop'), { state: 'attached' });
  assert.equal(await p.textContent($('key-play')), 'K');
  await p.click($('file-undo'));
  await p.waitForSelector($('bar-loop'), { state: 'detached' });
  await p.setInputFiles($('file-input-settings'), kept);
  await p.waitForSelector($('bar-loop'), { state: 'attached' });
  await p.setInputFiles($('file-input-settings'), script);
  await p.waitForFunction(() => /not a file of PawPlayer settings/.test(document.querySelector('[data-testid=settings]').textContent));
  // the dither switch draws the strip again as flat fills, at once
  const cells = await drawn();
  await p.click($('set-step-10'));
  await p.click($('set-cells-off'));
  await p.waitForFunction((was) => document.querySelector('[data-testid=strip] canvas').toDataURL() !== was, cells);
  await p.click($('settings-close'));
  await p.waitForSelector($('settings'), { state: 'detached' });
  await shot('flat');
  assert.equal(await p.getAttribute($('play'), 'title'), 'Play (K)');
  await p.keyboard.press(' ');
  assert.equal(await video('v.paused'), true);
  await p.keyboard.press('k');
  assert.equal(await video('v.paused'), false);
  await p.keyboard.press('k');
  await video('(v.currentTime = 5)');
  await p.waitForTimeout(300);
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => Math.abs(document.querySelector('video.film').currentTime - 15) < 0.1);

  // ---- Options
  await p.click($('more'));
  // subtitles: the file opened with the video shows, V and the list turn it off and on, clear of what lies over the picture
  const cue = () => p.evaluate(() => [...document.querySelectorAll('[data-testid=cue]')].map((c) => c.innerText).join('|')), gone = () => p.waitForSelector($('cue'), { state: 'detached' });
  const box = (id) => p.locator($(id)).boundingBox(), clear = async () => { const c = await box('cue'), l = await box('ahead'); return c.y + c.height <= l.y; };
  await p.click($('opt-tracks'));
  await p.waitForSelector($('cue'));
  assert.ok(await clear(), 'above the controls');
  assert.equal(await cue(), 'First line\nSecond line');
  assert.deepEqual(await p.locator(`${$('subs')} option`).allTextContents(), ['Off', 'English']);
  await shot('options');
  await p.selectOption($('subs'), '');
  await gone();
  await p.locator($('subs')).blur();
  await p.keyboard.press('v');
  await p.waitForSelector($('cue'));
  // how they look: larger, at the top under the title, another color
  const small = (await box('cue')).height, ink = () => p.evaluate(() => getComputedStyle(document.querySelector('[data-testid=cue]')).color), plain = await ink();
  await p.click($('cue-size-xl'));
  assert.ok((await box('cue')).height > small * 1.5);
  await p.click($('cue-ink-theme'));
  assert.notEqual(await ink(), plain);
  await p.click($('cue-at-top'));
  await p.waitForTimeout(250);
  const up = await box('cue'), head = await p.locator('.head0 h1').boundingBox();
  assert.ok(up.y < 300 && up.y >= head.y + head.height, `${up.y}`);
  await shot('cue');
  await p.click($('cue-at-bottom')); await p.click($('cue-size-m'));
  // later by 100 ms steps, kept with the video: the one cue starts at 0, so 300 ms later nothing is due at 200 ms
  await video('(v.currentTime = 0.2)');
  await p.waitForSelector($('cue'));
  for (let i = 0; i < 2; i++) await p.click($('subs-more'));
  await p.keyboard.press('}');
  assert.equal(await p.textContent($('subs-delay')), '+300 ms');
  await gone();
  await video('(v.currentTime = 0.4)');
  await p.waitForSelector($('cue'));
  await p.click($('subs-delay'));
  // audio: the second track plays instead of the first
  assert.deepEqual(await p.locator(`${$('audio')} option`).allTextContents(), ['Track 1 · English', 'Track 2 · Japanese']);
  await p.selectOption($('audio'), '1');
  assert.deepEqual(await video('[...v.audioTracks].map((t) => t.enabled)'), [false, true]);
  // the picture
  await p.click($('opt-picture'));
  await p.click($('fit-cover'));
  assert.equal(await video('getComputedStyle(v).objectFit'), 'cover');
  await p.focus($('pic-brightness'));
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowRight');
  assert.equal(await video('getComputedStyle(v).filter'), 'brightness(1.1)');
  await p.waitForTimeout(400); // it is kept once it rests
  // Esc closes Options, not the player
  await p.keyboard.press('Escape');
  assert.equal(await p.locator($('options')).count(), 0);
  assert.ok(await p.isVisible($('play')));
  // the loop: L at 2 s and at 3 s, and it plays between them; a seek past it plays on; L clears it
  const at = async (s) => { await video(`(v.currentTime = ${s})`); await p.waitForFunction((x) => Math.abs(Number(document.querySelector('[data-testid=head]').dataset.t) - x * 1000) < 30, s); };
  await at(3); await p.keyboard.press('l');
  await at(2); await p.keyboard.press('l');
  await video('v.play()');
  const seen = await p.evaluate(() => new Promise((ok) => { const v = document.querySelector('video.film'), l = []; const id = setInterval(() => l.push(v.currentTime), 20); setTimeout(() => { clearInterval(id); ok(l); }, 3500); }));
  assert.ok(Math.max(...seen) < 3.25 && Math.min(...seen) > 1.95, `${Math.min(...seen)} to ${Math.max(...seen)}`);
  assert.ok(seen.filter((x, i) => i && x < seen[i - 1] - 0.5).length >= 2, 'it went back at least twice');
  await shot('loop');
  await at(10);
  await p.waitForTimeout(500);
  assert.ok(await video('v.currentTime') > 10.2);
  await p.keyboard.press('l');
  assert.equal(await p.locator($('loop')).count(), 0);
  // Options closed by Esc under the pointer: the controls still go
  await p.click($('more')); await p.click($('fit-cover')); await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.querySelector('main.screen').classList.contains('quiet'), null, { timeout: 5000 });
  // the speed keys
  await p.keyboard.press('>');
  assert.equal(await video('v.playbackRate'), 1.25);
  await p.keyboard.press('<'); await p.keyboard.press('<');
  assert.equal(await video('v.playbackRate'), 0.75);

  // ---- kept: the keys, the dither, the fit, and this video's picture
  await open();
  assert.equal(await p.getAttribute($('play'), 'title'), 'Play (K)');
  assert.equal(await video('getComputedStyle(v).objectFit'), 'cover');
  assert.equal(await video('getComputedStyle(v).filter'), 'brightness(1.1)');
  assert.notEqual(await drawn(), cells);
  await p.keyboard.press('Control+,');
  assert.equal(await p.getAttribute($('set-cells-off'), 'aria-pressed'), 'true');
  await p.click($('keys-reset'));
  assert.equal(await p.textContent($('key-play')), 'Space');
  await p.setViewportSize({ width: 420, height: 800 });
  await shot('narrow');
  assert.ok(await p.evaluate(() => { const d = document.querySelector('[data-testid=settings]'); return d.scrollWidth <= d.clientWidth; }), 'nothing is cut off sideways');
  assert.deepEqual(errors, []);
  console.log('settings e2e ok');
} finally {
  await browser.close();
  await new Promise((ok) => server.httpServer.close(ok));
}
