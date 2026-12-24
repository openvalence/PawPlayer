// The library's data (src/lib/library.js): an item as a card, search, sort and filter, the recent row and where an item
// resumes. The items are shaped the way the Rust scan makes them (src-tauri/src/library.rs, checked by cargo test) and the
// way stashItem makes a Stash scene. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripCells } from '../src/lib/dither.js';
import { HOME, ROWS, cleanShown, loadView, rowItems, rowName, sameShown, saveView } from '../src/lib/home.js';
import { cardOf, pickedScript, query, recent, continuing, resumeAt, axesOf, haystack, stashItem, listKey, MARK, scriptInfo, namesOf, stashTwin, scriptsOf, listsIn, cleanState, deckOf } from '../src/lib/library.js';
import { stashClient } from '../src/lib/stash.js';
import { buildFixture } from '../e2e/fixture.mjs';

const fx = buildFixture();
const fp = JSON.parse(fx.bean).fingerprint;
const strip = (v) => new Array(64).fill(v);
const bean = (name, o = {}) => ({ kind: 'bean', name, label: 'fixture cut', author: 'test', fingerprint: fp, axes: ['roll', 'stroke'], dur: 4004, strip: strip(100), speed: 90, ...o });
const funscript = (name, axis, o = {}) => ({ kind: 'funscript', name, label: null, axes: [axis], dur: 4000, strip: strip(300), speed: 250, ...o });

const pack = {
  key: 'paw:clip.paw:2026-12-14T12:00:00.000Z', kind: 'pack', title: 'clip', path: 'D:/lib/clip.paw', folder: 'D:/lib', added: 3, names: ['clip.paw'],
  tags: ['Solo', 'Animated'], artist: 'Pack Studio', characters: ['Wolf'],
  video: { name: 'clip.mp4', durationMs: 4004, fps: 29.97, size: fx.video.length, sha256: fp.sha256 },
  scripts: [bean('clip.bean'), bean('clip.nohash.bean', { label: 'no hash', author: null, fingerprint: { durationMs: 4004, fps: [30000, 1001] } }), funscript('clip.funscript', 'stroke'), funscript('clip.roll.funscript', 'roll')],
};
const loose = {
  key: `video:scene.mp4:${fx.video.length}`, kind: 'video', title: 'scene', path: 'D:/lib/scene.mp4', folder: 'D:/lib', added: 2, names: ['scene.mp4', 'scene.wrong.bean'],
  video: { name: 'scene.mp4', size: fx.video.length },
  scripts: [bean('scene.wrong.bean', { label: 'other video', author: 'someone', fingerprint: { durationMs: 9000, fps: [25, 1] }, dur: 9000 })],
};
const alone = {
  key: 'script:alone.funscript', kind: 'script', title: 'alone', path: 'D:/lib/sub/alone.funscript', folder: 'D:/lib', added: 1, names: ['alone.funscript', 'alone.twist.funscript'],
  video: null, scripts: [funscript('alone.funscript', 'stroke', { speed: 400 }), funscript('alone.twist.funscript', 'twist')],
};
const broken = { key: 'script:broken.bean', kind: 'script', title: 'broken', folder: 'D:/lib', added: 0, names: ['broken.bean'], video: null, scripts: [{ kind: 'bean', name: 'broken.bean', error: 'not JSON' }] };
const client = stashClient({ url: 'http://stash.test:9999', apiKey: 'k' });
const scene = { id: '1', title: 'Fixture clip', interactive: true, tags: ['Paw', 'Test pattern', 'solo'], studio: 'Fixture Studio', performers: ['Fixture Fox'], created: '2026-12-01T12:00:00Z', file: { basename: 'clip.mp4', durationMs: 4004, fps: [30000, 1001], size: 10 } };
const stash = stashItem(client, scene, { 1: 2 });
const items = [pack, loose, alone, broken, stash];

test('card: a pack shows its length, scripts, axes, exact match and the strip of its first bean', () => {
  const c = cardOf(pack, undefined);
  assert.equal(c.length, 4004);
  assert.equal(c.beans, 2);
  assert.equal(c.funscripts, 2);
  assert.deepEqual(c.axes, ['stroke', 'roll']);
  assert.equal(c.match, 'exact');
  assert.equal(c.progress, null);
  assert.deepEqual(c.strip, { buckets: strip(100), width: 100 });
  assert.equal(c.error, null);
});

test('card: the picked script decides the strip, the speed and the match; the position is the progress line', () => {
  const c = cardOf(pack, { pick: 'clip.nohash.bean', pos: 1001 });
  assert.equal(c.match, 'coarse');
  assert.equal(c.progress, 0.25);
  const f = cardOf(pack, { pick: 'clip.funscript' });
  assert.equal(f.speed, 250);
  assert.equal(Math.round(f.strip.width), 100); // 4000 of 4004 ms
  assert.equal(pickedScript(pack, { pick: 'gone.bean' }).name, 'clip.bean', 'a pick that is gone falls back to the first bean');
});

test('card: a loose video has no match until its length is known, then the wrong bean says so', () => {
  assert.equal(cardOf(loose).match, undefined);
  assert.equal(cardOf(loose).length, 9000, 'the bean says how long the video is until the video does');
  const known = { ...loose, video: { ...loose.video, durationMs: 4004, fps: [30000, 1001], frames: 120 } };
  assert.equal(cardOf(known).match, null);
  assert.equal(cardOf(known).length, 4004);
  assert.equal(Math.round(cardOf(known).strip.width), 100, 'a strip longer than the video is cut at the card');
});

test('card: scripts with no video; one that cannot be read; a Stash scene', () => {
  const a = cardOf(alone);
  assert.equal(a.length, 4000);
  assert.deepEqual(a.axes, ['stroke', 'twist']);
  assert.equal(a.match, undefined);
  assert.equal(cardOf(broken).error, 'No script in it can be read.');
  const s = cardOf(stash);
  assert.deepEqual([s.length, s.beans, s.funscripts, s.strip, s.error], [4004, 2, 1, null, null]);
  assert.equal(cardOf(stashItem(client, scene)).beans, null, 'no count from the plugin is unknown, not 0');
  assert.equal(stash.key, 'stash:http://stash.test:9999/1');
  assert.equal(stash.image, 'http://stash.test:9999/scene/1/screenshot?apikey=k');
});

test('a Stash scene\'s scripts read as the scan reads them: a bean\'s fingerprint, axes and strip, a funscript\'s strip', () => {
  const b = scriptInfo('clip.bean', fx.bean);
  assert.deepEqual([b.kind, b.dur, b.axes, b.strip.length, b.fingerprint.durationMs], ['bean', 4004, ['stroke', 'roll'], 64, 4004]);
  assert.ok(b.strip.every((v) => v > 0) && b.speed > 0, 'the fixture strokes the whole way');
  const f = scriptInfo('clip.funscript', fx.files[3].data.toString());
  assert.deepEqual([f.kind, f.axes, f.strip.length], ['funscript', ['stroke'], 64]);
  assert.ok(f.speed > 0);
  assert.equal(scriptInfo('x.bean', '{').error, 'not JSON');
  assert.equal(scriptInfo('x.funscript', {}).error, 'no actions');
  // with them the Stash card has its strip and its match, coarse at best (Stash keeps no SHA-256)
  const s = cardOf({ ...stash, scripts: [b] });
  assert.deepEqual([s.strip.buckets, s.match, s.axes], [b.strip, 'coarse', ['stroke', 'roll']]);
});

test('search: titles, file names, bean labels and authors, Stash tags and performers, every word', () => {
  const keys = (q, o = {}) => query(items, {}, { q, sort: 'name', ...o }).map((r) => r.item.key);
  assert.equal(keys('').length, 5);
  assert.deepEqual(keys('SCENE'), [loose.key]);
  assert.deepEqual(keys('no hash'), [pack.key]);
  assert.deepEqual(keys('someone'), [loose.key]);
  assert.deepEqual(keys('twist.funscript'), [alone.key]);
  assert.deepEqual(keys('fox'), [stash.key]);
  assert.deepEqual(keys('test pattern'), [stash.key]);
  assert.deepEqual(keys('fixture'), [pack.key, stash.key], 'a bean label and a Stash title');
  assert.deepEqual(keys('fixture fox'), [stash.key]);
  assert.match(haystack(pack), /d:\/lib/, 'the folder is searchable');
});

test('filter: source, kind, axis and video', () => {
  const keys = (o) => query(items, {}, { sort: 'name', ...o }).map((r) => r.item.key);
  assert.deepEqual(keys({ source: 'stash' }), [stash.key]);
  assert.equal(keys({ source: 'folder' }).length, 4);
  assert.deepEqual(keys({ kind: 'pack' }), [pack.key]);
  assert.deepEqual(keys({ kind: 'script' }), [alone.key, broken.key]);
  assert.deepEqual(keys({ axis: 'twist' }), [alone.key]);
  assert.deepEqual(keys({ axis: 'roll' }), [pack.key, loose.key]);
  assert.deepEqual(keys({ video: 'without' }), [alone.key, broken.key]);
  assert.deepEqual(axesOf(items), ['stroke', 'twist', 'roll']);
});

test('sort: name, date added, length, last played and average speed', () => {
  const state = { [alone.key]: { played: 50 }, [pack.key]: { played: 90 } };
  const titles = (sort) => query(items, state, { sort }).map((r) => r.card.title);
  assert.deepEqual(titles('name'), ['alone', 'broken', 'clip', 'Fixture clip', 'scene']);
  assert.deepEqual(titles('added'), ['Fixture clip', 'clip', 'scene', 'alone', 'broken']);
  assert.deepEqual(titles('length'), ['scene', 'clip', 'Fixture clip', 'alone', 'broken']);
  assert.deepEqual(titles('played'), ['clip', 'alone', 'broken', 'Fixture clip', 'scene']);
  assert.deepEqual(titles('speed').slice(0, 3), ['alone', 'clip', 'scene'], 'a tie goes by name');
});

test('recent: the items played last, newest first; resume where he stopped, from the start near the end', () => {
  const state = { [alone.key]: { played: 50 }, [pack.key]: { played: 90, pos: 2000 }, 'video:gone.mp4:1': { played: 99 } };
  assert.deepEqual(recent(items, state).map((i) => i.key), [pack.key, alone.key], 'an item no longer in the library is left out');
  assert.equal(recent(items, state, 1).length, 1);
  const copy = { ...pack, path: 'D:\\other\\clip.paw', paths: ['D:\\other\\clip.paw'] }; // the same pack in another folder
  assert.deepEqual(recent([...items, copy], state).map((i) => i.key), [pack.key, alone.key], 'one pack in two folders is one recent card');
  assert.notEqual(listKey(copy), listKey(pack), 'but two cards in the grid, keyed apart');
  assert.equal(resumeAt(state[pack.key], 4004), 2000);
  assert.equal(resumeAt({ pos: 3900 }, 4004), 0, 'the last 5% starts over');
  assert.equal(resumeAt({ pos: 596000 }, 600000), 0, 'the last 5 s starts over');
  assert.equal(resumeAt({ pos: 590000 }, 600000), 590000);
  assert.equal(resumeAt({ pos: 60000 }, 600000), 60000);
  assert.equal(resumeAt({ pos: 60000 }, null), 60000);
  assert.equal(resumeAt(undefined, 600000), 0);
});

test("details: a pack's tags, artist and characters and a Stash scene's tags, studio and performers are one set of fields", () => {
  assert.deepEqual([stash.artist, stash.characters], ['Fixture Studio', ['Fixture Fox']]);
  const keys = (o) => query(items, {}, { sort: 'name', ...o }).map((r) => r.item.key);
  assert.deepEqual(keys({ tags: ['SOLO'] }), [pack.key, stash.key], 'a tag filter covers both, ignoring case');
  assert.deepEqual(keys({ tags: ['solo', 'animated'] }), [pack.key], 'every tag picked');
  assert.deepEqual(keys({ artist: 'fixture studio' }), [stash.key]);
  assert.deepEqual(keys({ character: 'Wolf' }), [pack.key]);
  assert.deepEqual(keys({ q: 'pack studio' }), [pack.key], 'search covers the artist');
  assert.deepEqual(keys({ q: 'wolf' }), [pack.key], 'and the characters');
  assert.deepEqual(namesOf(items, 'tags'), ['Animated', 'Paw', 'Solo', 'Test pattern'], 'each once ignoring case');
  assert.deepEqual(namesOf(items, 'artist'), ['Fixture Studio', 'Pack Studio']);
  // the card: the artist, and the tags without Stash's Paw tag
  assert.deepEqual([cardOf(pack).artist, cardOf(pack).tags], ['Pack Studio', ['Solo', 'Animated']]);
  assert.deepEqual(cardOf(stash).tags, ['Test pattern', 'solo']);
});

test('a pack is the same video as a Stash scene when the file is the same size and as long', () => {
  const twin = { ...stash, video: { ...stash.video, size: pack.video.size } };
  assert.equal(stashTwin(pack, [pack, twin]), twin);
  assert.equal(stashTwin(pack, [pack, stash]), null, 'another size');
  assert.equal(stashTwin(pack, [pack, twin, { ...twin, key: 'x' }]), null, 'two scenes: no guess');
  assert.equal(stashTwin(pack, [pack, { ...twin, video: { ...twin.video, durationMs: 9000 } }]), null, 'another length');
});

test('continue: what was left part way; favourites and what was watched as filters', () => {
  const it = (key) => ({ key, path: key, kind: 'pack', title: key, video: { durationMs: 100000 }, scripts: [] });
  const items = ['half', 'done', 'new', 'fav'].map(it);
  const state = { half: { played: 2, pos: 50000 }, done: { played: 3, pos: 99000 }, fav: { fav: true } };
  assert.deepEqual(continuing(items, state).map((i) => i.key), ['half'], 'one watched to its end is not in the row');
  assert.deepEqual(query(items, state, { fav: true }).map((r) => r.item.key), ['fav']);
  assert.equal(query(items, state, { fav: true })[0].card.fav, true);
  const only = (watched) => query(items, state, { watched }).map((r) => r.item.key);
  assert.deepEqual(only('new'), ['fav', 'new']);
  assert.deepEqual(only('going'), ['half']);
  assert.deepEqual(only('seen'), ['done'], 'played to its end');
  // by hand, from the card's menu; a favourite stays one
  Object.assign(state, { half: { ...state.half, ...MARK.seen }, done: { ...state.done, ...MARK.unseen }, fav: { ...state.fav, ...MARK.seen } });
  assert.deepEqual(only('seen'), ['fav', 'half']);
  assert.deepEqual(only('new'), ['done', 'new']);
  assert.deepEqual(continuing(items, state), []);
  assert.deepEqual([state.fav.fav, cardOf(items[0], state.half).progress, cardOf(items[1], state.done).progress], [true, 1, null]);
  // watched, then half way again: both
  state.half = { ...state.half, pos: 50000 };
  assert.deepEqual([only('seen'), only('going')], [['fav', 'half'], ['half']]);
  assert.equal(cardOf(items[0], state.half).progress, 0.5);
});

test('the speed strip: a quiet part is empty, what was played is thin, nothing after the script', () => {
  const b = [400, 400, 0, 0, 100, 100, 400, 400], nx = 64, ny = 8, c = stripCells(b, nx, ny, 1, 0.5);
  const col = (i) => Array.from({ length: ny }, (_, j) => c[j * nx + i]);
  assert.ok(col(20).every((x) => x === 0), 'no motion, no cells');
  assert.ok(col(4).includes(1) && !col(4).includes(2), 'played: thin');
  assert.ok(col(60).includes(2) && !col(60).includes(1), 'still to come: lit');
  const all = stripCells(b, nx, ny), on = (from, to) => { let n = 0; for (let j = 0; j < ny; j++) for (let i = from; i < to; i++) n += all[j * nx + i] ? 1 : 0; return n; };
  assert.ok(on(0, 16) > 2 * on(32, 48), 'faster is taller and denser');
  assert.ok([...stripCells(b, nx, ny, 0.5)].every((x, k) => k % nx < 32 || !x), 'a script half as long as the video ends half way');
});

test('the view is kept, and junk is the default', () => {
  const store = { v: null, getItem() { return this.v; }, setItem(_, v) { this.v = v; } };
  const first = { view: 'wall', size: 300, sort: 'added', rev: false, seed: 1, views: [], home: HOME };
  assert.deepEqual(loadView(store), first);
  store.v = '{"view":"shelves","size":420,"sort":"name"}'; // as 0.2 kept it
  assert.deepEqual(loadView(store), { ...first, view: 'shelves', size: 420, sort: 'name' });
  const mine = { ...first, view: 'shelves', rev: true, seed: 9, views: [{ name: 'Best', ...cleanShown({ stars: 4, tags: ['Loop'], sort: 'stars', view: 'shelves' }) }], home: { wall: { hero: true, rows: ['view:Best', 'top', 'list:Evening'] }, shelves: { hero: false, rows: [] } } };
  saveView(mine, store);
  assert.deepEqual(loadView(store), mine);
  for (const junk of ['{"view":"x","size":9999,"sort":"toString","rev":1,"seed":"a","views":{},"home":[]}', 'null', '[]', '3', '{']) { store.v = junk; assert.deepEqual(loadView(store), first, junk); }
  store.v = JSON.stringify({ views: [null, { name: 3 }, { name: ' ' }, { name: 'A', stars: 9, tags: 'x', kind: 'constructor', q: 5 }, { name: 'A', stars: 2 }], home: { wall: { hero: 'yes', rows: ['new', 'new', 'nope', 'toString', 'view:A', 'view:gone', 'list:', 7] } } });
  const v = loadView(store);
  assert.deepEqual(v.views, [{ name: 'A', ...cleanShown({}) }]);
  assert.deepEqual(v.home, { wall: { hero: false, rows: ['new', 'view:A'] }, shelves: HOME.shelves });
  assert.ok(sameShown({ tags: [] }, {}) && !sameShown({ q: 'a' }, {}));
});

const row = (key, o = {}) => ({ key, path: key, kind: 'pack', title: key, added: 1, video: { durationMs: 100000 }, scripts: [], ...o });
test('ratings, lists, times played: sorts either way with nothing last, and filters', () => {
  const items = ['a', 'b', 'c', 'd'].map((k) => row(k)), state = { a: { stars: 2, lists: ['Evening'] }, b: { stars: 5, plays: 1 }, c: { plays: 7, lists: ['Evening', 'Loud'] } };
  const keys = (o) => query(items, state, o).map((r) => r.item.key).join('');
  assert.deepEqual([keys({ sort: 'stars' }), keys({ sort: 'stars', rev: true })], ['bacd', 'abcd']);
  assert.deepEqual([keys({ sort: 'plays' }), keys({ sort: 'plays', rev: true })], ['cbad', 'bcad']);
  assert.deepEqual([keys({ sort: 'name', rev: true }), keys({ stars: 1 }), keys({ stars: 3 }), keys({ list: 'Evening' })], ['dcba', 'ab', 'b', 'ac']);
  assert.deepEqual(listsIn({ ...state, gone: undefined }), ['Evening', 'Loud']);
  const many = Array.from({ length: 40 }, (_, i) => row(`k${i}`)), order = (seed) => query(many, {}, { sort: 'random', seed }).map((r) => r.item.key).join();
  assert.equal(order(5), order(5));
  assert.notEqual(order(5), order(6));
});
test('a card is made again only when its item or its state changes', () => {
  const items = [row('a'), row('b')], state = { a: { stars: 1 } }, one = deckOf(items, state), two = deckOf(items, { ...state, b: { fav: true } });
  assert.ok(one[0] === two[0] && one[1] !== two[1] && two[1].card.fav);
});
test('the kept state: junk is left out, what is good stays', () => {
  const good = { pick: 'a.bean', pos: 5, played: 7, seen: true, fav: true, stars: 3, plays: 2, lists: ['A'], marks: [1, 2] };
  assert.deepEqual(cleanState({ good, x: 3, y: null, z: [1] }), { good });
  assert.deepEqual(cleanState({ a: { pos: 1, stars: 9, plays: -1, lists: [' ', 3, 'B', 'B'], marks: [1, 'x'] }, b: { stars: 'x', lists: 'x', marks: {} } }), { a: { pos: 1, lists: ['B'], marks: [1] }, b: {} });
  assert.deepEqual(cleanState(undefined), {});
});
test('the rows of a home', () => {
  const items = Array.from({ length: 20 }, (_, i) => row(`k${i}`, { added: 100 - i, scripts: [{ kind: 'funscript', name: `${i}.funscript`, axes: ['stroke'], dur: 1000, speed: i }] }));
  const state = { k0: { played: 9, pos: 50000, stars: 2 }, k1: { played: 8, seen: true, stars: 5, lists: ['L'] }, k2: { fav: true } };
  const ctx = { items, state, deck: deckOf(items, state), views: [{ name: 'V', ...cleanShown({ stars: 2, sort: 'name' }) }], seed: 3 };
  const keys = (id, but) => rowItems(id, ctx, but).map((i) => i.key);
  assert.deepEqual([keys('continue'), keys('continue', items[0]), keys('lately'), keys('fav'), keys('top'), keys('view:V'), keys('list:L')], [['k0'], [], ['k0', 'k1'], ['k2'], ['k1', 'k0'], ['k0', 'k1'], ['k1']]);
  assert.deepEqual([keys('new').length, keys('new')[0], keys('new', items[2])[0], keys('fast')[0], keys('list:none')], [12, 'k2', 'k3', 'k19', []]);
  assert.equal(keys('unplayed').length, 12);
  assert.ok(!keys('unplayed').includes('k0'));
  assert.ok(Object.keys(ROWS).every((id) => rowName(id) && Array.isArray(keys(id))));
  const copy = { ...items[1], path: 'other' };
  assert.deepEqual(rowItems('top', { ...ctx, deck: deckOf([...items, copy], state) }).map((i) => i.key), ['k1', 'k0'], 'a second copy is not in a row twice');
});
test('the scripts of an item as the player lists them: beans first, an axis file with its stroke', () => {
  const l = scriptsOf(pack);
  assert.deepEqual(l.map((s) => s.name), ['clip.bean', 'clip.nohash.bean', 'clip.funscript']);
  assert.deepEqual([l[0].match, l[1].match, l[2].match, l[2].axes, l[2].peak], ['exact', 'coarse', undefined, ['stroke', 'roll'], 300]);
  assert.equal(scriptsOf(broken).length, 0);
});
