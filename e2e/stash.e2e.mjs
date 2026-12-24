// One headless Playwright pass over Open from Stash, against e2e/fakestash.mjs (never a real Stash): the first connection a
// step at a time, the tagged list and the full one loaded as it is scrolled, searched, narrowed and sorted, a plugin run
// stopped by a new list and by closing the panel, the panel's state and place kept on reopen, the keyboard, a Stash that is down, a scene with two beans played and matched, a scene with
// only a funscript, a server change, a plugin failing on a page, a 23.976 fps scene the browser plays through Stash's
// live MP4 transcode (Stash's length on the strip, a seek by ?start=), and no plugin. Headless only, muted, no GPU.
// Run: npm run build && node e2e/stash.e2e.mjs
import { launch } from './guard.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { buildFixture } from './fixture.mjs';
import { startFakeStash, fakeLibrary, stashPanel, connectStash, pickFilter, still } from './fakestash.mjs';
import { sceneSession, stashClient } from '../src/lib/stash.js';
import { sourcesOf, evaluateSource } from '../src/lib/load.js';
import { positionAt } from '../src/lib/play.js';

const fx = buildFixture();
const lib1 = fakeLibrary(fx);
const fake = await startFakeStash(lib1);
const other = await startFakeStash({ ...fakeLibrary(fx), pluginFiles: {} }); // a second server: the same scene ids, no beans
const server = await preview({ preview: { port: 0, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// the wrong key is refused on purpose, and Chromium logs the 401 as a failed resource
page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && !/status of 401/.test(m.text()) && errors.push(m.text()));

const text = (sel) => page.textContent(sel);
// title, length, beans of each picture
const rows = () => page.$$eval('[data-testid=stash-scenes] button', (l) => l.map((b) => ['.t1', '.len', '.b'].map((c) => b.querySelector(c).textContent).join(' ')));
const total = (n) => page.waitForFunction((n) => document.querySelector('[data-testid=stash-count]')?.textContent === n, n);
const asked = () => page.waitForFunction(() => ![...document.querySelectorAll('[data-testid=stash-scenes] .b')].some((b) => b.textContent === '…'));
const tagged = (on) => page.click(`[data-testid=${on ? 'stash-tagged' : 'stash-all'}]`);
const search = async (q, tag = false) => { await tagged(tag); await page.fill('[data-testid=stash-q]', q); await page.press('[data-testid=stash-q]', 'Enter'); };
const close = () => page.click('[data-testid=stash-close]');
const runs = (f, mode) => f.requests.filter((r) => r.body?.variables?.args?.mode === mode);
const out = (name) => new URL(`./.out/${name}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const waitFor = async (ok, what) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(ok(), what); };
const at = async (sec) => {
  await page.evaluate((s) => new Promise((ok) => { const v = document.querySelector('video'); v.onseeked = ok; v.currentTime = s; }), sec);
  await page.waitForTimeout(150);
  return Number(await page.getAttribute('[data-testid=marker]', 'data-pos'));
};

try {
  await page.goto(server.resolvedUrls.local[0]);
  await stashPanel(page);

  // the first connection, a step at a time: what is wrong is said at the step that found it, and nothing is kept until it works
  const step = (n) => page.locator('[data-testid=stash-test] li').nth(n);
  const connect = async (url, key) => { await page.fill('#stash-url', url); await page.fill('#stash-key', key); await page.click('[data-testid=stash-connect]'); await page.waitForSelector('[data-testid=stash-test] .bad, [data-testid=stash-scenes]'); };
  await connect('http://127.0.0.1:1', '');
  assert.match(await step(0).textContent(), /Nothing answers at http:\/\/127\.0\.0\.1:1\. Check that Stash is running/);
  await connect(server.resolvedUrls.local[0], '');
  await page.waitForFunction(() => /is not Stash/.test(document.querySelector('[data-testid=stash-test] .bad')?.textContent));
  const asks0 = fake.requests.length;
  await connect(`${fake.url}/scenes?sortby=date&apikey=never-kept`, '');
  await page.waitForFunction(() => /has a password, so it needs its API key/.test(document.querySelector('[data-testid=stash-test] .bad')?.textContent));
  assert.equal(await page.inputValue('#stash-url'), fake.url, 'the address is cut to the server');
  assert.ok(fake.requests.slice(asks0).every((q) => !q.headers.apikey && !q.query.apikey), 'no key is sent while there is none');
  await connect(fake.url, 'wrong');
  await page.waitForFunction(() => /refused the API key/.test(document.querySelector('[data-testid=stash-test] .bad')?.textContent));
  assert.equal(await page.evaluate(() => localStorage.getItem('pawplayer.stash')), null, 'a connection that does not work is not kept');
  await page.screenshot({ path: out('stash-first.png') });
  await page.fill('#stash-key', 'test-key');
  await page.press('#stash-key', 'Enter');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=stash-scenes] button').length === 3);
  await page.waitForFunction(() => /v0\.32\.1/.test(document.querySelector('[data-testid=stash-conn]').textContent));
  assert.ok(!(await page.content()).includes('test-key</') && (await page.getAttribute('#stash-key', 'type').catch(() => 'password')) === 'password');
  // every scene learns whether it has a bean from one plugin run for the page
  await asked();
  assert.deepEqual(await rows(), ['Fixture clip 0:04 2 beans', 'Funscript only 0:04 no bean', 'Nothing here 0:04 no bean']);
  assert.deepEqual(runs(fake, 'has').at(-1).body.variables.args.scene_ids, ['1', '2', '3']);
  assert.equal(runs(fake, 'bean').length, 0, 'the list never asks for whole beans');
  await page.screenshot({ path: out('stash-list.png') });
  // the connection again: what works is looked at as it opens; Esc closes it, then the panel
  await page.click('[data-testid=stash-conn]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=stash-test] .ok').length === 4);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-testid=stash-test]').count(), 0);
  assert.ok(await page.evaluate(() => document.activeElement?.dataset.testid === 'stash-conn'), 'the focus is back on its button');

  // all scenes: the next page comes as the end does. A slow plugin run is stopped by another list, and when the panel closes
  fake.hasDelay = 1500;
  await page.setViewportSize({ width: 1280, height: 500 });
  await tagged(false);
  await total('30 scenes');
  assert.equal((await rows()).length, 25, 'one page, until the end is near');
  await search('filler');
  await total('26 scenes');
  await waitFor(() => fake.stopped > 0, 'the run of the list before is stopped');
  await page.waitForTimeout(400);
  const stops = fake.stopped;
  await close();
  await waitFor(() => fake.stopped === stops + 1, 'closing stops the run');
  fake.hasDelay = 0;
  await stashPanel(page);
  assert.equal(await page.inputValue('[data-testid=stash-q]'), 'filler', 'the search is kept');
  await search('');
  await total('30 scenes');
  await asked();
  // the arrows go from picture to picture and scroll the rest in; the place and the focus are there after closing
  await page.press('[data-testid=stash-q]', 'ArrowDown');
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=stash-scenes] button').length === 30);
  await page.evaluate(() => { document.querySelector('.scroll1').scrollTop = 1e6; });
  await page.waitForTimeout(150);
  const at0 = await page.evaluate(() => document.querySelector('.scroll1').scrollTop);
  assert.ok(at0 > 300);
  // the plugin fails on Filler 26, so that run fails and its scenes are ?; the counts from the page before stay
  await asked();
  assert.deepEqual((await rows()).slice(25), ['Filler 26 0:04 ?', 'Film at 23.976 fps 0:04 ?', 'Fixture clip 0:04 2 beans', 'Funscript only 0:04 no bean', 'Nothing here 0:04 no bean']);
  assert.match(await text('[data-testid=stash-plugin]'), /marked \? may or may not have a bean: Traceback .*KeyError: files/);
  const asks1 = fake.requests.length;
  await close();
  await stashPanel(page);
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => document.querySelector('.scroll1').scrollTop), at0, 'reopened at the same place');
  assert.deepEqual(fake.requests.slice(asks1).filter((q) => /findScenes\(filter: \$filter, scene_filter: \$scene_filter\) { count/.test(q.body?.query)), [], 'and the list is not asked for again');
  await page.setViewportSize({ width: 1280, height: 1000 });

  // sorted and narrowed by Stash: the length, a performer by name, only those with a funscript; each filter has its way out
  await page.selectOption('[data-testid=stash-sort]', 'duration');
  await page.waitForFunction(() => document.querySelector('[data-testid=stash-dir]').getAttribute('aria-label').includes('highest'));
  const sent = () => fake.requests.filter((q) => /query Scenes/.test(q.body?.query)).at(-1).body.variables;
  await waitFor(() => sent().filter.sort === 'duration' && sent().filter.direction === 'DESC', 'the longest first');
  await page.click('[data-testid=stash-dir]');
  await waitFor(() => sent().filter.direction === 'ASC', 'the other way round');
  await page.selectOption('[data-testid=stash-sort]', 'random');
  await waitFor(() => /^random_\d+$/.test(sent().filter.sort), 'a random order has a seed, so its pages fit together');
  await page.selectOption('[data-testid=stash-sort]', 'title');
  await page.click('[data-testid=stash-filter]');
  await page.fill('[data-testid=stash-performer-in]', 'fix');
  await page.click('[data-testid=stash-performer-hits] li');
  await total('1 scene');
  await page.check('[data-testid=stash-scripted]');
  await waitFor(() => sent().scene_filter.interactive === true && sent().scene_filter.performers?.value.length === 1, 'both filters go to Stash');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-testid=stash-filters]').count(), 0, 'Esc closes the filters alone');
  assert.deepEqual(await page.locator('[data-testid=stash-on]').allTextContents(), ['Fixture Fox', 'Has a funscript']);
  await page.click('[data-testid=stash-on] >> nth=0 >> button');
  await page.click('[data-testid=stash-on] >> button');
  await total('30 scenes');
  await page.fill('[data-testid=stash-q]', 'nothing like this');
  await total('0 scenes');
  await page.click('text=Clear the search');
  await total('30 scenes');

  // Stash goes away: said over the list, with a way to try again
  fake.down = true;
  await page.click('[data-testid=stash-reload]');
  await page.waitForSelector('[data-testid=stash-error]');
  assert.match(await text('[data-testid=stash-error]'), /Stash cannot be reached at/);
  assert.equal(await page.getAttribute('[data-testid=stash-conn]', 'data-state'), 'bad');
  fake.down = false;
  await page.click('[data-testid=stash-retry]');
  await page.waitForSelector('[data-testid=stash-error]', { state: 'detached' });
  await total('30 scenes');
  errors.length = 0; // the dropped connections, which Chromium logs
  await tagged(true);
  await total('3 scenes');

  // another server with the same scene ids: the first one's beans are not shown or loaded for it
  await connectStash(page, other.url);
  await page.waitForFunction(() => document.querySelector('[data-testid=stash-scenes] .b')?.textContent === 'no bean');
  await asked();
  assert.deepEqual(await rows(), ['Fixture clip 0:04 no bean', 'Funscript only 0:04 no bean', 'Nothing here 0:04 no bean']);
  await page.click('[data-testid=stash-scenes] button >> text=Fixture clip');
  await page.waitForFunction(() => document.querySelector('[data-testid=scripts] [aria-pressed=true]')?.dataset.name === 'clip.funscript');
  assert.match(await text('[data-testid=status]'), /Stash has no bean for this scene\./);
  for (let i = 0; i < 50 && !other.requests.some((r) => r.path === '/scene/1/stream'); i++) await page.waitForTimeout(50);
  assert.ok(other.requests.some((r) => r.path === '/scene/1/stream'));
  await stashPanel(page);
  await connectStash(page, fake.url);
  await page.waitForFunction(() => document.querySelector('[data-testid=stash-scenes] .b')?.textContent === '2 beans');

  // a scene with two beans: its stream plays, the beans are the Script list, matched against Stash's file
  await page.click('[data-testid=stash-scenes] button >> text=Fixture clip');
  await page.waitForFunction((u) => document.querySelector('video.film').src === u, `${fake.url}/scene/1/stream?apikey=test-key`); // the last one plays on beside the list
  await still(page);
  assert.ok(fake.requests.some((r) => r.path === '/scene/1/stream' && r.query.apikey === 'test-key'), 'the stream is asked for with ?apikey=');
  assert.deepEqual(await page.$$eval('[data-testid=scripts] button', (bs) => bs.map((b) => b.dataset.name)), ['clip.bean', 'clip.nohash.bean']);
  await page.click('[data-testid=panel]'); // the theatre layout opens with the side panel closed
  assert.match(await text('[data-testid=match]'), /matches by length and frame rate \(confidence 0\.7\)/);
  assert.match(await text('[data-testid=status]'), /Fixture clip · playing clip\.bean/);
  const meta = await text('aside');
  assert.match(meta, /Stash scene/);
  assert.match(meta, /clip\.mp4/);
  assert.match(meta, /29\.97 fps \(30000\/1001\)/);
  assert.match(meta, /coarse, confidence 0\.7/);
  assert.match(meta, /fixture cut/);

  // the marker and the presets work as for a local file
  const c = stashClient({ url: fake.url, apiKey: 'test-key' });
  const s = await sceneSession(c, (await c.scenes()).scenes[0]);
  const want = (ms, o = [{}]) => positionAt(evaluateSource(sourcesOf(s)[0], o).channels, 'stroke', ms);
  const a = await at(0.25), b = await at(1.5);
  assert.notEqual(a, b, 'the marker moves when the video seeks');
  assert.equal(a, want(250));
  assert.equal(b, want(1500));
  await at(1.25);
  await page.selectOption('#preset0', 'wild');
  await page.waitForTimeout(200);
  assert.equal(Number(await page.getAttribute('[data-testid=marker]', 'data-pos')), want(1250, [{ preset: 'wild' }]));
  await page.click('[data-testid=scripts] [data-name="clip.nohash.bean"]');
  await page.waitForFunction(() => /confidence 0\.5/.test(document.querySelector('[data-testid=match]')?.textContent));
  await page.mouse.move(0, 0);
  await page.screenshot({ path: out('stash-scene.png'), fullPage: true });

  // a scene with no bean: said, and its funscript from Stash plays
  await stashPanel(page);
  await page.click('[data-testid=stash-scenes] button >> text=Funscript only');
  await page.waitForFunction(() => document.querySelector('[data-testid=scripts] [aria-pressed=true]')?.dataset.name === 'other.funscript');
  assert.match(await text('[data-testid=status]'), /Stash has no bean for this scene\. Playing the scene's funscript from Stash\./);

  // a 23.976 fps scene (Stash says 23.98) the browser cannot decode: Stash's MP4 transcode plays, and the bean matches
  await stashPanel(page);
  await search('film');
  await total('1 scene');
  await asked();
  await page.click('[data-testid=stash-scenes] button >> text=Film at 23.976 fps');
  await page.waitForFunction(() => /stream\.mp4/.test(document.querySelector('video')?.getAttribute('src')) && document.querySelector('video').readyState >= 2);
  assert.equal(await page.getAttribute('video', 'src'), `${fake.url}/scene/127/stream.mp4?apikey=test-key`);
  assert.ok(fake.requests.some((r) => r.path === '/scene/127/stream'), 'the file itself is tried first');
  assert.equal(await text('[data-testid=match]'), 'The video matches by length and frame rate (confidence 0.5). Stash keeps no SHA-256 of a file.');
  assert.match(await text('aside'), /23\.976 fps \(24000\/1001\)/);
  assert.doesNotMatch(await text('[data-testid=status]'), /cannot play/);
  assert.match(await text('[data-testid=status]'), /cannot decode the file, so Stash's MP4 transcode plays instead\./);
  // the live transcode: the element knows only the fragments so far, the strip and sections use Stash's 4004 ms
  const elementMs = await page.evaluate(() => document.querySelector('video').duration * 1000);
  assert.ok(!(Math.abs(elementMs - 4004) < 100), `the fake transcode has no full length (${elementMs} ms)`);
  assert.equal(await page.getAttribute('[data-testid=strip]', 'data-dur'), '4004');
  // a frame step never asks Stash for a new transcode; this one has no seekable range at all, so it stays put
  await page.evaluate(() => { document.activeElement?.blur(); document.querySelector('video').pause(); });
  const asks = fake.requests.length, c0 = await page.evaluate(() => document.querySelector('video').currentTime);
  await page.keyboard.press('.');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.querySelector('video').currentTime), c0);
  assert.equal(await page.getAttribute('video', 'src'), `${fake.url}/scene/127/stream.mp4?apikey=test-key`);
  assert.deepEqual(fake.requests.slice(asks).filter((r) => r.path.startsWith('/scene/')), []);
  assert.match(await page.getAttribute('.secs .climax', 'style'), /left: 74\.9\d*%/, 'climax at 3000 of 4004 ms');
  // a strip click seeks by a new transcode from Stash's ?start=, and the clock counts from there
  const box = await page.locator('[data-testid=strip]').boundingBox();
  await page.mouse.click(box.x + box.width * 0.75, box.y + 4);
  await page.waitForFunction(() => /start=/.test(document.querySelector('video').getAttribute('src')) && document.querySelector('video').readyState >= 2);
  const start = Number(new URL(await page.getAttribute('video', 'src')).searchParams.get('start'));
  assert.ok(start > 2.9 && start < 3.1, `start=${start}`);
  assert.ok(fake.requests.some((r) => r.path === '/scene/127/stream.mp4' && r.query.start === String(start) && r.query.apikey === 'test-key'));
  assert.equal(await page.evaluate(() => document.querySelector('video').currentTime), 0, 'the new transcode starts at 0');
  assert.equal(Number(await page.getAttribute('[data-testid=marker]', 'data-pos')), want(Math.round(start * 1000)), 'the marker is at the film time');
  assert.match(await page.getAttribute('[data-testid=head]', 'style'), /left: 7[45](\.\d+)?%/);
  // the panel kept its search and switch: no new list load, and no plugin run for counts it has
  const before = fake.requests.length;
  await stashPanel(page);
  assert.equal(await page.inputValue('[data-testid=stash-q]'), 'film');
  assert.equal(await page.getAttribute('[data-testid=stash-tagged]', 'aria-pressed'), 'false');
  assert.deepEqual(await rows(), ['Film at 23.976 fps 0:04 1 bean']);
  await page.waitForTimeout(200);
  assert.equal(fake.requests.length, before, 'reopening asks Stash nothing');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('[data-testid=stash]'), false, 'Esc closes the panel');
  // neither the file nor the transcode decodes: said. This is on the second server, because Chromium's media cache would
  // replay the first server's bodies for the same URLs.
  other.transcode = false;
  await stashPanel(page);
  await connectStash(page, other.url);
  await search('film');
  await total('1 scene');
  await page.click('[data-testid=stash-scenes] button >> text=Film at 23.976 fps');
  await page.waitForFunction(() => /cannot play/.test(document.querySelector('[data-testid=status]')?.textContent));
  assert.match(await text('[data-testid=status]'), /The browser cannot play Film at 23\.976 fps, neither the file nor Stash's MP4 transcode\./);
  assert.deepEqual(other.requests.filter((r) => r.path.startsWith('/scene/127/stream')).map((r) => r.path), ['/scene/127/stream', '/scene/127/stream.mp4']);

  // no plugin: the connection and the list say so, and the scene still plays its funscript
  fake.plugin = false;
  await stashPanel(page);
  await search('', true); // the panel kept the film search and All scenes
  await page.click('[data-testid=stash-conn]');
  await page.fill('#stash-url', fake.url);
  await page.click('[data-testid=stash-connect]');
  await page.waitForFunction(() => /The Paw plugin does not answer/.test(document.querySelector('[data-testid=stash-test] .warn')?.textContent));
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid=stash-plugin]');
  assert.match(await text('[data-testid=stash-plugin]'), /did not answer.*internal system error/);
  // the list loads again after the test of the address, so its marks are waited for
  await page.waitForFunction(() => { const b = [...document.querySelectorAll('[data-testid=stash-scenes] .b')]; return b.length && b.every((x) => x.textContent === '?'); });
  await page.click('[data-testid=stash-scenes] button >> text=Fixture clip');
  await page.waitForFunction(() => document.querySelector('[data-testid=scripts] [aria-pressed=true]')?.dataset.name === 'clip.funscript');
  assert.match(await text('[data-testid=status]'), /The Paw plugin in Stash did not answer: internal system error\. Check that it is installed and enabled\./);

  // the URL and key are remembered across a reload
  await page.reload();
  await stashPanel(page);
  await page.click('[data-testid=stash-conn]');
  assert.equal(await page.inputValue('#stash-url'), fake.url);
  assert.equal(await page.inputValue('#stash-key'), 'test-key');

  // the library: a Stash card shows the studio as the artist and its tags but Paw; a right-click on it opens the app's own
  // menu, and anywhere off a card nothing (the browser's menu is kept off)
  await page.keyboard.press('Escape');
  await close();
  const sc = `[data-testid=grid] [data-key="stash:${fake.url}/1"]`;
  await page.waitForSelector(sc);
  assert.match(await text(`${sc} [data-testid=card-facts]`), /^Fixture Studio · /);
  assert.equal(await text(`${sc} [data-testid=card-tags]`), 'Test pattern');
  await page.click(sc, { button: 'right' });
  assert.deepEqual(await page.locator('[data-testid=card-menu] .item > :first-child').allTextContents(), ['Play', 'Info', 'Mark as watched', 'Remove from Continue', 'Add to favourites', 'Add to list…', 'Edit tags…', 'Select']);
  await page.screenshot({ path: out('stash-menu.png') });
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid=card-menu]', { state: 'detached' });
  const offCard = await page.evaluate(() => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); document.querySelector('[data-testid=library] h1').dispatchEvent(e); return e.defaultPrevented; });
  assert.ok(offCard, 'the browser menu is kept off');
  await page.click('[data-testid=library] h1', { button: 'right' });
  assert.equal(await page.locator('[data-testid=card-menu]').count(), 0, 'off a card, no menu');
  // the tag filter
  await pickFilter(page, 'lib-tag', 'Test pattern');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 1);
  await page.click('[data-testid=lib-tag-on] button');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 3);

  // Edit tags on a scene with no pack: what changes in Stash is listed before Save, nothing is sent before it, and what
  // Stash has no tag, studio or performer for is left out unless Create missing is ticked
  await page.click(sc, { button: 'right' });
  await page.click('[data-testid=menu-tags]');
  await page.waitForSelector('[data-testid=edit-tags-in]');
  assert.deepEqual(await page.locator('[data-testid=edit-tags] [data-testid=edit-chip]').allTextContents(), ['Paw', 'Test pattern']);
  assert.equal(await page.inputValue('[data-testid=edit-artist-in]'), 'Fixture Studio');
  await page.fill('[data-testid=edit-tags-in]', 'Brand new');
  await page.press('[data-testid=edit-tags-in]', 'Enter');
  await page.fill('[data-testid=edit-tags-in]', 'brand NEW');
  await page.press('[data-testid=edit-tags-in]', 'Enter');
  assert.match(await text('[data-testid=edit-tags-error]'), /Brand new is already there/);
  await page.click('[data-testid=edit-tags] button[aria-label="Remove Test pattern"]');
  await page.fill('[data-testid=edit-artist-in]', 'New Studio');
  await page.fill('[data-testid=edit-characters-in]', 'Second Fox,');
  await page.waitForFunction(() => /tag Brand new, studio New Studio, performer Second Fox/.test(document.querySelector('[data-testid=edit-stash-missing]')?.textContent));
  const diff = await text('[data-testid=edit-stash-diff]');
  for (const line of ['Tags added: Brand new', 'Tags removed: Test pattern', 'Studio: New Studio, was Fixture Studio', 'Performers added: Second Fox']) assert.ok(diff.includes(line), `${line} in: ${diff}`);
  assert.deepEqual(fake.mutations, [], 'nothing is sent before Save');
  await page.click('[data-testid=edit-save]');
  await page.waitForFunction(() => /Stash updated\. Left out/.test(document.querySelector('[data-testid=edit-note]')?.textContent));
  assert.deepEqual(fake.mutations, [{ op: 'sceneUpdate', input: { id: '1', tag_ids: ['7'] } }], 'only the tags, without the one Stash lacks');
  // with Create missing ticked: the tag, studio and performer are made, then one sceneUpdate
  fake.mutations.length = 0;
  await page.waitForSelector('[data-testid=edit-stash-create]');
  await page.check('[data-testid=edit-stash-create]');
  await page.click('[data-testid=edit-save]');
  await page.waitForFunction(() => /^Stash updated\.\s*$/.test(document.querySelector('[data-testid=edit-note]')?.textContent));
  assert.deepEqual(fake.mutations.map((m) => m.op), ['tagCreate', 'studioCreate', 'performerCreate', 'sceneUpdate']);
  assert.deepEqual(Object.keys(fake.mutations[3].input), ['id', 'tag_ids', 'studio_id', 'performer_ids']);
  const s1 = lib1.scenes.find((x) => x.id === '1');
  assert.deepEqual([s1.tags, s1.studio, s1.performers], [['Paw', 'Brand new'], 'New Studio', ['Fixture Fox', 'Second Fox']]);
  assert.equal(await page.isDisabled('[data-testid=edit-save]'), true, 'Stash has it all now');
  // only the edits made here are sent: one performer chip removed sends performer_ids without it, and nothing else
  fake.mutations.length = 0;
  await page.click('[data-testid=edit-characters] button[aria-label="Remove Second Fox"]');
  await page.waitForFunction(() => /Performers removed: Second Fox/.test(document.querySelector('[data-testid=edit-stash-diff]')?.textContent));
  assert.ok(!/Tags|Studio/.test(await text('[data-testid=edit-stash-diff] ul')), 'the earlier edits are in Stash, so only this one is listed');
  await page.click('[data-testid=edit-save]');
  await page.waitForFunction(() => /^Stash updated\.\s*$/.test(document.querySelector('[data-testid=edit-note]')?.textContent));
  assert.deepEqual(fake.mutations.map((m) => [m.op, Object.keys(m.input)]), [['sceneUpdate', ['id', 'performer_ids']]]);
  assert.deepEqual([s1.tags, s1.studio, s1.performers], [['Paw', 'Brand new'], 'New Studio', ['Fixture Fox']]);
  await page.click('[data-testid=edit-close]');
  await page.waitForSelector('[data-testid=library]');

  assert.deepEqual(errors, [], 'no console errors');
  console.log('stash e2e ok: marker', a, '->', b, '; screenshots e2e/.out/stash-list.png, e2e/.out/stash-scene.png');
} finally {
  await browser.close();
  await new Promise((ok) => server.httpServer.close(ok));
  await fake.close();
  await other.close();
}
