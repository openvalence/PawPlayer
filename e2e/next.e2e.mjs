// What plays next, a gamepad and what is said when something fails, in a headless browser over the fake Stash's three
// tagged scenes. The gamepad is a made-up navigator.getGamepads(). Pictures: e2e/.out/next-*.png.
// Run: npm run build && node e2e/next.e2e.mjs
import { launch } from './guard.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixture.mjs';
import { startFakeStash, fakeLibrary } from './fakestash.mjs';

const out = (n) => fileURLToPath(new URL(`./.out/${n}`, import.meta.url));
mkdirSync(out(''), { recursive: true });
const lib = fakeLibrary(await buildFixture());
lib.scenes.find((s) => s.id === '127').tags = ['Paw']; // the one that never decodes
const fake = await startFakeStash(lib);
fake.transcode = false;
const server = await preview({ preview: { port: 4191, strictPort: true, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), errors = [];
  await ctx.addInitScript((url) => {
    localStorage.setItem('pawplayer.stash', JSON.stringify({ url, apiKey: 'test-key' }));
    window.pad = null;
    navigator.getGamepads = () => [window.pad];
    window.acts = {};
    const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (k, f) => { window.acts[k] = f; set(k, f); };
  }, fake.url);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto('http://127.0.0.1:4191/');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 4);
  const cards = () => p.$$eval('[data-testid=grid] [data-testid=card] .t', (c) => c.map((x) => x.textContent.trim()));
  const order = (await cards()).filter((t) => !/Film/.test(t)), all = await cards();
  const heading = () => p.textContent('.head0 h1');
  const plays = (name) => p.waitForFunction((n) => { const v = document.querySelector('video.film'); return document.querySelector('.head0 h1')?.textContent === n && v?.readyState >= 2 && !v.paused; }, name, { timeout: 15000 });
  const end = () => p.evaluate(() => { const v = document.querySelector('video.film'); v.currentTime = v.duration - 0.05; });
  const card = (n) => p.locator('[data-testid=grid] [data-testid=card]', { hasText: n });
  const start = all.findIndex((t, i) => i + 1 < all.length && !/Film/.test(t) && !/Film/.test(all[i + 1]));
  const [one, two] = [all[start], all[start + 1]];
  await card(one).click();
  await plays(one);
  assert.equal(await p.isDisabled('[data-testid=prev]'), start === 0);
  await p.keyboard.press('n');
  await plays(two);
  await p.click('[data-testid=prev]');
  await plays(one);
  // Stop is the default: it ends and stays
  await p.click('[data-testid=more]');
  assert.equal(await p.inputValue('[data-testid=end]'), 'stop');
  await end();
  await p.waitForFunction(() => document.querySelector('video.film').ended);
  await p.waitForTimeout(300);
  assert.equal(await p.locator('[data-testid=up-next]').count(), 0);
  // Repeat
  await p.selectOption('[data-testid=end]', 'repeat');
  await p.evaluate(() => { const v = document.querySelector('video.film'); v.currentTime = v.duration - 0.3; return v.play(); });
  await p.waitForFunction(() => { const v = document.querySelector('video.film'); return !v.paused && v.currentTime > 0.1 && v.currentTime < 2; });
  // Next: said for 5 s; Esc keeps it here, else it plays
  await p.selectOption('[data-testid=end]', 'next');
  await p.click('[data-testid=more]');
  await end();
  await p.waitForSelector('[data-testid=up-next]');
  assert.equal(await p.textContent('[data-testid=up-next] h2'), two);
  await p.waitForTimeout(1500);
  await p.screenshot({ path: out('next-up.png') });
  await p.keyboard.press('Escape');
  await p.waitForSelector('[data-testid=up-next]', { state: 'detached' });
  assert.equal(await heading(), one);
  await p.evaluate(() => { const v = document.querySelector('video.film'); v.currentTime = v.duration - 0.3; return v.play(); });
  await p.waitForSelector('[data-testid=up-next]');
  await p.keyboard.press('Shift+Escape'); // stop all stops this too
  await p.waitForSelector('[data-testid=up-next]', { state: 'detached' });
  await p.evaluate(() => { const v = document.querySelector('video.film'); v.currentTime = v.duration - 0.3; return v.play(); });
  await p.waitForSelector('[data-testid=up-next]');
  await plays(two);
  // the system's media panel: next and previous work, and it never learns the title
  assert.equal(await p.evaluate(() => navigator.mediaSession.metadata.title), 'PawPlayer');
  await p.evaluate(() => window.acts.previoustrack());
  await plays(one);
  await p.evaluate(() => window.acts.pause());
  assert.equal(await p.evaluate(() => document.querySelector('video.film').paused), true);

  // the gamepad: A plays and pauses, the bumpers go through the list, B goes back, and there the arrows and A open a card
  const press = async (i) => {
    await p.evaluate((b) => { window.pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, k) => ({ pressed: k === b, value: k === b ? 1 : 0 })) }; dispatchEvent(new Event('gamepadconnected')); }, i);
    await p.waitForTimeout(80);
    await p.evaluate(() => { window.pad = { ...window.pad, buttons: window.pad.buttons.map(() => ({ pressed: false, value: 0 })) }; });
    await p.waitForTimeout(80);
  };
  const paused = () => p.evaluate(() => document.querySelector('video.film').paused);
  await press(0);
  assert.equal(await paused(), false);
  await press(6); // a trigger is stop all
  assert.equal(await paused(), true);
  await press(5);
  await plays(two);
  await press(1);
  await p.waitForSelector('[data-testid=library]');
  await p.evaluate(() => document.activeElement.blur());
  await press(13);
  const at = await p.evaluate(() => document.activeElement.dataset.testid);
  assert.equal(at, 'card');
  const name = await p.evaluate(() => document.activeElement.querySelector('.t').textContent.trim());
  await press(0);
  await p.waitForFunction((n) => document.querySelector('.head0 h1')?.textContent === n, name);
  await press(1);

  // a video that does not decode: said in the middle of the screen, with a way on
  await card('Film').click();
  await p.waitForSelector('[data-testid=failed]');
  assert.match(await p.textContent('[data-testid=failed]'), /cannot play Film at 23\.976 fps/);
  await p.waitForTimeout(600); // the card's frame has grown and gone
  await p.screenshot({ path: out('next-failed.png') });
  await p.click('[data-testid=failed] >> text=Back to the library');
  await p.waitForSelector('[data-testid=library]');
  // Stash gone: the video plays from the browser's cache, and the player says the scripts could not be read
  await fake.close();
  await card(order[0]).click();
  await p.waitForFunction(() => /did not answer: Stash cannot be reached/.test(document.querySelector('.head0 [data-testid=status]')?.textContent), null, { timeout: 15000 });
  assert.deepEqual(errors, []);
  console.log('next e2e ok');
} finally {
  await browser.close();
  await fake.close().catch(() => {});
  await new Promise((ok) => server.httpServer.close(ok));
}
