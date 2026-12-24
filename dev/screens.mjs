// dev/screens.mjs -- a picture of every screen of the release app, and the times that say how it feels, on the demo
// libraries (dev/demo-library.mjs) with fakes for Stash and Intiface. Hidden window, muted, a new index each time.
//
//   tauri build && node dev/screens.mjs [shots] [times]      both without a word; docs/dev-rig.md has the line for the rig
//
// -> e2e/.out/screens/<width>x<height>/<nn>-<name>.png and e2e/.out/screens/times.json
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { constants, cpus, setPriority } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from '../e2e/shell.mjs';
import { startFakeStash } from '../e2e/fakestash.mjs';
import { fakeIntiface, STROKER } from '../e2e/fakeintiface.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const OUT = here('../e2e/.out/screens'), DEMO = here('../e2e/.out/demo/library'), SCALE = here('../e2e/.out/demo/scale-3000');
const make = (...a) => execFileSync(process.execPath, [here('./demo-library.mjs'), ...a], { stdio: 'inherit', windowsHide: true });
const wants = (w) => process.argv.length < 3 || process.argv.includes(w);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let made = 0;
/** A new index folder that lists `folders`. */
function index(...folders) {
  const d = join(OUT, `data${++made}`);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  if (folders.length) writeFileSync(join(d, 'index.json'), JSON.stringify({ folders }));
  return d;
}
const cardOf = (page, title) => page.locator('[data-testid=grid] [data-testid=card]', { has: page.locator('.t', { hasText: new RegExp(`^${title}`) }) }).first();
/** The card of a title, found by a search: the grid draws only the rows on screen. */
async function find(page, title) {
  await page.fill('[data-testid=lib-q]', title);
  await cardOf(page, title).waitFor();
  return cardOf(page, title);
}
/** Waits until every card on screen that has a video shows its frame (the broken one never does), at most ms. */
const framed = (page, ms = 60000) => page.waitForFunction(() => {
  const on = [...document.querySelectorAll('[data-testid=grid] [data-testid=card]')].filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && !c.querySelector('.tag') && !/Old Broadcast/.test(c.textContent); });
  return on.length && on.every((c) => c.querySelector('img.on'));
}, null, { timeout: ms }).then(() => sleep(500), () => console.log('some cards have no frame yet'));

const stats = (l) => { const s = [...l].sort((a, b) => a - b), q = (p) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] * 10) / 10; return { n: s.length, median: q(0.5), p95: q(0.95), max: q(1) }; };

make(DEMO);
mkdirSync(OUT, { recursive: true });
if (wants('shots')) for (const size of [[1600, 1000], [1280, 720]]) await shots(...size);
if (wants('times')) await times();

async function shots(width, height) {
  const dir = join(OUT, `${width}x${height}`), size = { width, height };
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let n = 0;
  const shot = async (page, name) => { await page.screenshot({ path: join(dir, `${String(++n).padStart(2, '0')}-${name}.png`) }); console.log(`${width}x${height} ${name}`); };
  const problem = [];
  /** One start of the app, ended whatever happens; a step that fails is said and the others go on. */
  const app = async (what, args, data, f, env) => {
    const a = await start(args, size, data, env);
    try { await f(a.page); } catch (e) { problem.push(`${what}: ${e.message.split('\n')[0]}`); await shot(a.page, `FAILED-${what}`).catch(() => {}); }
    if (a.errors.length) console.log(`${what}: the page logged ${a.errors.join(' | ')}`);
    await a.stop();
  };
  const ready = (p) => p.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 20000 });
  const park = (p) => p.mouse.move(2, height - 2);
  const seek = async (p, s) => { await p.evaluate((x) => new Promise((ok) => { const v = document.querySelector('video'); v.onseeked = ok; v.currentTime = x; }), s); await sleep(250); };

  await app('first-run', [], index(), async (p) => { await sleep(800); await shot(p, 'first-run'); });

  const data = index(DEMO), lib = [];
  await app('library', lib, data, async (p) => {
    await p.waitForSelector('[data-testid=grid] [data-testid=card]');
    await shot(p, 'library-just-opened');
    await framed(p);
    await park(p);
    await shot(p, 'library');
    await p.mouse.move(width / 2, height / 2);
    await p.mouse.wheel(0, 900);
    await framed(p);
    await shot(p, 'library-scrolled');
    await p.fill('[data-testid=lib-q]', 'lantern');
    await framed(p);
    await shot(p, 'search');
    await p.fill('[data-testid=lib-q]', '');
    await p.selectOption('[data-testid=lib-tag]', 'Warm');
    await p.selectOption('[data-testid=lib-sort]', 'speed');
    await framed(p);
    await shot(p, 'filter-by-tag-sorted-by-speed');
    await p.fill('[data-testid=lib-q]', 'zzz');
    await sleep(300);
    await shot(p, 'search-nothing-found');
    await p.fill('[data-testid=lib-q]', '');
    await p.click('[data-testid=lib-tag-on] button');
    await p.selectOption('[data-testid=lib-sort]', 'added');
    await p.evaluate(() => document.querySelector('.scroll').scrollTo(0, 0));
    await framed(p);
    await cardOf(p, 'Ember Field').click({ button: 'right' });
    await sleep(200);
    await shot(p, 'card-menu');
    await p.keyboard.press('Escape');

    // a card opened: half a second and three seconds after the click, nothing else pressed
    const t = Date.now();
    await cardOf(p, 'Ember Field').click();
    await sleep(Math.max(0, 500 - (Date.now() - t)));
    await shot(p, 'card-opened-after-0.5s');
    await sleep(Math.max(0, 3000 - (Date.now() - t)));
    await park(p);
    await shot(p, 'card-opened-after-3s');
    console.log(`3 s after the click the video is ${await p.evaluate(() => { const v = document.querySelector('video'); return `${v.paused ? 'paused' : 'playing'} at ${v.currentTime} s, ${v.muted ? 'muted' : 'with sound'}`; })}`);
    await p.keyboard.press('Escape');

    await (await find(p, 'Ten Minute Horizon')).click();
    await ready(p);
    await seek(p, 262);
    await p.keyboard.press(' ');
    await sleep(1500);
    await park(p);
    await shot(p, 'player-panel-closed-playing');
    await p.keyboard.press('i');
    await sleep(500);
    await shot(p, 'player-panel-open-playing');
    await p.keyboard.press('i');
    await p.mouse.move(width / 2, height / 3);
    await sleep(400);
    await shot(p, 'player-pointer-over-video');
    await p.keyboard.press('f');
    await p.waitForFunction(() => document.fullscreenElement);
    await park(p);
    await sleep(4000);
    await shot(p, 'fullscreen-playing');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.fullscreenElement);
    await p.keyboard.press(' ');
    await p.keyboard.press('Escape');

    await (await find(p, 'Halcyon Loop')).click();
    await ready(p);
    await seek(p, 1.5);
    await park(p);
    await shot(p, 'vertical-video');
    await p.keyboard.press('Escape');
    await (await find(p, 'Marble Weather')).click();
    await ready(p);
    await seek(p, 1.5);
    await park(p);
    await shot(p, 'player-16x9-paused');
    await p.keyboard.press('Escape');
    await (await find(p, 'Driftwood Choir')).click();
    await sleep(800);
    await shot(p, 'script-with-no-video');
    await p.keyboard.press('Escape');
    await p.fill('[data-testid=lib-q]', '');
    await framed(p);
    await shot(p, 'library-with-recent-row');

    await p.fill('[data-testid=lib-q]', 'Old Broadcast');
    await sleep(300);
    await shot(p, 'undecodable-card');
    await (await find(p, 'Old Broadcast')).click();
    await sleep(2500);
    await shot(p, 'undecodable-file');
    await p.keyboard.press('Escape');

    // a file that went away after the scan
    const gone = join(DEMO, 'Loose/Velvet Static.mp4');
    await find(p, 'Velvet Static');
    await sleep(1500);
    renameSync(gone, gone + '.away');
    try { await (await find(p, 'Velvet Static')).click(); await sleep(2000); await shot(p, 'missing-file'); } finally { renameSync(gone + '.away', gone); }
  });

  const ifc = await fakeIntiface();
  await app('device', [], data, async (p) => {
    await p.waitForSelector('[data-testid=grid] [data-testid=card]');
    await framed(p);
    await p.keyboard.press('d');
    await p.waitForSelector('[data-testid=device-panel]');
    await sleep(300);
    await shot(p, 'device-panel-off');
    try {
      ifc.reply.StartScanning = (b) => { setTimeout(() => ifc.send({ DeviceAdded: STROKER }), 50); return { Ok: { Id: b.Id } }; };
      await p.selectOption('#bridge', 'intiface');
      await p.fill('[data-testid=device-url]', ifc.url);
      await p.press('[data-testid=device-url]', 'Enter');
      await p.waitForSelector('[data-testid=device-list] [aria-selected=true]');
      await (await find(p, 'Ten Minute Horizon')).click();
      await ready(p);
      await p.check('[data-testid=device-on]');
      await seek(p, 200);
      await p.evaluate(() => document.querySelector('video').play());
      await sleep(2500);
      await shot(p, 'device-connected-playing');
      await p.keyboard.press('Pause');
      await sleep(400);
      await shot(p, 'device-after-stop-all');
    } finally { await ifc.close(); }
  }, { PAWPLAYER_DEVICE: ifc.url });

  // thirty scenes, eight of them tagged Paw, the plugin's beans on five
  const mp4 = readFileSync(join(DEMO, '../demo-video/Slow Orbit.mp4')), names = ['Copper Tide', 'Lantern Season', 'Paper Aurora', 'Night Ferry', 'Ember Field', 'Marble Weather', 'Quiet Engine', 'Harbour Lights', 'Fern and Wire', 'Winter Arcade'];
  const scenes = Array.from({ length: 30 }, (_, i) => ({ id: String(i + 1), title: names[i % 10] + (i < 10 ? '' : `, part ${1 + Math.floor(i / 10)}`), tags: i < 8 ? ['Paw', 'Ambient'] : ['Ambient'], studio: 'Studio Perigee', performers: ['Rook'], interactive: i % 3 === 0, files: [{ basename: `${names[i % 10]}.mp4`, duration: 60 + i * 37, frame_rate: 30, size: mp4.length + i }] }));
  const bean = readFileSync(join(DEMO, 'Scripts', 'Undertow.bean'), 'utf8');
  const fake = await startFakeStash({ scenes, video: mp4, pluginFiles: Object.fromEntries([1, 2, 4, 5, 7].map((id) => [id, [{ name: 'scene.bean', kind: 'bean', doc: JSON.parse(bean) }]])) });
  await app('stash', [], index(), async (p) => {
    await p.click('[data-testid=stash-open]');
    await sleep(300);
    await shot(p, 'stash-not-connected');
    await p.fill('#stash-url', fake.url);
    await p.fill('#stash-key', 'test-key');
    await p.click('[data-testid=stash-connect]');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=stash-scenes] .b.ok').length === 5);
    await shot(p, 'stash-tagged');
    await p.click('[data-testid=stash-all]');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=stash-scenes] button').length >= 25);
    await sleep(500);
    await shot(p, 'stash-all-scenes');
  });
  await fake.close();

  await app('editor', [], data, async (p) => {
    await p.waitForSelector('[data-testid=grid] [data-testid=card]');
    await framed(p);
    await (await find(p, 'Slow Orbit')).click({ button: 'right' });
    await p.click('[data-testid=menu-edit]');
    await p.waitForSelector('[data-testid=edit-bean]');
    await sleep(1000);
    await shot(p, 'pack-editor');
    await p.fill('[data-testid=edit-title]', 'Slow Orbit, remade');
    await p.evaluate(() => { document.activeElement.blur(); const s = [...document.querySelectorAll('[data-testid=edit], [data-testid=edit] *')].find((e) => e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY)); s?.scrollTo(0, 1e6); });
    await sleep(300);
    await shot(p, 'pack-editor-scrolled-down');
    await p.keyboard.press('Escape');
    await sleep(300);
    await shot(p, 'pack-editor-unsaved');
  });
  await app('named-missing', [join(DEMO, 'Not Here.paw')], index(), async (p) => { await sleep(1500); await shot(p, 'missing-file-named-at-launch'); });
  if (problem.length) { console.log(`${width}x${height}: ${problem.length} step(s) failed\n  ${problem.join('\n  ')}`); process.exitCode = 1; }
}

// ---- the times ----
/** Working set and private bytes of the app and its WebView2 processes, MB. */
function memory(launcher) {
  const all = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PrivatePageCount | ConvertTo-Json -Compress'], { windowsHide: true, maxBuffer: 1 << 26 }).toString());
  const tree = (id) => all.filter((p) => p.ParentProcessId === id && p.ProcessId !== id).flatMap((p) => [p, ...tree(p.ProcessId)]);
  const mine = tree(launcher), mb = (k, l = mine) => Math.round(l.reduce((s, p) => s + p[k], 0) / 2 ** 20);
  return { workingSetMB: mb('WorkingSetSize'), privateMB: mb('PrivatePageCount'), ofWhichPawPlayerExeMB: mb('PrivatePageCount', mine.filter((p) => /^pawplayer/i.test(p.Name))), processes: mine.length };
}
/** From the start of the process to: the page's first paint, the scan's answer, and the first card that asks for its
 *  frame (the cards are on the page then). The page keeps these itself, so it does not matter when this script attached. */
async function launchTimes(a, count) {
  await a.page.waitForFunction((n) => +document.querySelector('.lhead h2:last-of-type .num')?.textContent.split(' ').pop() === n, count, { timeout: 120000, polling: 50 });
  const byPoll = Date.now() - a.t0;
  const r = await a.page.evaluate(() => { const e = performance.getEntriesByType('resource').filter((x) => /library_scan/.test(x.name)); return { origin: performance.timeOrigin, paint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime, scan: e[0] && [e[0].startTime, e[0].responseEnd] }; });
  const at = (ms) => (ms === undefined ? null : Math.round(r.origin + ms - a.t0));
  return { firstPaintMs: at(r.paint), scanAskedMs: at(r.scan?.[0]), scanAnsweredMs: at(r.scan?.[1]), cardsOnPageMs: byPoll };
}
/** f() while the page counts its animation frames -> the frame times. */
async function frames(page, f) {
  await page.evaluate(() => { const w = (window.__f = { on: true, d: [] }); let last = performance.now(); const tick = (t) => { w.d.push(t - last); last = t; if (w.on) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await f();
  const d = (await page.evaluate(() => { window.__f.on = false; return window.__f.d; })).slice(1);
  return { ...stats(d), over33ms: d.filter((x) => x > 33.4).length, over100ms: d.filter((x) => x > 100).length };
}
/** A press on what `sel` finds -> ms until the video shows a frame that passes test(mediaTime). */
async function untilFrame(page, press, test) {
  await page.evaluate((test) => {
    const ok = new Function('t', `return ${test}`);
    window.__shown = new Promise((done) => {
      let t0 = 0;
      const got = (e) => { t0 ||= e.timeStamp; };
      for (const k of ['pointerdown', 'keydown']) addEventListener(k, got, { capture: true, once: true });
      const watch = () => { const v = document.querySelector('video'); if (!v) return requestAnimationFrame(watch); const on = (now, m) => (t0 && ok(m.mediaTime) ? done(performance.now() - t0) : v.requestVideoFrameCallback(on)); v.requestVideoFrameCallback(on); };
      watch();
    });
  }, test);
  await press();
  return page.evaluate(() => Promise.race([window.__shown, new Promise((ok) => setTimeout(() => ok(null), 15000))]));
}

async function times() {
  make(SCALE, '--scale', '3000');
  // dev/rig.mjs runs all this at below normal priority; the app that is timed gets the normal one, as on anyone's PC
  setPriority(constants.priority.PRIORITY_NORMAL);
  const ticks = () => cpus().reduce(([b, all], { times: t }) => { const n = t.user + t.nice + t.sys + t.irq + t.idle; return [b + n - t.idle, all + n]; }, [0, 0]);
  let mark = ticks();
  /** How busy the whole PC was since the last call, %: other people's work is in it, so a time beside a high number says little. */
  const busy = () => { const [b, all] = mark; mark = ticks(); return Math.round((100 * (mark[0] - b)) / (mark[1] - all)); };
  const out = { when: new Date().toISOString(), launch: {}, memory: {}, cpuBusy: {} };
  const packs = ['Ten Minute Horizon', 'Slow Orbit', 'Paper Aurora', 'Copper Tide', 'Ember Field'];

  // the demo library: a new index, then the same one with its frames kept
  const data = index(DEMO), count = 43;
  let a = await start([], undefined, data);
  out.launch.demoFirst = await launchTimes(a, count);
  const t1 = Date.now();
  await framed(a.page);
  out.launch.demoFirst.framesOnScreenAfterMs = Date.now() - t1;
  await sleep(15000); // the rest of the frames
  await a.stop();
  out.launch.demoAgain = [];
  for (let i = 0; i < 3; i++) { a = await start([], undefined, data); out.launch.demoAgain.push(await launchTimes(a, count)); if (i < 2) await a.stop(); }
  const P = a.page;
  await framed(P);
  await sleep(3000);
  out.memory.demoLibrary = memory(a.launcher);

  out.cpuBusy.demoLaunch = busy();
  // a card's click to the first picture, whether it moves by itself, and Space to the first moving frame
  out.openCard = [];
  for (const title of packs) {
    const c = await find(P, title);
    await sleep(300);
    const firstPictureMs = await untilFrame(P, () => c.click(), 'true');
    await sleep(3000);
    const v = await P.evaluate(() => { const v = document.querySelector('video'); return { paused: v.paused, at: v.currentTime }; });
    const spaceToMovingMs = await untilFrame(P, () => P.keyboard.press(' '), `t > ${v.at} + 0.001`);
    out.openCard.push({ title, firstPictureMs: Math.round(firstPictureMs), playsByItself: !v.paused || v.at > 0, spaceToMovingMs: spaceToMovingMs && Math.round(spaceToMovingMs) });
    await P.keyboard.press('Escape');
    await P.waitForSelector('[data-testid=library]');
    await sleep(400);
  }

  out.cpuBusy.openCard = busy();
  // the strip of the ten minute video: presses all over it, then a drag
  await (await find(P, packs[0])).click();
  await P.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
  await sleep(1000);
  const box = await P.locator('[data-testid=strip]').boundingBox(), lat = [];
  for (let i = 0; i < 25; i++) {
    const f = ((i * 0.618034) % 1) * 0.96 + 0.02, want = f * 600;
    const ms = await untilFrame(P, () => P.mouse.click(box.x + f * box.width, box.y + box.height / 2), `Math.abs(t - ${want}) < 1.2`);
    lat.push(ms ?? 15000);
    await sleep(300);
  }
  out.stripSeekMs = stats(lat);
  await P.evaluate(() => { window.__n = 0; const v = document.querySelector('video'), on = () => { window.__n++; v.requestVideoFrameCallback(on); }; v.requestVideoFrameCallback(on); });
  await P.mouse.move(box.x + 0.1 * box.width, box.y + 10);
  await P.mouse.down();
  const dragFrom = Date.now();
  for (let i = 0; i <= 100; i++) { await P.mouse.move(box.x + (0.1 + 0.007 * i) * box.width, box.y + 10); await sleep(16); }
  const dragged = Date.now() - dragFrom;
  await P.mouse.up();
  out.stripDrag = { ms: dragged, picturesShown: await P.evaluate(() => window.__n) };
  await P.evaluate(() => document.querySelector('video').play());
  out.playingTenMinutes = await frames(P, () => sleep(10000));
  out.memory.playingTenMinutes = memory(a.launcher);
  await a.stop();

  out.cpuBusy.tenMinutes = busy();
  // 3000 items
  const big = index(SCALE);
  a = await start([], undefined, big);
  out.launch.scaleFirst = await launchTimes(a, 3000);
  const t2 = Date.now();
  await framed(a.page, 180000);
  out.launch.scaleFirst.framesOnScreenAfterMs = Date.now() - t2;
  const wheel = async (page) => { await page.mouse.move(640, 500); for (let i = 0; i < 200; i++) { await page.mouse.wheel(0, 240); await sleep(25); } };
  out.scroll3000FirstTime = await frames(a.page, () => wheel(a.page));
  out.memory.scaleAfterScroll = memory(a.launcher);
  await a.stop();
  out.launch.scaleAgain = [];
  for (let i = 0; i < 2; i++) { a = await start([], undefined, big); out.launch.scaleAgain.push(await launchTimes(a, 3000)); if (!i) await a.stop(); }
  await sleep(8000);
  out.memory.scaleLibrary = memory(a.launcher);
  out.scroll3000Again = await frames(a.page, () => wheel(a.page));
  out.scroll3000Again.typing = await frames(a.page, () => a.page.locator('[data-testid=lib-q]').pressSequentially('silk moon', { delay: 120 }));
  await a.page.fill('[data-testid=lib-q]', '');
  out.scroll3000Again.jumpToEnd = await frames(a.page, async () => { await a.page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 1e7)); await sleep(1000); });
  await a.stop();
  out.cpuBusy.scale = busy();
  writeFileSync(join(OUT, 'times.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
}
