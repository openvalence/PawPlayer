// The pack editor headless, with the desktop app's commands answered by e2e/fakeapp.mjs: undo and what Save would change;
// tags completed from the library, pasted, reordered and removed by the keyboard; scripts named, ordered, replaced and
// dropped in, a signed bean left alone; another video in the pack's place, its verdict, both playing in step, the offset
// nudged, typed and dragged, and taken back; a re-encode; Save, its progress, a cancel, a failure, and leaving with edits.
// The real writer and dialogs are in e2e/edit.desktop.e2e.mjs.
// Run: npm run build && node e2e/edit.e2e.mjs   (pictures go to e2e/.out/edit-*.png)
import { launch } from './guard.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakeApp } from './fakeapp.mjs';
import { startFakeStash } from './fakestash.mjs';
import { buildAlignFixtures, writeZip } from './fixture.mjs';
import { packManifest, writeBean } from '../src/vendor/paw.js';

const OUT = fileURLToPath(new URL('.out/', import.meta.url)), L = 'C:\\Library\\', N = 'C:\\New\\';
const vids = Object.fromEntries(Object.entries(buildAlignFixtures()).map(([k, p]) => [k, readFileSync(p)])), sha = (b) => createHash('sha256').update(b).digest('hex');
const webm = `${OUT}align.src.webm`;
if (!existsSync(webm)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', `${OUT}align.src.mp4`, '-c', 'copy', webm]);
const D = 28028, keys = (ms, a = 0) => Array.from({ length: Math.floor(D / ms) }, (_, i) => [i * ms, i % 2 ? 1000 - a : a]);
const bean = (label, ms, more = {}) => Buffer.from(writeBean({ label, author: 'Ember Lane', fingerprint: { sha256: sha(vids.src), size: vids.src.length, durationMs: D, fps: [30000, 1001] }, documents: [{ apply: 'replace', paw: { format: 'paw', version: 1, channels: { stroke: keys(ms) } } }], ...more }));
const fun = (ms) => Buffer.from(JSON.stringify({ actions: keys(ms).map(([at, v]) => ({ at, pos: v / 10 })) }));
const entries = [{ name: 'clip.mp4', role: 'video', data: vids.src }, { name: 'clip.bean', role: 'bean', data: bean('Full length', 500) }, { name: 'slow.bean', role: 'bean', data: bean('Slow', 1100) }, { name: 'clip.funscript', role: 'script', data: fun(500) }];
const pack = (list = entries) => writeZip([{ name: 'paw.json', data: Buffer.from(JSON.stringify({ ...packManifest({ title: 'Glasshouse', artist: 'Ember Lane', tags: ['Animated', 'Loop'], created: '2026-12-20T12:00:00.000Z', app: { name: 'test', version: '0', commit: null }, video: { name: 'clip.mp4', durationMs: D, fps: 29.97, width: 320, height: 180, size: vids.src.length } }),
  files: list.map((f) => ({ name: f.name, role: f.role, size: f.data.length, sha256: sha(f.data) })) })) }, ...list]);
const item = (key, name, o = {}) => ({ key, path: L + name, paths: [L + name], kind: 'pack', title: name, folder: 'C:\\Library', added: 1, names: [name], tags: [], characters: [], video: { durationMs: D, fps: 29.97, size: vids.src.length }, scripts: [], thumb: true, thumbId: key, ...o });
const items = [item('glass', 'glass.paw'), item('signed', 'signed.paw'), item('loose', 'loose.webm', { kind: 'video', paths: [`${L}loose.webm`, `${L}loose.funscript`], scripts: [{ kind: 'funscript', name: 'loose.funscript', axes: ['stroke'], dur: D, strip: [], speed: 1 }] }),
  item('a', 'a.paw', { tags: ['Outdoors', 'Animated', 'Slow motion'], artist: 'Kestrel' }), item('b', 'b.paw', { tags: ['Outdoors', 'Long'], characters: ['Iris'] })];
const app = await fakeApp({
  files: { [`${L}glass.paw`]: pack(), [`${L}signed.paw`]: pack([entries[0], { name: 'signed.bean', role: 'bean', data: bean('Signed', 700, { signature: { by: 'x' } }) }, entries[3]]),
    [`${L}loose.webm`]: readFileSync(webm), [`${L}loose.funscript`]: fun(600), [`${N}cut.mp4`]: vids.cut, [`${N}other.mp4`]: vids.other, [`${N}guest.bean`]: bean('Guest', 400), [`${N}new.funscript`]: fun(300), 'C:\\Encodes\\loose.mp4': vids.src },
  items, encode: { info: { ffmpeg: true, encoder: 'av1_amf', codec: 'AV1' }, ms: 300, path: 'C:\\Encodes\\loose.mp4' },
});
const server = await preview({ preview: { port: 0, host: '127.0.0.1' } });
const browser = await launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const errors = [];
const T = (id) => `[data-testid="${id}"]`;
async function open(key) {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errors.push(e.message));
  await app.install(p);
  await p.goto(server.resolvedUrls.local[0]);
  await p.click(`[data-testid=grid] [data-key="${key}"]`, { button: 'right' });
  await p.click(T('menu-edit'));
  await p.waitForSelector(`${T('edit-title')}, ${T('edit-lost')}`);
  return p;
}
const changes = (p) => p.locator(`${T('edit-dirty')} li`).allTextContents(), chips = (p) => p.locator(`${T('edit-tags')} ${T('edit-chip')}`).allTextContents();
const names = (p) => p.$$eval('[data-testid=edit-bean], [data-testid=edit-script]', (l) => l.map((x) => x.dataset.name));
const pick = (p, kind, ...f) => p.evaluate(([k, f]) => { window.fake.pick[k] = f; }, [kind, f.map((n) => N + n)]);
const note = (p, re) => p.waitForFunction((r) => new RegExp(r).test(document.querySelector('[data-testid=edit-note]')?.textContent ?? ''), re.source);
const drop = (p, files) => p.evaluate((files) => { const d = new DataTransfer(); for (const [n, t] of files) d.items.add(new File([t], n)); document.querySelector('[data-testid=edit]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d })); }, files);
const offset = async (p) => Number(await p.getAttribute(T('edit-align'), 'data-offset'));

try {
  let p = await open('glass');
  // ---- as opened: nothing to save, the first bean plays first, every bean matches ----
  assert.deepEqual(await names(p), ['clip.bean', 'slow.bean', 'clip.funscript']);
  assert.ok(await p.isDisabled(T('edit-save')) && await p.isDisabled(T('edit-undo')));
  assert.equal(await p.getAttribute(`${T('edit-bean')}[data-name="clip.bean"]`, 'data-match'), 'exact');
  await p.waitForFunction(() => document.querySelector('[data-testid=edit-new]').readyState >= 2);
  await p.waitForFunction(() => { const c = document.querySelector('[data-testid=edit-rail] canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, 1).data; return d.some((v, i) => i % 4 === 3 && v); }); // the strip of film

  // ---- undo: a title typed is one step ----
  await p.fill(T('edit-title'), '');
  await p.type(T('edit-title'), 'Night shift');
  assert.deepEqual(await changes(p), ['Title: Night shift']);
  await p.keyboard.press('Escape'); // out of the field, and no further
  assert.equal(await p.locator(T('edit-ask')).count(), 0);
  await p.keyboard.press('Control+z');
  assert.equal(await p.inputValue(T('edit-title')), 'Glasshouse');
  assert.equal(await p.locator(T('edit-dirty')).count(), 0);
  await p.keyboard.press('Control+y');
  assert.equal(await p.inputValue(T('edit-title')), 'Night shift');

  // ---- tags: completed from the library, a list pasted, moved and removed by the keyboard ----
  await p.click(T('edit-tags-in'));
  assert.deepEqual(await p.locator(`${T('edit-tags-hits')} li span:first-child`).allTextContents(), ['Outdoors', 'Long', 'Slow motion'], 'the ones used most first, without those it has');
  await p.fill(T('edit-tags-in'), 'mo');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  assert.deepEqual(await chips(p), ['Animated', 'Loop', 'Slow motion'], 'a word inside a name is found too');
  await p.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', 'Night\nloop, Rain; Fog'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })); });
  assert.deepEqual(await chips(p), ['Animated', 'Loop', 'Slow motion', 'Night', 'Rain', 'Fog']);
  assert.match(await p.textContent('.rows'), /3 tags added\. 1 was there already\./);
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.press('Alt+ArrowLeft');
  assert.deepEqual((await chips(p)).slice(-2), ['Fog', 'Rain']);
  await p.keyboard.press('Delete');
  assert.ok(await p.evaluate(() => document.activeElement.textContent === 'Rain'), 'the focus goes to the next one');
  await p.keyboard.press('ArrowRight');
  await p.fill(T('edit-tags-in'), 'http://x');
  await p.keyboard.press('Enter');
  assert.match(await p.textContent(T('edit-tags-error')), /can't carry a link/);
  await p.fill(T('edit-tags-in'), '');
  await p.fill(T('edit-artist-in'), 'kes');
  await p.click(`${T('edit-artist-hits')} li`);
  assert.equal(await p.inputValue(T('edit-artist-in')), 'Kestrel');
  assert.deepEqual(await changes(p), ['Title: Night shift', 'Artist: Kestrel', 'Tags: +Slow motion, +Night, +Rain']);

  assert.equal(await p.getAttribute(T('edit-rail'), 'aria-valuenow'), '0', 'the arrows on the chips move nothing else');

  // ---- scripts: a label, a file name, the order, a file in place of another, files dropped in ----
  const row = (n) => `[data-name="${n}"]`;
  await p.fill(`${row('slow.bean')} ${T('edit-label')}`, 'Slow start');
  await p.keyboard.press('Enter');
  await p.fill(`${row('slow.bean')} ${T('edit-name')}`, 'CLIP');
  await p.keyboard.press('Enter');
  await note(p, /CLIP\.bean is in the pack already/);
  await p.fill(`${row('slow.bean')} ${T('edit-name')}`, 'clip.slow');
  await p.keyboard.press('Enter');
  await p.click(`${row('clip.slow.bean')} ${T('edit-first')}`);
  assert.deepEqual(await names(p), ['clip.slow.bean', 'clip.bean', 'clip.funscript']);
  await p.focus(`${row('clip.slow.bean')} .grip`);
  await p.keyboard.press('ArrowDown');
  assert.deepEqual(await names(p), ['clip.bean', 'clip.slow.bean', 'clip.funscript']);
  assert.ok(await p.evaluate(() => document.activeElement.classList.contains('grip')), 'the grip keeps the focus');
  await p.keyboard.press('ArrowUp');
  await pick(p, 'scripts', 'guest.bean');
  await p.click(`${row('clip.funscript')} ${T('edit-replace')}`);
  await note(p, /guest\.bean is not a \.funscript/);
  await pick(p, 'scripts', 'new.funscript');
  await p.click(`${row('clip.funscript')} ${T('edit-replace')}`);
  await p.waitForFunction(() => /93 points/.test(document.querySelector('[data-name="clip.funscript"]').textContent));
  await drop(p, [['clip.roll.funscript', fun(900).toString()], ['bad.bean', '{}'], ['film.mp4', 'x']]);
  await p.waitForSelector(row('clip.roll.funscript'));
  await note(p, /A dropped video has no path here/);
  assert.deepEqual((await changes(p)).slice(3), ['clip.slow.bean: label Slow start', 'clip.funscript replaced by new.funscript', 'clip.roll.funscript added', 'Scripts in another order'].flatMap((l, i) => (i ? [l] : ['slow.bean renamed clip.slow.bean', l])));
  await p.screenshot({ path: `${OUT}edit-changes.png` });

  // ---- a name still being typed goes in with Save; the save says what it is at, can be cancelled, and a failure keeps the edits ----
  await p.fill(T('edit-characters-in'), 'Iris');
  await p.evaluate(() => { window.fake.hold = 1500; });
  await p.click(T('edit-save'));
  await p.waitForFunction(() => /Copying clip\.mp4.*%/s.test(document.querySelector('[data-testid=edit-saving]')?.textContent));
  assert.equal(await p.locator(T('edit-new')).count(), 0, 'nothing in the page holds the pack open while it is replaced');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator(T('edit-ask')).count(), 0, 'a save is not left');
  await p.click(T('cancel'));
  await note(p, /Cancelled\. Nothing was saved\..*glass\.paw is as it was, and the edits are still here/);
  await p.evaluate(() => { window.fake.hold = 0; });
  app.failSave = 'The new pack could not be written. The disk may be full. Nothing was saved.';
  await p.click(T('edit-save'));
  await note(p, /disk may be full.*the edits are still here/);
  assert.equal((await changes(p)).length, 9);
  app.failSave = '';
  // leaving asks, with what would be lost; Esc stays; Save, then leave does both
  await p.click(T('edit-close'));
  assert.equal(await p.locator(`${T('edit-ask')} li`).count(), 9);
  await p.keyboard.press('Escape');
  await p.waitForSelector(T('edit-ask'), { state: 'detached' });
  await p.click(T('edit-close'));
  await p.click(T('edit-save-go'));
  await p.waitForSelector(T('edit'), { state: 'detached' });
  const plan = app.plans.at(-1);
  assert.deepEqual([plan.dest, plan.manifest.title, plan.manifest.artist, plan.manifest.characters, plan.manifest.tags], [`${L}glass.paw`, 'Night shift', 'Kestrel', ['Iris'], ['Animated', 'Loop', 'Slow motion', 'Night', 'Rain']]);
  assert.deepEqual(plan.entries.map((e) => [e.name, e.from ?? (e.path ? 'path' : 'text')]), [['clip.mp4', 'clip.mp4'], ['clip.slow.bean', 'text'], ['clip.bean', 'clip.bean'], ['clip.funscript', 'path'], ['clip.roll.funscript', 'text']]);
  await p.context().close();

  // ---- a signed bean: its name in the list and its author can't be typed in ----
  p = await open('signed');
  assert.equal(await p.locator(`${T('edit-label')}, ${T('edit-author')}`).count(), 0);
  // ---- another copy of the video: found, moved, and shown to be right ----
  await p.click(`${T('edit-bean')} ${T('edit-remove')}`);
  assert.match(await p.textContent(T('edit-problems')), /needs at least one bean/);
  await p.click(T('edit-makebean'));
  await pick(p, 'video', 'cut.mp4');
  await p.click(T('edit-link'));
  await p.waitForSelector(T('edit-align'), { timeout: 60000 });
  assert.equal(await p.textContent(T('edit-verdict')), 'The same video, 5.5 s cut from the start');
  assert.equal(await p.getAttribute(T('edit-align'), 'data-level'), 'ok');
  assert.equal(await p.getAttribute(T('edit-apply'), 'aria-pressed'), 'true');
  const found = await offset(p);
  assert.ok(Math.abs(found + 5505) < 60, `offset ${found}`);
  assert.ok(await p.locator(`${T('edit-links')} .cut:not(.lone)`).count() >= 4, 'the cuts in both are joined');
  const lean = () => p.$$eval('[data-testid=edit-links] .cut:not(.lone)', (l) => Math.max(...l.map((c) => { const [, a, b] = /M([\d.]+) 0L([\d.]+)/.exec(c.getAttribute('d')); return Math.abs(a - b); })));
  assert.ok(await lean() < 0.3, 'straight up when they lie right');
  assert.match(await p.textContent(T('edit-dropped')), /points of the scripts fall outside the new video and are cut off/);
  // both play in step: the old video is where the mapping puts the new one's time
  const apart = () => p.evaluate((off) => { const [a, b] = ['edit-old', 'edit-new'].map((t) => document.querySelector(`[data-testid=${t}]`).currentTime); return Math.abs((b * 1000 - off) - a * 1000); }, found);
  await p.keyboard.press(' ');
  await p.waitForTimeout(1800);
  assert.ok(await p.evaluate(() => document.querySelector('[data-testid=edit-new]').currentTime) > 0.8, 'it plays');
  const d = await apart();
  assert.ok(d < 90, `in step while playing: ${d} ms apart`);
  await p.keyboard.press(' ');
  await p.waitForTimeout(500);
  assert.ok(await apart() < 25, `and paused: ${await apart()} ms`);
  for (const m of ['side', 'diff', 'wipe']) { await p.click(T(`edit-mode-${m}`)); await p.screenshot({ path: `${OUT}edit-swap-${m}.png` }); }
  // the offset: a key, a button, typed, dragged; the lines lean, and one press goes back to what was found
  await p.evaluate(() => document.activeElement.blur());
  await p.keyboard.press(']');
  assert.equal(await offset(p), found + 10);
  for (let i = 0; i < 4; i++) await p.click(T('edit-nudge+100'));
  assert.equal(await offset(p), found + 410);
  assert.ok(await lean() > 1);
  assert.match(await p.textContent(T('edit-align')), /410 ms later than the offset found/);
  assert.equal(await p.getAttribute(T('edit-align'), 'data-level'), 'warn');
  await p.keyboard.press('Control+z');
  assert.equal(await offset(p), found, 'nudges in a row are one step');
  const r = await p.locator(T('edit-rail-old')).boundingBox(), y = r.y + 20;
  await p.mouse.move(r.x + r.width / 2, y);
  await p.mouse.down();
  await p.mouse.move(r.x + r.width / 2 + 60, y, { steps: 4 });
  assert.equal(await p.locator('.pulling').count() > 0, true);
  await p.mouse.move(r.x + r.width / 2 + 2, y, { steps: 4 });
  await p.mouse.up();
  assert.equal(await offset(p), found, 'near the offset found, the drag catches on it');
  await p.fill(T('edit-offset'), '-5000');
  await p.keyboard.press('Enter');
  assert.equal(await offset(p), -5000);
  await p.click(T('edit-found'));
  assert.equal(await offset(p), found);
  // the old video back, then undone: it is there again with its offset
  await p.click(T('edit-keep'));
  assert.equal(await p.locator(T('edit-align')).count(), 0);
  await p.click(T('edit-undo'));
  assert.equal(await offset(p), found);
  // the comparison cancelled, then run again
  await p.click(T('edit-link'));
  await p.click(`${T('edit-aligning')} ${T('cancel')}`);
  await p.waitForSelector(T('edit-again'));
  assert.match(await p.textContent(T('edit-align')), /could not be compared.*was cancelled/);
  await p.click(T('edit-again'));
  await p.waitForSelector(`${T('edit-align')}[data-level=ok]`, { timeout: 60000 });
  // a video that has nothing to do with it
  await pick(p, 'video', 'other.mp4');
  await p.click(T('edit-link'));
  await p.waitForSelector(`${T('edit-align')}[data-level=bad]`, { timeout: 60000 });
  assert.equal(await p.textContent(T('edit-verdict')), 'Another video');
  assert.equal(await p.getAttribute(T('edit-leave'), 'aria-pressed'), 'true');
  assert.match(await p.textContent(T('edit-dirty')), /No bean matches the new video/);
  await p.screenshot({ path: `${OUT}edit-other.png` });
  await p.click(T('edit-undo'));
  await p.click(T('edit-save'));
  await note(p, /^Saved signed\.paw/);
  const moved = JSON.parse(app.plans.at(-1).entries.find((e) => e.role === 'bean').text);
  assert.ok(Math.abs(moved.fingerprint.durationMs - 22522) <= 1, `the length is the new video's: ${moved.fingerprint.durationMs}`);
  assert.ok(moved.fingerprint.shots.cuts.length > 4, 'the bean has the new video\'s shots');
  assert.equal(await p.locator(T('edit-dirty')).count(), 0);
  await p.context().close();

  // ---- a new pack from a webm: re-encoded, cancelled and failed too ----
  p = await open('loose');
  await p.click(T('edit-makebean'));
  await note(p, /frame rate cannot be read/);
  await p.evaluate(() => { window.fake.encode.ms = 4000; });
  await p.click(T('edit-encode'));
  await p.waitForFunction(() => /\d+%.*real time.*left/s.test(document.querySelector('[data-testid=edit-encoding]')?.textContent));
  await p.click(T('cancel'));
  await note(p, /re-encode was cancelled.*still loose\.webm/);
  await p.evaluate(() => { window.fake.encode.ms = 100; window.fake.encode.fail = 'No space left on device'; });
  await p.click(T('edit-encode'));
  await note(p, /re-encode failed: No space left on device.*still loose\.webm/);
  await p.evaluate(() => { window.fake.encode.fail = ''; });
  await p.click(T('edit-encode'));
  await note(p, /was re-encoded to loose\.mp4 with av1_amf/);
  await p.waitForSelector('[data-same=true]', { timeout: 60000 });
  assert.equal(await p.textContent(T('edit-verdict')), 'The same video, frame for frame');
  await p.click(T('edit-makebean'));
  assert.deepEqual((await changes(p)).slice(0, 2), ['New pack loose.paw', 'Video: loose.webm as MP4']);
  await p.click(T('edit-save'));
  await note(p, /^Saved loose\.paw/);
  await p.context().close();

  // ---- a pack that is a Stash scene's video: its tags too, only once it is turned on ----
  const scene = { id: '1', title: 'Glasshouse', tags: ['Paw'], studio: 'Ember Lane', files: [{ basename: 'clip.mp4', duration: D / 1000, frame_rate: 29.97, size: vids.src.length }] };
  const fake = await startFakeStash({ scenes: [scene], known: { tag: ['Rain check'] } });
  app.stash.url = fake.url; app.stash.apiKey = 'test-key';
  p = await open('b'); // a pack that is gone
  assert.match(await p.textContent(T('edit-lost')), /cannot be edited.*b\.paw: there is no such file\..*Back to the library/s);
  await p.context().close();
  p = await open('glass');
  await p.fill(T('edit-tags-in'), 'rain c');
  await p.waitForSelector(`${T('edit-tags-hits')} li`);
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  assert.equal((await chips(p)).at(-1), 'Rain check', 'names of Stash complete too');
  assert.equal(await p.locator(T('edit-stash-diff')).count(), 0);
  await p.check(T('edit-to-stash'));
  await p.waitForFunction(() => /Tags added: Rain check/.test(document.querySelector('[data-testid=edit-stash-diff]')?.textContent));
  assert.deepEqual(fake.mutations, []);
  await p.click(T('edit-save'));
  await note(p, /^Saved glass\.paw\. Stash updated\./);
  assert.deepEqual(scene.tags, ['Paw', 'Rain check']);
  // a tag still being typed is an unsaved change: Save takes it, and so does leaving
  assert.ok(await p.isDisabled(T('edit-save')));
  await p.fill(T('edit-tags-in'), 'Typed only');
  assert.ok(await p.evaluate(() => window.fake.unsaved), 'closing the window asks');
  await p.click(T('edit-save'));
  await note(p, /^Saved glass\.paw/);
  assert.equal((await chips(p)).at(-1), 'Typed only');
  await p.fill(T('edit-tags-in'), 'And this');
  await p.click(T('edit-close'));
  assert.deepEqual(await p.locator(`${T('edit-ask')} li`).allTextContents(), ['Tags: +And this']);
  await p.context().close();
  await fake.close();

  assert.deepEqual(errors, []);
  console.log(`edit e2e ok: old and new ${Math.round(d)} ms apart while playing; pictures in e2e/.out/edit-*.png`);
} catch (e) {
  for (const [i, c] of browser.contexts().entries()) for (const q of c.pages()) await q.screenshot({ path: `${OUT}edit-FAILED-${i}.png` }).catch(() => {});
  throw e;
} finally {
  await browser.close();
  await new Promise((ok) => server.httpServer.close(ok));
  await app.close();
}
