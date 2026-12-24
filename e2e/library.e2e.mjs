// The library page over a made-up library, headless: the desktop app's commands are answered in the page, the pictures are
// drawn there too. Both views, search and filters, the keyboard, favourites, ratings, lists, the selection and undo, the
// info panel, saved views, the rows of the home, the big picture, groups, the list layout, lists in their own order, statistics,
// problems, the frames under the pointer of a short and a 20 min video, what is kept, and 3000 and 10000 items.
// Run: npm run build && node e2e/library.e2e.mjs   (pictures go to e2e/.out/library-*.png)
import { launch } from './guard.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixture.mjs';

const OUT = fileURLToPath(new URL('.out/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const server = await preview({ preview: { port: 0, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu'] });
const errors = [];

/** Runs in the page before the app: window.__TAURI_INTERNALS__ with n items. odd: some of them have something wrong; slow: ms a
 *  scan takes, saying how far it is. */
function fakeApp({ n, played, odd, slow }) {
  const rnd = (s) => () => { s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) | 0; s ^= s >>> 13; return (s >>> 0) / 4294967296; };
  const A = ['Paper', 'Slow', 'Long', 'Copper', 'Low', 'Static', 'Winter', 'Red', 'Tin', 'Night', 'Soft', 'Fog', 'Velvet', 'Hollow', 'Glass'], B = ['Tigers', 'Orbit', 'Hallway', 'Season', 'Light', 'Garden', 'Coat', 'Dune', 'Roof', 'Market', 'Machine', 'Signal', 'Rope', 'Harbor', 'House'];
  const ART = ['Ember Lane', 'Kestrel', 'Moth & Co', 'Dray', 'Vantablue'], TAGS = ['Animated', 'Loop', 'Long', 'POV', 'Music', 'Short'];
  const items = Array.from({ length: n }, (_, i) => {
    const r = rnd(i * 7919 + 13), durationMs = Math.round((90 + r() * 2400) * 1000), alone = i % 17 === 16, key = `item:${i}`;
    let v = 0.3, to = 0.4;
    const strip = Array.from({ length: 64 }, () => { if (r() < 0.14) to = r() < 0.25 ? 0 : 0.15 + r() * 0.85; v += (to - v) * 0.5; return to === 0 && v < 0.12 ? 0 : Math.round(v * 420); });
    const speed = Math.round(strip.reduce((a, b) => a + b) / 64);
    const script = (kind, name) => ({ kind, name, label: null, author: ART[i % 5], axes: i % 4 ? ['stroke'] : ['stroke', 'roll'], dur: durationMs, strip, speed, ...(kind === 'bean' ? { fingerprint: { durationMs, fps: [30, 1], frames: Math.round(durationMs * 0.03) } } : {}) });
    return {
      key, path: `C:\\Library\\${i}.paw`, paths: [`C:\\Library\\${i}.paw`], kind: alone ? 'script' : i % 3 ? 'pack' : 'video', folder: 'C:\\Library',
      title: `${A[Math.floor(r() * 15)]} ${B[Math.floor(r() * 15)]}${n > 200 ? ` ${i}` : ''}`, names: [`${i}.mp4`], added: 1.76e12 - i * 3.6e6,
      artist: ART[Math.floor(r() * 5)], tags: TAGS.filter(() => r() < 0.3), characters: [],
      video: alone ? null : { durationMs, fps: 30, fpsAvg: true, frames: Math.round(durationMs * 0.03), width: 1920, height: 1080 }, scripts: [script('bean', `${i}.bean`), script('funscript', `${i}.funscript`)],
      thumb: !alone, thumbId: alone ? null : String(i),
    };
  });
  const state = Object.fromEntries(items.slice(0, played).map((it, i) => [it.key, { played: 1.77e12 - i * 1e6, pos: (it.video ?? { durationMs: 1e5 }).durationMs * [0.42, 0.62, 0.2, 0.8, 0.35, 0.12][i % 6] }]));
  if (n) state['item:3'] = { ...state['item:3'], marks: [1000, 2000] };
  const bare = [], offline = [];
  if (odd) {
    offline.push('D:\\Old');
    bare.push('C:\\Library\\new\\Untitled.mp4', 'C:\\Library\\new\\Other.mkv');
    Object.assign(items[20], { folder: 'D:\\Old', offline: true });
    items[21].scripts = [{ kind: 'bean', name: '21.bean', error: 'not JSON' }];
    items[22].scripts[0].fingerprint.durationMs += 9000;
    for (const i of [23, 25]) { const one = { durationMs: 60000, frames: 1800 }; Object.assign(items[i].video, { size: 5e8, ...one }); Object.assign(items[i].scripts[0].fingerprint, one); } // the same video twice
  }
  const PAL = [['#0b1026', '#2b3a8c', '#c2578a', '#ffd9a0'], ['#07141a', '#0f5c63', '#5fd3b0', '#f4f1c9'], ['#160a1f', '#5b1f78', '#ff5c8a', '#ffc46b'], ['#0a0d12', '#24405e', '#6fa8dc', '#f0e6d6'], ['#1a0c08', '#8a2f1c', '#f0803c', '#ffe3a8'], ['#0a1210', '#2f5d3a', '#a6c36f', '#f6edc8']];
  async function picture(id) { // soft lights in one palette
    const r = rnd(+id * 31 + 7), p = PAL[Math.floor(r() * 6)], c = new OffscreenCanvas(640, 360), g = c.getContext('2d');
    g.fillStyle = p[0]; g.fillRect(0, 0, 640, 360);
    for (let i = 0; i < 9; i++) { const x = r() * 640, y = r() * 360, R = 60 + r() * 230, f = g.createRadialGradient(x, y, 0, x, y, R); f.addColorStop(0, p[1 + Math.floor((i / 9) * 3)] + 'cc'); f.addColorStop(1, p[1] + '00'); g.fillStyle = f; g.fillRect(0, 0, 640, 360); }
    return (await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer();
  }
  const drawn = {};
  window.fake = { saved: null, saves: 0, opened: [], file: 0 };
  const cmd = {
    library_scan: async () => { if (slow) await new Promise((ok) => setTimeout(ok, slow)); return { folders: [...(n ? ['C:\\Library'] : []), ...offline], offline, bare, items: structuredClone(items) }; }, // new objects, as IPC gives them
    library_index: () => ({ state, scan: { found: 900, read: 120, of: 480 } }),
    file_read: (a) => fetch(window.fake.url ? `${window.fake.url}/0-` : 'http://media.test/1', { headers: { range: `bytes=${a.start}-${a.end - 1}` } }).then((r) => r.arrayBuffer()),
    library_state: (a) => { window.fake.saved = JSON.parse(JSON.stringify(a.state)); window.fake.saves++; }, // as IPC sends it
    thumb: (a) => { const id = n > 200 ? a.id % 40 : a.id; return drawn[id] ??= picture(id); }, // a large library has 40 pictures, so drawing them is no part of its times
    files: (a) => {
      if (window.fake.file) return { files: [{ id: 1, name: 'clip.mp4', size: window.fake.file, url: window.fake.url ?? 'http://media.test/1', path: a.paths[0] }], missing: [] };
      if (a.subtitles) window.fake.opened.push(a.paths); // a card opened, not a frame of it taken
      throw new Error('no files here');
    },
  };
  window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, transformCallback: () => 0, invoke: async (name, a) => cmd[name]?.(a) ?? (name === 'launch' ? { files: [], missing: [] } : null) };
}

// most tests are of the grid, so its home is without the big picture unless one asks for the first launch's
const PLAIN = { 'pawplayer.view': JSON.stringify({ home: { wall: { hero: false, rows: ['continue'] } } }) };
async function openApp({ n = 60, played = 7, w = 1600, h = 900, dpr = 1, kept = PLAIN, odd = false, slow = 0, wait = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(fakeApp, { n, played, odd, slow });
  await page.addInitScript((kept) => { for (const [k, v] of Object.entries(kept)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, kept);
  await page.goto(server.resolvedUrls.local[0]);
  if (wait) await page.waitForSelector(n ? '[data-testid=grid] [data-testid=card]' : '[data-testid=lib-empty]');
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const shot = async (page, name) => { await page.waitForTimeout(700); await page.screenshot({ path: `${OUT}library-${name}.png` }); };
const count = (page) => page.locator('[data-testid=grid] [data-testid=card]').count();
const total = (page) => page.evaluate(() => Number(document.querySelector('[data-testid=lib-count] .num').textContent));
const T = (id) => `[data-testid="${id}"]`, G = (i) => `[data-testid=grid] [data-key="item:${i}"]`;
const keys = (page, where) => page.$$eval(`${T(where)} [data-testid=card]`, (l) => l.map((c) => +c.dataset.key.slice(5)));
/** What is saved of an item, once no save is on its way. */
const settled = (page) => page.evaluate(async () => { for (let n = -1; n !== window.fake.saves;) { n = window.fake.saves; await new Promise((ok) => setTimeout(ok, 40)); } });
const state = async (page, i) => { await settled(page); return page.evaluate((i) => window.fake.saved?.[`item:${i}`], i); };
const within = (page, sel) => page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }, sel);

/** Every file the app asks for is `clip`, by ranges. */
async function media(page, clip) {
  await page.route('http://media.test/**', (r) => {
    const [, a, b] = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range ?? '') ?? [0, 0, ''], end = b ? +b : clip.length - 1;
    return r.fulfill({ status: 206, body: clip.subarray(+a, end + 1), headers: { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'range', 'content-range': `bytes ${a}-${end}/${clip.length}` } });
  });
  await page.evaluate((size) => { window.fake.file = size; }, clip.length);
}

try {
  // ---- first run ----
  let page = await openApp({ n: 0 });
  await shot(page, 'first-run');
  assert.ok(await page.isVisible('text=Add folder'));
  await page.context().close();

  // ---- the wall is the first view; the Continue row holds what was left part way ----
  page = await openApp();
  assert.equal(await page.getAttribute('[data-testid=view-wall]', 'aria-pressed'), 'true');
  assert.equal(await page.locator('[data-testid=recent] [data-testid=card]').count(), 7);
  await shot(page, 'wall');
  // the arrows go from card to card, down out of the row into the grid
  await page.focus('[data-testid=recent] [data-testid=card]');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'item:1');
  await page.keyboard.press('ArrowDown');
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('[data-testid=grid]')), 'down goes into the grid');
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowDown');
  const seen = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return { card: document.activeElement.dataset.testid, top: r.top, bottom: r.bottom, h: innerHeight }; });
  assert.ok(seen.card === 'card' && seen.top >= 0 && seen.bottom <= seen.h + 1, `the focused card is on screen: ${JSON.stringify(seen)}`);
  await shot(page, 'wall-keyboard');

  // ---- filters, chips, favourites ----
  await page.evaluate(() => { document.querySelector('.scroll').scrollTop = 0; });
  await page.click('[data-testid=grid] [data-key="item:3"]', { button: 'right' });
  await page.click('[data-testid=menu-fav]');
  await page.waitForSelector('[data-testid=grid] [data-key="item:3"] [data-testid=card-fav]');
  await page.waitForFunction(() => window.fake.saved?.['item:3']?.fav === true); // a favourite is kept
  // ---- watched, from a card's menu: the mark, the filter, and out of Continue ----
  const going = () => page.locator('[data-testid=recent] [data-testid=card]').count(), pick = async (key, item) => { await page.click(`[data-testid=grid] [data-key="${key}"]`, { button: 'right' }); await page.click(`[data-testid=${item}]`); };
  const was = await going();
  await pick('item:0', 'menu-seen');
  await page.waitForSelector('[data-testid=grid] [data-key="item:0"] [data-testid=card-seen]');
  assert.equal(await going(), was - 1);
  await pick('item:1', 'menu-stop');
  assert.equal(await going(), was - 2);
  await page.click('[data-testid=lib-filter]');
  await page.selectOption('[data-testid=lib-watched]', 'seen');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 1);
  await page.selectOption('[data-testid=lib-watched]', '');
  await pick('item:0', 'menu-unseen');
  assert.equal(await page.locator('[data-testid=card-seen]').count(), 0);
  await page.waitForFunction(() => window.fake.saved['item:0'].seen === false && !window.fake.saved['item:1'].pos && !window.fake.saved['item:0'].plays);
  // the menu stays inside the window
  await page.locator('[data-testid=grid] [data-testid=card]').last().click({ button: 'right' });
  assert.ok(await page.evaluate(() => { const r = document.querySelector('[data-testid=card-menu]').getBoundingClientRect(); return r.right <= innerWidth && r.bottom <= innerHeight; }));
  await page.keyboard.press('Escape');

  await page.evaluate(() => { document.querySelector('.scroll').scrollTop = 0; });
  await page.click('[data-testid=lib-filter]');
  await page.selectOption('[data-testid=lib-tag]', 'Animated');
  await shot(page, 'filter');
  assert.ok(await total(page) < 60);
  assert.equal(await page.locator('[data-testid=recent]').count(), 0, 'a filter shows only what matches');
  await page.click('[data-testid=lib-tag-on] button');
  await page.check('text=Favourites');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 1);
  await page.click('[data-testid=lib-tag-on] button');
  assert.equal(await total(page), 60);

  // ---- the shelves, kept with the size and the sort ----
  await page.keyboard.press('Escape');
  await page.click('[data-testid=view-shelves]');
  await page.waitForSelector('[data-testid=hero]');
  assert.equal(await page.textContent('[data-testid=hero] .go'), 'Resume');
  await shot(page, 'shelves');
  await page.selectOption('[data-testid=lib-sort]', 'name');
  await page.reload();
  await page.waitForSelector('[data-testid=hero]');
  assert.equal(await page.inputValue('[data-testid=lib-sort]'), 'name');
  await page.click('[data-testid=hero] .go');
  await page.waitForFunction(() => window.fake.opened.length === 1);
  assert.deepEqual(await page.evaluate(() => window.fake.opened[0]), ['C:\\Library\\0.paw'], 'Resume opens the item played last');
  await page.waitForSelector('[data-testid=alert]');
  await shot(page, 'error');
  await page.context().close();

  await Promise.all([['wall-150', { w: 1280, h: 720, dpr: 1.5 }], ['wall-small', { w: 900, h: 700 }], ['never-played', { played: 0 }]].map(async ([name, o]) => {
    const p = await openApp(o);
    await shot(p, name);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: nothing runs off the side`);
    if (name === 'wall-150') assert.ok(await p.evaluate(() => document.querySelector('.bar').getBoundingClientRect().height < 60), 'at 1280 the bar is one row');
    await p.context().close();
  }));

  // ---- the window is resized: nothing runs off the side at any width, and the card at the top edge stays there ----
  await Promise.all(['wall', 'shelves'].map(async (view) => {
    const p = await openApp({ n: 300, w: 1280, h: 860 });
    await p.click(`[data-testid=view-${view}]`);
    const top = () => p.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => { const y = document.querySelector('.scroll').getBoundingClientRect().top + 2; ok([...document.querySelectorAll('[data-testid=grid] [data-testid=card]')].filter((c) => { const r = c.getBoundingClientRect(); return r.top <= y + 20 && r.bottom > y; }).map((c) => c.dataset.key)); }))));
    await p.evaluate(() => { document.querySelector('.scroll').scrollTop = 5000; });
    const [held] = await top();
    for (const w of [1100, 900, 700, 480, 1000, 1900, 1280]) {
      await p.setViewportSize({ width: w, height: 860 });
      assert.ok((await top()).includes(held), `${view} at ${w}: ${held} is still in the top row`);
      assert.ok(await p.evaluate(() => [...document.querySelectorAll('.bar button, .scroll')].every((b) => b.getBoundingClientRect().right <= innerWidth)), `${view} at ${w}: nothing runs off the side`);
    }
    assert.equal((await top())[0], held, 'back at the first width, the same row');
    await p.context().close();
  }));

  // ---- a rating, a list and a mark on one item, each undone ----
  page = await openApp({ kept: { 'pawplayer.view': '{"view":"wall","size":300,"sort":"added","home":{"wall":{"hero":false,"rows":["continue"]},"shelves":{"hero":true,"rows":["continue","new"]}}}' } }); // as the version before kept it
  await page.focus(G(9));
  await page.keyboard.press('4');
  assert.equal(await page.textContent(`${G(9)} ${T('card-stars')}`), '4');
  assert.match(await page.textContent(T('toast')), /: rated 4/);
  await page.keyboard.press('2');
  assert.deepEqual(await state(page, 9), { stars: 2 });
  await page.click(T('undo'));
  assert.deepEqual(await state(page, 9), { stars: 4 });
  await page.keyboard.press('Control+z');
  assert.equal(await state(page, 9), undefined, 'nothing is left of an item that had nothing');
  const first = await state(page, 0);
  await page.click(G(0), { button: 'right' });
  await page.click(T('menu-seen'));
  assert.equal((await state(page, 0)).pos, 0);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await state(page, 0), first, 'the position is back');
  await page.click(G(9), { button: 'right' });
  await page.keyboard.press('ArrowDown'); // Play, Info
  await page.keyboard.press('ArrowDown'); // the rating
  assert.equal(await page.evaluate(() => document.activeElement.dataset.testid), 'stars-1');
  await page.click(T('menu-list'));
  await page.fill(T('name'), ' Evening ');
  await page.keyboard.press('Enter');
  assert.deepEqual(await state(page, 9), { lists: ['Evening'] });
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'item:9', 'the focus is back on the card');

  // ---- the selection: Ctrl, Shift, the keyboard, and what its bar does in one save ----
  assert.equal(await page.locator(T('selected')).count(), 0);
  await page.click(G(6), { modifiers: ['Control'] });
  await page.click(G(9), { modifiers: ['Shift'] });
  assert.equal(await page.textContent(T('selected-n')), '4');
  await page.click(G(7)); // while some are selected a plain press takes one out
  assert.equal(await page.textContent(T('selected-n')), '3');
  assert.equal(await page.evaluate(() => window.fake.opened.length), 0);
  await page.evaluate(() => { window.fake.saves = 0; });
  await page.click(T('sel-fav'));
  await settled(page);
  assert.equal(await page.evaluate(() => window.fake.saves), 1, 'one save for all of them');
  assert.deepEqual(await Promise.all([6, 7, 8, 9].map(async (i) => !!(await state(page, i))?.fav)), [true, false, true, true]);
  await page.click(`${T('selected')} ${T('stars-3')}`);
  await page.click(T('sel-list'));
  assert.ok(await within(page, T('menu-lists')), 'the menu over the bar is inside the window');
  await page.fill(T('name'), 'evening');
  await page.keyboard.press('Enter');
  assert.deepEqual((await state(page, 8)).lists, ['Evening'], 'the same list whatever the capitals');
  assert.deepEqual((await state(page, 9)).lists, ['Evening'], 'and once');
  await shot(page, 'select');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.deepEqual([await state(page, 8), (await state(page, 9)).lists], [undefined, ['Evening']]);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(T('selected')).count(), 0);
  await page.focus(G(3));
  await page.keyboard.press('Control+Enter');
  assert.equal(await page.textContent(T('selected-n')), '1');
  await page.keyboard.press('Shift+ArrowRight');
  assert.equal(await page.textContent(T('selected-n')), '2', 'by the keyboard');
  await page.keyboard.press('Control+a');
  assert.equal(await page.textContent(T('selected-n')), '60');
  await page.keyboard.press('Escape');
  for (const i of [6, 8]) { await page.focus(G(i)); await page.keyboard.press(i === 6 ? '5' : '3'); }

  // ---- sorts, both ways, and random ----
  await page.selectOption(T('lib-sort'), 'stars');
  assert.deepEqual((await keys(page, 'grid')).slice(0, 2), [6, 8]);
  await page.click(T('lib-rev'));
  assert.deepEqual((await keys(page, 'grid')).slice(0, 2), [8, 6], 'the lowest first, and those with no rating still last');
  await page.selectOption(T('lib-sort'), 'random');
  const drawn = await keys(page, 'grid');
  await page.focus(`[data-testid=grid] [data-testid=card]`);
  await page.keyboard.press('3');
  assert.deepEqual(await keys(page, 'grid'), drawn, 'a change does not draw again');
  await page.keyboard.press('Control+z');
  await page.click(T('lib-rev'));
  assert.notDeepEqual(await keys(page, 'grid'), drawn);
  await page.selectOption(T('lib-sort'), 'added');

  // ---- a saved view: search, filters, sort and layout as a tab ----
  assert.equal(await page.locator(T('tab')).count(), 0);
  assert.equal(await page.locator(T('save-view')).count(), 0, 'nothing to save');
  await page.click(T('lib-filter'));
  await page.selectOption(T('lib-stars'), '3');
  await page.keyboard.press('Escape');
  await page.selectOption(T('lib-sort'), 'stars');
  await page.click(T('view-shelves'));
  await page.click(T('save-view'));
  assert.ok(await within(page, T('menu-save')));
  await page.fill(T('name'), 'Best');
  await page.keyboard.press('Enter');
  assert.equal(await page.getAttribute(T('tab'), 'aria-pressed'), 'true');
  assert.equal(await page.locator(T('save-view')).count(), 0);
  await page.click(T('tab-home'));
  assert.deepEqual([await total(page), await page.getAttribute(T('view-shelves'), 'aria-pressed'), await page.inputValue(T('lib-sort'))], [60, 'true', 'stars'], 'Home as it was left');
  await page.selectOption(T('lib-sort'), 'added');
  await page.click(T('view-wall'));
  await page.click(T('tab'));
  assert.deepEqual([await keys(page, 'grid'), await page.getAttribute(T('view-shelves'), 'aria-pressed'), await page.inputValue(T('lib-sort'))], [[6, 8], 'true', 'stars']);
  await page.selectOption(T('lib-sort'), 'name');
  await shot(page, 'tab');
  await page.click(T('tab'), { button: 'right' });
  await page.click(T('tab-update'));
  await page.click(T('tab'), { button: 'right' });
  await page.click(T('tab-rename'));
  await page.fill(T('name'), 'Mine');
  await page.keyboard.press('Enter');
  await page.click(T('tab-home'));
  assert.deepEqual([await page.getAttribute(T('view-wall'), 'aria-pressed'), await page.inputValue(T('lib-sort'))], ['true', 'added'], 'a view does not change Home');

  // ---- the rows of the home ----
  await page.click(T('customize'));
  for (const id of ['top', 'fav', 'view:Mine', 'list:Evening', 'unplayed']) await page.selectOption(T('row-add'), id);
  const order = () => page.$$eval(T('arrange-row'), (l) => l.map((r) => r.dataset.row));
  await page.click('[data-row="list:Evening"] .up');
  await page.focus('[data-row="list:Evening"] .up');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement.closest('[data-row]')?.dataset.row === 'list:Evening'); // the focus goes along
  assert.deepEqual(await order(), ['continue', 'top', 'list:Evening', 'fav', 'view:Mine', 'unplayed']);
  const at = (id) => page.locator(`[data-row="${id}"] .grip`).boundingBox(), grip = await at('unplayed'), to = await at('top');
  await page.mouse.move(grip.x + 5, grip.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + 5, to.y + 15, { steps: 20 });
  await page.mouse.up();
  assert.deepEqual(await order(), ['continue', 'unplayed', 'top', 'list:Evening', 'fav', 'view:Mine'], 'a row dragged up');
  await page.click('[data-row=continue] [data-testid=row-remove]');
  await shot(page, 'arrange');
  await page.click(T('arrange-done'));
  assert.equal(await page.locator(T('recent')).count(), 0);
  assert.equal(await page.locator(T('fav')).count(), 0, 'an empty row does not show');
  assert.deepEqual([await keys(page, 'top'), await keys(page, 'list:Evening'), (await keys(page, 'view:Mine')).sort()], [[6, 8], [9], [6, 8]]);
  const some = await keys(page, 'unplayed');
  assert.ok(some.length === 12 && some.every((i) => i > 6) && some.join() !== [...some].sort((a, b) => a - b).join(), 'a random pick of what was not played');
  await shot(page, 'home');
  await page.click(T('view-shelves'));
  await page.waitForSelector(T('hero')); // the shelves have their own
  assert.ok(await page.isVisible(T('recent')) && await page.isVisible(T('new')));
  await page.reload();
  await page.waitForSelector(T('hero'));
  assert.equal(await page.textContent(T('tab')), 'Mine', 'views are kept');
  await page.click(T('view-wall'));
  assert.equal(await page.locator(T('unplayed')).count(), 1, 'rows are kept');
  await page.click(T('tab'), { button: 'right' });
  await page.click(T('tab-delete'));
  assert.deepEqual([await page.locator(T('tab')).count(), await page.locator(T('view:Mine')).count()], [0, 0]);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator(T('tab')).count(), 1);
  await page.click('.scroll', { button: 'right', position: { x: 4, y: 300 } });
  await page.click(T('space-customize'));
  await page.click(T('arrange-reset'));
  assert.deepEqual(await order(), ['continue']);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(T('arrange')).count(), 0);
  await page.context().close();

  // ---- the info panel ----
  page = await openApp({ w: 1280, h: 800 });
  await page.focus(G(1));
  await page.keyboard.press('i');
  const title = () => page.textContent(T('info-title')), card = (i) => page.textContent(`${G(i)} .t`);
  assert.equal(await title(), await card(1));
  await page.keyboard.press('ArrowRight');
  assert.equal(await title(), await card(2), 'the arrows go on to the next card');
  await page.waitForTimeout(250);
  assert.ok(await within(page, T('info')));
  await page.click(`${T('info')} ${T('stars-5')}`);
  assert.equal((await state(page, 2)).stars, 5);
  await page.click(`${T('info-script')} >> nth=1`);
  assert.equal((await state(page, 2)).pick, '2.funscript');
  assert.equal(await page.getAttribute(`${T('info-script')} >> nth=1`, 'aria-pressed'), 'true');
  await page.click(T('info-lists'));
  assert.ok(await within(page, T('menu-lists')));
  await page.fill(T('name'), 'Late');
  await page.keyboard.press('Enter');
  await shot(page, 'info');
  await page.click(`${T('info')} .x`);
  assert.equal((await state(page, 2)).lists, undefined);
  await page.click(`${T('info')} button:text-is("Moth & Co")`);
  assert.equal(await page.textContent(`${T('lib-tag-on')}`), 'Moth & Co');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(T('info')).count(), 0);
  assert.ok(await total(page) < 60, 'Esc closed the panel, not the filter');
  await page.context().close();

  // ---- the frames of a local video under the pointer: one video, gone when the pointer leaves ----
  page = await openApp();
  const clip = (await buildFixture()).video;
  await media(page, clip);
  const box = await page.locator(G(3)).boundingBox(), film = `${G(3)} video`;
  await page.mouse.move(box.x + 20, box.y + 60);
  await page.waitForSelector(`${film}.on`);
  const time = () => page.$eval(film, (v) => v.currentTime);
  const early = await time();
  await page.mouse.move(box.x + box.width - 20, box.y + 60, { steps: 12 });
  await page.waitForFunction(([s, t]) => { const v = document.querySelector(s); return !v.seeking && v.currentTime > t + 2; }, [film, early]);
  assert.ok(await page.$eval(film, (v) => v.paused));
  await page.mouse.move(box.x + box.width + 60, box.y + 60);
  await page.waitForFunction(() => !document.querySelector('[data-key="item:3"] video'));
  // a moment in the info panel opens the item there, and that counts as one time played
  await page.focus(G(3));
  await page.keyboard.press('i');
  await page.click(`${T('info-mark')} >> nth=1`);
  await page.waitForFunction(() => { const v = document.querySelector('video.film'); return v?.readyState >= 2 && v.currentTime >= 2; });
  await settled(page);
  assert.deepEqual(await page.evaluate(() => Object.entries(window.fake.saved).filter(([k]) => k.startsWith('video:clip.mp4')).map(([, st]) => st.plays)), [1]);
  await page.context().close();

  // ---- the first launch: the big picture, and its strip as a seek bar ----
  page = await openApp({ kept: {} });
  await page.waitForSelector(T('hero'));
  assert.equal(await page.textContent(T('hero-title')), await page.textContent(`${G(0)} .t`), 'the item played last');
  assert.equal(await page.locator(`${T('recent')} ${T('card')}`).count(), 6, 'and it is not in the row under it again');
  await shot(page, 'hero');
  await page.selectOption(T('hero-script'), '0.funscript');
  assert.equal((await state(page, 0)).pick, '0.funscript');
  await media(page, clip);
  const bar = await page.locator(T('hero-strip')).boundingBox();
  await page.mouse.move(bar.x + bar.width * 0.7, bar.y + bar.height - 10, { steps: 4 });
  await page.waitForSelector(`${T('hero')} video.on`); // the frame there
  await page.mouse.move(5, 400);
  await page.waitForFunction(() => !document.querySelector('[data-testid=hero] video'));
  await page.click(T('hero-over'));
  await page.waitForFunction(() => { const v = document.querySelector('video.film'); return v && !v.paused && v.currentTime > 0.6; });
  await page.keyboard.press('Escape');
  const log = await page.evaluate(() => JSON.parse(localStorage.getItem('pawplayer.watched')));
  assert.ok(Object.values(log.items)[0] >= 500 && Object.keys(log.days).length === 1 && log.since > 0, `the time it played is counted: ${JSON.stringify(log)}`);
  await page.click(T('tab-stats'));
  await page.waitForSelector(T('stats-page'));
  assert.match(await page.textContent(T('stats-total')), /^\d+ s$/);
  // it can be forgotten: one press asks, the next does it
  await page.click(T('stats-clear'));
  assert.equal(await page.textContent(T('stats-clear')), 'Press again to clear');
  await page.click(T('stats-clear'));
  await page.waitForSelector(T('stats-clear'), { state: 'detached' });
  assert.equal(await page.evaluate(() => localStorage.getItem('pawplayer.watched')), null);
  assert.equal(await page.textContent(T('stats-total')), '0 s');
  await page.context().close();

  // ---- the search: typed from anywhere, marked, words that are filters, their list, the chips ----
  page = await openApp();
  await page.keyboard.type('garden');
  assert.deepEqual([await page.inputValue(T('lib-q')), await page.evaluate(() => document.activeElement.dataset.testid)], ['garden', 'lib-q']);
  assert.ok(await page.$$eval(`${T('grid')} mark`, (l) => l.length > 0 && l.every((m) => m.textContent === 'Garden')), 'what matched is marked');
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue(T('lib-q')), '');
  await page.keyboard.type('loop');
  await page.click(`${T('lib-hit')}:has-text("Loop")`);
  assert.deepEqual([await page.textContent(T('lib-tag-on')), await page.inputValue(T('lib-q'))], ['Loop', ''], 'the tag that has the word, by one press');
  const looped = await total(page);
  await page.click(T('lib-q'));
  await page.keyboard.type('artist:ke');
  assert.equal(await page.locator(`${T('lib-offers')} [role=option]`).count(), 1);
  assert.equal(await total(page), looped, 'a word not finished narrows nothing');
  await shot(page, 'offers');
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.locator(T('lib-tag-on')).allTextContents(), ['Loop', 'Kestrel']);
  assert.ok(await total(page) < looped);
  await page.keyboard.type('stars:');
  assert.equal(await page.locator(T('lib-offers')).count(), 0, 'nothing is rated, so no rating is offered');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  assert.deepEqual(await page.locator(T('lib-tag-on')).allTextContents(), ['Loop'], 'Backspace takes the last chip');
  await page.click(T('lib-clear'));
  assert.equal(await total(page), 60);
  await page.keyboard.type('zzz');
  await page.click(T('lib-reset'));
  assert.equal(await total(page), 60);

  // ---- groups: headings that stay at the top, and a way to another group ----
  await page.selectOption(T('lib-group'), 'artist');
  const names = () => page.$$eval(`${T('group')} select`, (l) => l.map((x) => x.value)), groupTop = () => page.evaluate(() => { const at = document.querySelector('.scroll').getBoundingClientRect().top; return [...document.querySelectorAll('[data-testid=group]')].map((g) => [g.querySelector('select').value, g.getBoundingClientRect().top - at]).find(([, y]) => Math.abs(y) < 1)?.[0]; });
  assert.equal((await names())[0], 'Dray');
  assert.equal(await total(page), 60);
  await page.selectOption(`${T('group')} select`, 'Kestrel');
  await page.waitForTimeout(60);
  assert.equal(await groupTop(), 'Kestrel');
  await page.evaluate(() => { document.querySelector('.scroll').scrollTop += 150; });
  await page.waitForTimeout(60);
  assert.equal(await groupTop(), 'Kestrel', 'its heading stays while its cards pass');
  await shot(page, 'groups');
  await page.evaluate(() => { document.querySelector('.scroll').scrollTop = 0; });
  await page.selectOption(T('lib-group'), 'month');
  assert.match((await names())[0], /2025/);
  await page.selectOption(T('lib-group'), '');

  // ---- the list layout: its headings sort ----
  await page.click(T('view-list'));
  assert.equal(await page.locator(`${T('grid')} ${T('card')}`).first().evaluate((c) => c.offsetHeight), 36);
  await page.click(T('col-length'));
  const lengths = () => page.$$eval(`${T('grid')} .length`, (l) => l.map((x) => x.textContent.trim().split(':').reduce((a, b) => a * 60 + +b, 0)));
  const down = await lengths();
  assert.ok(down.every((x, i) => !i || x <= down[i - 1]), 'the longest first');
  await page.click(T('col-length'));
  const up = await lengths();
  assert.ok(up.every((x, i) => !i || x >= up[i - 1]), 'then the shortest');
  await page.focus(`${T('grid')} ${T('card')}`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('5');
  assert.equal(await page.evaluate(() => document.activeElement.querySelector('.stars').textContent.trim()), '5', 'the keys work on a line too');
  await shot(page, 'list');
  await page.reload();
  await page.waitForSelector(T('columns'));
  await page.context().close();

  // ---- lists: made, put in order by a drag and by the keyboard, renamed, kept when empty, deleted, each undone ----
  page = await openApp();
  await page.click(T('tab-lists'));
  await page.click(T('list-new'));
  await page.fill(T('name'), 'Evening');
  await page.keyboard.press('Enter');
  assert.equal(await page.textContent(T('list-name')), 'Evening', 'an empty list opens');
  await page.click(T('tab-home'));
  for (const i of [2, 5, 3, 7]) await page.click(G(i), { modifiers: ['Control'] });
  await page.click(T('sel-list'));
  await page.click(T('list-line'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.focus(G(9));
  await page.keyboard.press('l');
  await page.click(T('list-line'));
  await page.keyboard.press('Escape');
  await page.click(T('tab-lists'));
  await shot(page, 'lists');
  await page.click(T('list'));
  assert.deepEqual(await keys(page, 'grid'), [2, 3, 5, 7, 9], 'what is added goes to the end');
  const a = await page.locator(G(9)).boundingBox(), b = await page.locator(G(3)).boundingBox();
  await page.mouse.move(a.x + 60, a.y + 60);
  await page.mouse.down();
  await page.mouse.move(b.x + 20, b.y + 60, { steps: 8 });
  await page.waitForSelector(T('drop-mark'));
  await shot(page, 'drag');
  await page.mouse.up();
  assert.deepEqual(await keys(page, 'grid'), [2, 9, 3, 5, 7], 'dragged before another');
  await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => window.fake.opened.length), 0, 'the drop opened nothing');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await keys(page, 'grid'), [2, 3, 5, 7, 9]);
  await page.focus(G(3));
  await page.keyboard.press('Alt+ArrowLeft');
  await page.keyboard.press('Alt+ArrowLeft');
  assert.deepEqual([await keys(page, 'grid'), await page.evaluate(() => document.activeElement.dataset.key)], [[3, 2, 5, 7, 9], 'item:3']);
  await shot(page, 'one-list');
  await page.click(T('list-menu'));
  await page.click(T('list-rename'));
  await page.fill(T('name'), 'Night');
  await page.keyboard.press('Enter');
  assert.deepEqual([await page.textContent(T('list-name')), await keys(page, 'grid'), (await state(page, 5)).lists], ['Night', [3, 2, 5, 7, 9], ['Night']]);
  await page.click(T('list-play'));
  await page.waitForFunction(() => window.fake.opened.length === 1);
  assert.deepEqual(await page.evaluate(() => window.fake.opened[0]), ['C:\\Library\\3.paw'], 'Play starts with the first');
  await page.waitForSelector(T('list-head'));
  await page.click(`${T('alert')} button`);
  await page.click(T('list-menu'));
  await page.click(T('list-delete'));
  assert.equal(await page.locator(T('list')).count(), 0);
  assert.equal((await state(page, 5))?.lists, undefined);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await page.$$eval(T('list'), (l) => l.map((x) => x.dataset.name)), ['Night']);
  await page.reload();
  await page.click(T('tab-lists'));
  await page.click(T('list'));
  assert.equal(await page.textContent(T('list-name')), 'Night', 'a list and its order are kept');
  await page.context().close();

  // ---- what is wrong, in one place; a scan that says how far it is ----
  page = await openApp({ odd: true });
  assert.equal(await page.textContent(`${T('tab-problems')} b`), '3', 'an offline folder, a file that cannot be read, a bean for another video');
  await page.click(T('tab-problems'));
  await page.waitForSelector(T('problems'));
  assert.deepEqual(await page.$$eval(T('problem'), (l) => l.map((x) => [x.dataset.id, +x.querySelector('h3 b').textContent])), [['offline', 1], ['error', 1], ['match', 1], ['alone', 3], ['twice', 2], ['bare', 2]]);
  await shot(page, 'problems');
  await page.click(`${T('problem')}[data-id=match] button:text-is("Info")`);
  assert.ok(await page.isVisible(T('info')));
  await page.context().close();
  page = await openApp({ slow: 1500, wait: false });
  await page.waitForFunction(() => /120 of 480/.test(document.querySelector('[data-testid=scan-progress]')?.textContent));
  await shot(page, 'scanning');
  await page.waitForSelector(G(0));
  await page.context().close();

  // ---- the frames of a 20 min video: each is there within a blink, since they are the keyframes ----
  const long = `${OUT}long20.mp4`, half = `${OUT}half.mp4`, ff = (...x) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...x], { windowsHide: true });
  if (!existsSync(long)) {
    ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=30', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-b:v', '1M', '-g', '240', half);
    ff('-stream_loop', '39', '-i', half, '-c', 'copy', '-movflags', '+faststart', long);
  }
  const size = statSync(long).size, files = createServer((q, r) => { // a file by ranges, as the app's own server gives it
    const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ''), from = m ? +m[1] : 0, to = Math.min(size - 1, m?.[2] ? +m[2] : size - 1);
    r.writeHead(m ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'range', 'content-length': to - from + 1, 'content-range': `bytes ${from}-${to}/${size}` });
    if (q.method === 'OPTIONS') { r.end(); return; }
    const st = createReadStream(long, { start: from, end: to });
    r.on('close', () => st.destroy());
    st.pipe(r);
  });
  await new Promise((ok) => files.listen(0, '127.0.0.1', ok));
  page = await openApp();
  await page.evaluate(([size, url]) => Object.assign(window.fake, { file: size, url }), [size, `http://127.0.0.1:${files.address().port}`]);
  const wide = await page.locator(G(3)).boundingBox(), t1 = Date.now();
  await page.mouse.move(wide.x + 20, wide.y + 60);
  await page.waitForSelector(`${G(3)} video.on`);
  const firstFrame = Date.now() - t1, took = await page.evaluate(async ([s, w]) => {
    const card = document.querySelector(s), v = card.querySelector('video'), r = card.getBoundingClientRect(), out = [];
    for (const u of [0.31, 0.52, 0.93, 0.12, 0.74, 0.45, 0.83, 0.22]) {
      const t = performance.now(), there = new Promise((ok) => v.addEventListener('seeked', ok, { once: true }));
      card.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width * u, clientY: r.top + 40, bubbles: true }));
      await there;
      out.push([Math.round(performance.now() - t), Math.abs(v.currentTime / v.duration - u)]);
    }
    return out;
  }, [G(3)]);
  console.log(`frames of a 20 min 720p video under the pointer: the first after ${firstFrame} ms, then ${took.map(([ms]) => ms).join(', ')} ms`);
  assert.ok(took.map(([ms]) => ms).sort((x, y) => x - y)[4] < 60, 'a frame is there at once');
  assert.ok(took.every(([, off]) => off < 0.01), 'and it is the one at that place');
  await page.context().close();
  files.close();


  // ---- 480 px wide, and at every interface size: nothing runs off the side ----
  await Promise.all([[480, 100], [480, 125], [1280, 90], [1280, 125]].map(async ([w, scale]) => {
    const p = await openApp({ w, h: 700, kept: { ...PLAIN, 'pawplayer.prefs': JSON.stringify({ look: { scale } }) } });
    await p.focus(G(0));
    await p.keyboard.press('Control+Enter');
    const fits = async (what, sel) => { await p.waitForSelector(sel); assert.ok(await within(p, sel), `${what} at ${w}, ${scale}%`); };
    await fits('the select bar', T('selected'));
    await p.click(T('sel-list'));
    await fits('the list menu', T('menu-lists'));
    await p.keyboard.press('Escape');
    await p.keyboard.press('Escape');
    await p.click(T('lib-filter'));
    await fits('the filters', T('lib-filters'));
    await p.keyboard.press('Escape');
    await p.click(T('customize'));
    assert.ok(await p.evaluate(() => [...document.querySelectorAll('.bar button, .bar select, [data-testid=arrange] button')].every((b) => b.getBoundingClientRect().right <= innerWidth)), `the bar and the rows at ${w}, ${scale}%`);
    await p.click(T('arrange-done'));
    await p.focus(G(0));
    await p.keyboard.press('i');
    await p.waitForTimeout(250);
    await fits('the info panel', T('info'));
    await p.context().close();
  }));

  // ---- 3000 items, and 10000: only the cards on screen are drawn, and a scroll through them keeps up ----
  for (const n of [3000, 10000]) {
  const t0 = Date.now();
  page = await openApp({ n });
  const opened = Date.now() - t0;
  assert.ok(await count(page) < 80, `${await count(page)} cards drawn`);
  const frames = await page.evaluate(() => new Promise((ok) => {
    const el = document.querySelector('.scroll'), ts = []; let n = 0;
    const step = (t) => { ts.push(t); el.scrollTop += 90; ++n < 150 ? requestAnimationFrame(step) : ok(ts.slice(1).map((x, i) => x - ts[i]).sort((a, b) => a - b)); };
    requestAnimationFrame(step);
  }));
  const ms = (p) => frames[Math.floor(frames.length * p)].toFixed(1);
  const rated = await page.evaluate(async () => { const c = document.querySelector('[data-testid=grid] [data-testid=card]'), t = performance.now(); c.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true })); await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); return performance.now() - t; });
  const typed = await page.evaluate(async () => { const q = document.querySelector('[data-testid=lib-q]'), t = performance.now(); q.value = 'garden'; q.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); return performance.now() - t; });
  console.log(`${n} items: open ${opened} ms, scroll frame median ${ms(0.5)} ms, p95 ${ms(0.95)} ms, worst ${ms(0.999)} ms; a rating ${rated.toFixed(0)} ms, a search ${typed.toFixed(0)} ms`);
  assert.ok(ms(0.5) < 20, 'the scroll keeps up');
  await page.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('library e2e ok');
} finally {
  await browser.close();
  await server.close();
}
