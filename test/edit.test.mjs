// The pack editor's model (src/lib/edit.js) and the shot alignment's pure parts (src/lib/align.js). Save itself is Rust's
// (cargo test, src-tauri/src/edit.rs); the alignment on decoded video is e2e/align.e2e.mjs. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPack } from '../src/lib/load.js';
import { fromPack, fromLoose, setTitle, addScripts, removeEntry, setBean, linkVideo, setMap, moved, moveDoc, moveFunscript, beanMatches, beanFromFunscripts, problems, plan, dirty, needsShots, through, VIDEO_SHA, addChip, chipsProblem, artistProblem, setDetail, fromStash, encodeSource, useEncoded, sameMap, reencode, addChips, suggest, replaceEntry, renameEntry, moveEntry, keepVideo, changes, motionOf } from '../src/lib/edit.js';
import { cutPairs, shotCuts, hashGap, lineUp, verdict } from '../src/lib/align.js';
import { checkPackManifest, parseBean, writeBean, BLANK_HASH } from '../src/vendor/paw.js';
import { buildFixture, DOC } from '../e2e/fixture.mjs';

const fx = buildFixture();
const facts = { durationMs: 4004, fps: [30000, 1001], frames: 120, size: fx.video.length, sha256: JSON.parse(fx.bean).fingerprint.sha256, width: 320, height: 180 };
async function packModel() {
  const r = await readPack(new Blob([fx.pack]));
  const texts = new Map();
  for (const f of r.files) if (/\.(bean|funscript)$/.test(f.name)) texts.set(f.name, await r.entries.get(f.name).text());
  return fromPack('D:/lib/clip.paw', r, texts, facts);
}

test('a pack opens as its entries, copied as they are, and saves to the same place', async () => {
  const m = await packModel();
  assert.equal(m.mode, 'pack');
  assert.deepEqual(m.entries.map((e) => [e.name, e.from]), [['clip.mp4', 'clip.mp4'], ['clip.bean', 'clip.bean'], ['clip.nohash.bean', 'clip.nohash.bean'], ['clip.funscript', 'clip.funscript'], ['clip.roll.funscript', 'clip.roll.funscript']]);
  assert.equal(dirty(m, m), false);
  const p = plan(m);
  assert.equal(p.dest, 'D:/lib/clip.paw');
  assert.ok(p.entries.every((e) => e.from && !e.text && !e.path), 'nothing changed, everything copied');
  assert.equal(p.manifest.created, '2026-12-14T12:00:00.000Z', 'created stays: the library remembers the pack by it');
  assert.equal(p.manifest.files, undefined);
  assert.equal(p.manifest.title, undefined);
});

test('title, beans added and refused, a label, a funscript removed', async () => {
  const opened = await packModel();
  let m = setTitle(opened, '  Fixture night  ');
  assert.equal(dirty(m, opened), true);
  assert.equal(plan(m).manifest.title, 'Fixture night');
  const r = addScripts(m, [
    { name: 'wrong.bean', path: 'D:/x/wrong.bean', text: fx.wrong },
    { name: 'bad.bean', path: 'D:/x/bad.bean', text: '{"format":"bean","version":1,"title":"x"}' },
    { name: 'notes.txt', path: 'D:/x/notes.txt', text: 'x' },
  ]);
  m = r.model;
  assert.equal(r.refused.length, 2);
  assert.match(r.refused[0], /^bad\.bean is refused: title: not a key a bean may hold/);
  assert.match(r.refused[1], /notes\.txt: not a \.bean or \.funscript/);
  // a bean's label and author are written again with writeBean
  const s = setBean(m, 'clip.bean', { label: 'night cut', author: 'me' });
  assert.equal(s.error, null);
  m = s.model;
  const e = m.entries.find((x) => x.name === 'clip.bean');
  assert.deepEqual([JSON.parse(e.text).label, JSON.parse(e.text).author], ['night cut', 'me']);
  assert.ok(setBean(m, 'clip.bean', { label: 'x'.repeat(65) }).error.includes('64'));
  m = removeEntry(m, 'clip.roll.funscript');
  const p = plan(m);
  assert.deepEqual(p.entries.map((x) => x.name), ['clip.mp4', 'clip.bean', 'clip.nohash.bean', 'wrong.bean', 'clip.funscript']);
  assert.ok(p.entries.find((x) => x.name === 'clip.bean').text);
  assert.equal(p.entries.find((x) => x.name === 'wrong.bean').path, 'D:/x/wrong.bean');
  checkPackManifest({ ...p.manifest, files: p.entries.map((x) => ({ ...x, size: 1, sha256: VIDEO_SHA })) });
  // the match each bean has against the pack's video, said the way the player says it
  const w = beanMatches(m).find((x) => x.name === 'wrong.bean');
  assert.equal(w.report.match, null);
  assert.match(w.report.text, /the bean is 25 fps and the video is 29\.97 fps/);
  assert.equal(beanMatches(m).find((x) => x.name === 'clip.bean').report.match, 'exact');
});

test('a signed bean is not edited; a pack with no bean or no funscript is refused with the reason', async () => {
  let m = await packModel();
  const signed = { ...JSON.parse(fx.bean), signature: { key: 'k' } };
  m = addScripts(m, [{ name: 'signed.bean', path: 'D:/x/s.bean', text: JSON.stringify(signed) }]).model;
  assert.match(setBean(m, 'signed.bean', { label: 'x' }).error, /signed/);
  const noBean = ['clip.bean', 'clip.nohash.bean', 'signed.bean'].reduce(removeEntry, m);
  assert.match(problems(noBean).join(' '), /needs at least one bean/);
  assert.throws(() => plan(noBean), /no bean/);
  const noScript = ['clip.funscript', 'clip.roll.funscript'].reduce(removeEntry, m);
  assert.match(problems(noScript).join(' '), /needs at least one funscript/);
  // a pack title (spec/paw.md 2.1): 1 to 128 characters, counted as characters, and no link
  assert.match(problems(setTitle(m, 'é'.repeat(129))).join(' '), /129 characters, and 128 is the most/);
  assert.equal(problems(setTitle(m, '🐾'.repeat(128))).length, 0);
  assert.match(problems(setTitle(m, 'see https://example.com')).join(' '), /can't hold ":\/\/"/);
});

test('a new video keeps the pack stem; moving the scripts shifts every point, drops what falls outside and refingerprints', async () => {
  let m = await packModel();
  m = linkVideo(m, { name: 'Better Copy.MKV', path: 'D:/x/Better Copy.MKV', size: 999 }, { durationMs: 3000, fps: [25, 1], size: 999, width: 640, height: 360 });
  const v = m.entries.find((e) => e.role === 'video');
  assert.deepEqual([v.name, v.path, v.picked], ['clip.mkv', 'D:/x/Better Copy.MKV', 'Better Copy.MKV']);
  assert.equal(moved(m).list.length, 0, 'nothing moves until it is asked for');
  m = setMap(m, { offsetMs: -1000, confidence: 0.9, apply: true });
  const mv = moved(m);
  assert.equal(mv.error, null);
  const bean = JSON.parse(mv.list.find((x) => x.name === 'clip.bean').text);
  assert.deepEqual(bean.fingerprint, { sha256: VIDEO_SHA, durationMs: 3000, fps: [25, 1], size: 999 });
  assert.deepEqual(bean.documents[0].paw.channels.stroke, [[0, 0], [1000, 1000], [2000, 0], [3000, 1000]]);
  assert.equal(bean.documents[0].paw.durationMs, 3000);
  assert.deepEqual(bean.documents[0].paw.sections, [{ name: 'loop', t0: 0, t1: 2000, label: 'the loop' }, { name: 'climax', t0: 2000, t1: 3000 }]);
  parseBean(bean);
  const fs = mv.list.find((x) => x.name === 'clip.funscript');
  assert.equal(fs.dropped, 1);
  assert.deepEqual(JSON.parse(fs.text).actions.map((a) => a.at), [0, 1000, 2000, 3000]);
  const p = plan(m);
  assert.equal(p.entries[0].path, 'D:/x/Better Copy.MKV');
  assert.equal(p.entries.find((x) => x.name === 'clip.bean').videoSha, true, 'Rust fills in the video\'s SHA-256');
  assert.deepEqual(p.manifest.video, { name: 'clip.mkv', durationMs: 3000, fps: 25, width: 640, height: 360, size: 999 });
  // through the offset, each bean covers part of the new video: matchBean's shape
  const shot = beanMatches(m)[0].shot;
  assert.deepEqual(shot, { match: 'perceptual', confidence: 0.9, offsetMs: -1000, scale: 1, coverage: 1, gaps: [] });
  assert.deepEqual(through(4004, { offsetMs: 500, confidence: 0.3 }, 6000), { match: null, confidence: 0.3, offsetMs: 500, scale: 1, coverage: 0.667, gaps: [[0, 500], [4504, 6000]] });
  assert.deepEqual(through(4000, { offsetMs: 0, scale: 1.01, confidence: 1 }, 6000).gaps, [[4040, 6000]]);
  // a video with no frame rate a page can read cannot give a bean its fingerprint
  const webm = setMap(linkVideo(m, { name: 'x.webm', path: 'D:/x.webm', size: 1 }, { durationMs: 3000, fps: null, size: 1 }), { offsetMs: 0, confidence: 1, apply: true });
  assert.match(moved(webm).error, /frame rate cannot be read/);
});

test('moving a document keeps its layers valid', () => {
  const { doc, dropped } = moveDoc(DOC, 2500, 4004);
  assert.equal(dropped, 5, '3 stroke and 2 roll points fall past 4004 ms');
  assert.deepEqual(doc.layers[0].keys.slice(0, 3), [[3500, 0], [3750, 150], [4000, -150]]);
  assert.deepEqual(doc.layers[0].keys.at(-1)[0], 4004, 'the layer runs to the end, interpolated');
  assert.deepEqual(doc.sections, [{ name: 'intro', t0: 2500, t1: 3300 }, { name: 'loop', t0: 3500, t1: 4004, label: 'the loop' }]);
  const gone = moveDoc(DOC, 99999, 4004);
  assert.equal(gone.doc.channels.stroke.length, 0);
  assert.equal(gone.doc.layers[1].keys.length, 1, 'a keyed layer keeps one key');
});

test('a moved script keeps its motion up to each edge: a point is added there, interpolated', () => {
  const { doc } = moveDoc({ format: 'paw', version: 1, channels: { stroke: [[0, 0], [1000, 1000], [2000, 0]] } }, -500, 1000);
  assert.deepEqual(doc.channels.stroke, [[0, 500], [500, 1000], [1000, 500]]);
  const f = {
    actions: [{ at: 0, pos: 0 }, { at: 1000, pos: 100 }, { at: 2000, pos: 0 }],
    axes: [{ id: 'roll', actions: [{ at: 400, pos: 20 }, { at: 600, pos: 40 }] }],
    metadata: { duration: 2, chapters: [{ name: 'a', startTime: '00:00:00.000', endTime: '00:00:00.400' }, { name: 'b', startTime: '00:00:00.800', endTime: '00:00:01.900' }], bookmarks: [{ name: 'x', time: '00:00:00.100' }, { name: 'y', time: '00:00:01.200' }] },
  };
  const { script, dropped } = moveFunscript(f, -500, 1000);
  assert.deepEqual(script.actions, [{ at: 0, pos: 50 }, { at: 500, pos: 100 }, { at: 1000, pos: 50 }]);
  assert.equal(dropped, 2 + 1, 'one main action each side and one roll action');
  assert.deepEqual(script.axes[0].actions, [{ at: 0, pos: 30 }, { at: 100, pos: 40 }]);
  assert.deepEqual(script.metadata.chapters, [{ name: 'b', startTime: '00:00:00.300', endTime: '00:00:01.000' }]);
  assert.deepEqual(script.metadata.bookmarks, [{ name: 'y', time: '00:00:00.700' }]);
  assert.equal(script.metadata.duration, 1, 'seconds, as it was');
  assert.equal(moveFunscript({ ...f, metadata: { duration: 2000 } }, -500, 1000).script.metadata.duration, 1000, 'ms, as it was');
});

test('an edit keeps the pack\'s 2.x version, and a title makes it at least 2.1; a new pack is 2.1', async () => {
  const m = await packModel();
  assert.equal(plan({ ...m, manifest: { ...m.manifest, version: '2.3' } }).manifest.version, '2.3');
  assert.equal(plan({ ...m, title: '', manifest: { ...m.manifest, version: '1.0' } }).manifest.version, '2.0');
  const t = plan({ ...m, title: ' A title ', manifest: { ...m.manifest, version: '2.0' } }).manifest;
  assert.deepEqual(Object.keys(t).slice(0, 3), ['format', 'version', 'title']);
  assert.deepEqual([t.version, t.title], ['2.1', 'A title']);
  const fresh = fromLoose({ name: 'scene.mp4', path: 'D:\\lib\\scene.mp4', size: 10 }, facts, []);
  assert.equal(plan({ ...fresh, entries: [...fresh.entries, ...m.entries.filter((e) => e.role !== 'video')] }).manifest.version, '2.1');
});

test('moving by a scale: every time becomes old x scale + offsetMs, rounded half to even, funscripts included', () => {
  const map = { offsetMs: -100, scale: 1.01 };
  const { doc } = moveDoc({ format: 'paw', version: 1, channels: { stroke: [[100, 0], [1050, 500], [2000, 1000]] }, sections: [{ name: 'intro', t0: 1000, t1: 2000 }] }, map, 5000);
  assert.deepEqual(doc.channels.stroke, [[1, 0], [960, 500], [1920, 1000]]);
  assert.deepEqual(doc.sections, [{ name: 'intro', t0: 910, t1: 1920 }]);
  const f = moveFunscript({ actions: [{ at: 50, pos: 0 }, { at: 1050, pos: 100 }], metadata: { bookmarks: [{ name: 'x', time: '00:00:01.000' }] } }, map, 5000).script;
  assert.deepEqual(f.actions, [{ at: 0, pos: 5 }, { at: 960, pos: 100 }], "50 lands at -50: cut at 0, interpolated");
  assert.deepEqual(f.metadata.bookmarks, [{ name: 'x', time: '00:00:00.910' }]);
});

test('Make a pack: the video and its scripts, <stem>.paw beside it, and a bean made from the funscripts', () => {
  const fun = fx.files[3].data.toString();
  let m = fromLoose({ name: 'scene.mp4', path: 'D:\\lib\\scene.mp4', size: 10 }, facts, [{ name: 'scene.funscript', path: 'D:\\lib\\scene.funscript', text: fun }, { name: 'scene.roll.funscript', path: 'D:\\lib\\scene.roll.funscript', text: fun }]);
  assert.equal(m.dest, 'D:\\lib\\scene.paw');
  assert.match(problems(m).join(' '), /needs at least one bean/);
  m = beanFromFunscripts(m, '2026-12-18').model;
  assert.deepEqual(problems(m), []);
  const b = m.entries.find((e) => e.name === 'scene.bean');
  assert.deepEqual(Object.keys(b.bean.documents[0].paw.channels), ['stroke', 'roll']);
  assert.equal(b.bean.fingerprint.sha256, VIDEO_SHA);
  const p = plan(m, m.dest, { now: '2026-12-18T00:00:00.000Z' });
  assert.deepEqual(p.entries.map((e) => [e.name, e.path ? 'path' : 'text']), [['scene.mp4', 'path'], ['scene.bean', 'text'], ['scene.funscript', 'path'], ['scene.roll.funscript', 'path']]);
  assert.equal(p.entries[1].videoSha, true);
  assert.equal(p.manifest.created, '2026-12-18T00:00:00.000Z');
  assert.equal(p.manifest.app.name, 'PawPlayer');
  assert.equal(p.src, null);
});

test('a webm or mkv is offered a re-encode, and the MP4 takes its place under the pack\'s stem', async () => {
  const mp4 = { path: 'C:/data/encodes/scene.1-2.mp4', size: 500, encoder: 'av1_nvenc' };
  const mp4Facts = { durationMs: 4004, fps: [30000, 1001], frames: 120, size: 500, width: 320, height: 180 };
  const fun = fx.files[3].data.toString();
  // (b) Make a pack from a loose webm: the pack still goes beside the webm, and the bean is moved at offset 0 and scale 1
  let m = fromLoose({ name: 'scene.webm', path: 'D:\\lib\\scene.webm', size: 900 }, { ...facts, fps: null, frames: undefined, size: 900 }, [{ name: 'scene.bean', path: 'D:\\lib\\scene.bean', text: fx.bean }, { name: 'scene.funscript', path: 'D:\\lib\\scene.funscript', text: fun }]);
  assert.deepEqual(encodeSource(m), { path: 'D:\\lib\\scene.webm', name: 'scene.webm' });
  let r = useEncoded(m, mp4, mp4Facts);
  assert.equal(r.same, true);
  m = setMap(r.model, sameMap({ offsetMs: 33, scale: 1.0001, confidence: 0.4, match: null }));
  assert.equal(encodeSource(m), null, 'an MP4 is not offered one');
  const v = m.entries.find((e) => e.role === 'video');
  assert.deepEqual([v.name, v.path, v.picked, v.encoder], ['scene.mp4', mp4.path, 'scene.webm', 'av1_nvenc']);
  assert.equal(m.dest, 'D:\\lib\\scene.paw');
  assert.deepEqual([m.map.offsetMs, m.map.scale, m.map.apply, m.map.found], [0, 1, true, 33], 'the alignment only confirms; what it found is kept to show');
  assert.equal(moved(m).error, null);
  const bean = JSON.parse(moved(m).list.find((x) => x.kind === 'bean').text);
  assert.deepEqual(bean.fingerprint, { sha256: VIDEO_SHA, durationMs: 4004, fps: [30000, 1001], frames: 120, size: 500 });
  assert.equal(plan(m).entries[0].path, mp4.path);
  assert.deepEqual(sameMap(null), { confidence: 0, found: null, offsetMs: 0, scale: 1, apply: true, same: true }, 'a failed alignment still maps one to one');
  // (c) a pack whose own video is a webm: read in place, as the pack's entry
  let pk = await packModel();
  pk = { ...pk, entries: pk.entries.map((e) => (e.role === 'video' ? { ...e, name: 'clip.webm', from: 'clip.webm' } : e)) };
  assert.deepEqual(encodeSource(pk), { path: 'D:/lib/clip.paw', entry: 'clip.webm', name: 'clip.webm' });
  assert.equal(useEncoded(pk, mp4, mp4Facts).same, true);
  // (a) a webm linked in place of the pack's video: its MP4 is aligned against the pack's old video as any MP4 is
  const ln = linkVideo(await packModel(), { name: 'New Copy.webm', path: 'D:/x/New Copy.webm', size: 9 }, { durationMs: 3000, fps: null, size: 9 });
  assert.deepEqual(encodeSource(ln), { path: 'D:/x/New Copy.webm', name: 'New Copy.webm' });
  r = useEncoded(ln, mp4, mp4Facts);
  assert.equal(r.same, false);
  assert.deepEqual(r.model.entries.filter((e) => e.role === 'video').map((e) => [e.name, e.picked]), [['clip.mp4', 'New Copy.webm']]);

  // the flow with ffmpeg mocked: progress gives the time left, the listener goes either way, ffmpeg's error is thrown
  const events = [];
  let t = 0, off = 0;
  const on = async (name, f) => { events.push(name); on.f = f; return () => off++; };
  const call = async (cmd, args) => {
    assert.deepEqual([cmd, args], ['encode_start', { path: 'D:/lib/clip.paw', entry: 'clip.webm' }]);
    t = 1000; on.f({ payload: { p: 0.01, speed: 2 } });
    t = 10000; on.f({ payload: { p: 0.25, speed: 2.5 } });
    return { path: mp4.path, encoder: 'libsvtav1', codec: 'AV1' };
  };
  const seen = [];
  const out = await reencode(encodeSource(pk), { call, on, onProgress: (x) => seen.push(x), now: () => t });
  assert.deepEqual(out, { path: mp4.path, encoder: 'libsvtav1', codec: 'AV1' });
  assert.deepEqual(seen, [{ p: 0.01, speed: 2, leftMs: null }, { p: 0.25, speed: 2.5, leftMs: 30000 }]);
  assert.deepEqual([events, off], [['encode-progress'], 1]);
  await assert.rejects(reencode(encodeSource(pk), { call: async () => { throw 'Re-encoding needs ffmpeg on the PATH.'; }, on }), /needs ffmpeg/);
  assert.equal(off, 2, 'the listener is removed after a failure too');
});

// ---- align.js ----

test('cuts: hash jumps of CUT_D bits between samples, then shots cuts (0 first, ascending, below the length)', () => {
  const a = '0123456789abcdef', b = 'fedcba9876543210';
  assert.equal(hashGap(BLANK_HASH, a), 32);
  assert.equal(hashGap(BLANK_HASH, BLANK_HASH), 0);
  assert.deepEqual(cutPairs([a, a, b, b, BLANK_HASH].map((hash, i) => ({ t: 125 + i * 250, hash }))), [[375, 625], [875, 1125]]);
  assert.deepEqual(shotCuts([5506.4, 1502, 1502, 9000], 9000), [0, 1502, 5506]);
});

test('Save gives a bean it writes the shots of its video: moved beans, a made one, and in Make a pack matching ones', async () => {
  const shots = { hash: 'dct64', cuts: [0, 1000, 2999, 3500], h: Array.from({ length: 4 }, () => ['0123456789abcdef', '0123456789abcdef', '0123456789abcdef']) };
  let m = await packModel();
  m = linkVideo(m, { name: 'b.mp4', path: 'D:/x/b.mp4', size: 9 }, { durationMs: 3000, fps: [25, 1], size: 9 });
  m = setMap(m, { offsetMs: -1000, scale: 1, confidence: 1, apply: true });
  assert.equal(needsShots(m), true);
  m = { ...m, shots };
  assert.equal(needsShots(m), false);
  const b = JSON.parse(moved(m).list.find((x) => x.name === 'clip.bean').text);
  assert.deepEqual(b.fingerprint.shots, { hash: 'dct64', cuts: [0, 1000, 2999], h: shots.h.slice(0, 3) }, 'cuts past the length dropped');
  const fun = fx.files[3].data.toString();
  let mk = fromLoose({ name: 'scene.mp4', path: 'D:\\lib\\scene.mp4', size: 10 }, facts, [{ name: 'scene.funscript', path: 'D:\\lib\\scene.funscript', text: fun }]);
  mk = beanFromFunscripts(mk, '2026-12-18').model;
  assert.equal(needsShots(mk), true);
  const p = plan({ ...mk, shots: { ...shots, cuts: [0, 1000, 2000, 3000] } });
  assert.deepEqual(parseBean(p.entries.find((e) => e.name === 'scene.bean').text).fingerprint.shots.cuts, [0, 1000, 2000, 3000]);
});

test('tags and characters as chips: a repeat ignoring case, a link, one too long and the 65th are refused', () => {
  let r = addChip([], '  Solo ');
  assert.deepEqual(r, { list: ['Solo'], error: '' });
  assert.deepEqual(addChip(r.list, ''), { list: ['Solo'], error: '' }, 'nothing typed, nothing added');
  assert.match(addChip(r.list, 'SOLO').error, /Solo is already there/);
  assert.match(addChip(r.list, 'https://x.y').error, /can't hold ":\/\/"/);
  assert.match(addChip(r.list, 'é'.repeat(65), 'character').error, /A character can have 64 characters at most/);
  assert.equal(addChip(r.list, '🐾'.repeat(64)).error, '', 'counted as characters');
  const full = Array.from({ length: 64 }, (_, i) => `t${i}`);
  assert.match(addChip(full, 'one more').error, /64 tags at most/);
  assert.equal(chipsProblem(full), '');
  assert.match(chipsProblem(['a', 'A']), /already there/);
  assert.equal(artistProblem('é'.repeat(128)), '');
  assert.match(artistProblem('é'.repeat(129)), /129 characters/);
  assert.match(artistProblem('a://b'), /can't hold/);
});

test('tags, artist and characters are written into paw.json beside the title, never into a bean, and a 2.0 pack becomes 2.1', async () => {
  const opened = await packModel();
  let m = setDetail(setDetail(setDetail(opened, 'tags', ['Solo', 'Animated']), 'artist', '  Studio X '), 'characters', ['Fox']);
  assert.ok(dirty(m, opened));
  const p = plan({ ...m, manifest: { ...m.manifest, version: '2.0' } });
  assert.deepEqual([p.manifest.version, p.manifest.tags, p.manifest.artist, p.manifest.characters], ['2.1', ['Solo', 'Animated'], 'Studio X', ['Fox']]);
  checkPackManifest({ ...p.manifest, files: p.entries.map((e) => ({ ...e, size: 0, sha256: VIDEO_SHA })) });
  assert.ok(p.entries.filter((e) => e.text).every((e) => !/Studio X/.test(e.text)), 'no bean holds them');
  // emptied, they are left out; a repeat is a problem Save is refused by
  const none = plan(setDetail(setDetail(setDetail(m, 'tags', []), 'artist', ' '), 'characters', [])).manifest;
  assert.deepEqual([none.tags, none.artist, none.characters], [undefined, undefined, undefined]);
  assert.match(problems(setDetail(m, 'characters', ['Fox', 'fox'])).join(' '), /already there/);
  // a pack opened with them has them; Make a pack starts empty
  const r = await readPack(new Blob([fx.pack]));
  const back = fromPack('D:/x.paw', { ...r, manifest: { ...r.manifest, ...p.manifest } }, new Map(), facts);
  assert.deepEqual([back.tags, back.artist, back.characters], [['Solo', 'Animated'], 'Studio X', ['Fox']]);
  assert.ok(!dirty(back, back));
});

test('a Stash scene alone: only its details, no file problems', () => {
  const m = fromStash({ title: 'x'.repeat(200), tags: ['Paw'], artist: 'Studio', characters: [] });
  assert.deepEqual(problems(m), [], 'a long Stash title is not a pack title');
  assert.ok(dirty(setDetail(m, 'tags', ['Paw', 'New']), m));
});

test('a list pasted as chips: split, repeats left out and counted, what is refused said', () => {
  assert.deepEqual(addChips(['Loop'], 'Night\r\nloop; Rain,\tFog'), { list: ['Loop', 'Night', 'Rain', 'Fog'], error: '', note: '3 tags added. 1 was there already.' });
  const r = addChips([], 'a, http://b, c');
  assert.deepEqual(r.list, ['a', 'c']);
  assert.match(r.error, /can't carry a link/);
  assert.match(addChips(['Loop'], 'loop').error, /Loop is already there/, 'one alone is refused as when typed');
  assert.deepEqual(addChips([], 'Fan made,').list, ['Fan made']);
});

test('completion: names that start with it, then a word that does, then the rest, the most used first; none it has', () => {
  const names = [['Slow motion', 1], ['Motion blur', 2], ['Emotion', 9], ['Mountain', 5], ['Loop', 3]];
  assert.deepEqual(suggest(names, 'mo').map((x) => x.name), ['Mountain', 'Motion blur', 'Slow motion', 'Emotion']);
  assert.deepEqual(suggest(names, 'MO', ['mountain']).map((x) => x.name), ['Motion blur', 'Slow motion', 'Emotion']);
  assert.deepEqual(suggest(names, '', [], 2).map((x) => x.name), ['Emotion', 'Mountain']);
});

test('scripts renamed, ordered and replaced: the plan copies from the old name, and the changes say each one', async () => {
  const opened = await packModel();
  const named = renameEntry(opened, 'clip.nohash.bean', ' clip.slow ');
  assert.equal(named.error, '');
  let m = named.model;
  assert.match(renameEntry(m, 'clip.bean', 'CLIP.slow').error, /CLIP\.slow\.bean is in the pack already/);
  assert.match(renameEntry(m, 'clip.bean', 'a/../b').error, /not a name a pack may hold/);
  assert.equal(renameEntry(m, 'clip.bean', ' ').model, m);
  m = moveEntry(m, 'clip.slow.bean', 0);
  assert.equal(moveEntry(m, 'clip.slow.bean', 0), m, 'nothing moved is no edit');
  assert.deepEqual(m.entries.map((e) => e.name), ['clip.mp4', 'clip.slow.bean', 'clip.bean', 'clip.funscript', 'clip.roll.funscript']);
  assert.deepEqual(plan(m).entries.slice(0, 3).map((e) => [e.name, e.from]), [['clip.mp4', 'clip.mp4'], ['clip.slow.bean', 'clip.nohash.bean'], ['clip.bean', 'clip.bean']]);
  assert.match(replaceEntry(m, 'clip.funscript', { name: 'x.bean', path: 'D:/x.bean', text: fx.bean }).error, /is not a \.funscript/);
  assert.match(replaceEntry(m, 'clip.bean', { name: 'x.bean', path: 'D:/x.bean', text: '{}' }).error, /x\.bean is refused/);
  m = replaceEntry(m, 'clip.bean', { name: 'x.bean', path: 'D:/x.bean', text: fx.wrong }).model;
  assert.equal(plan(m).entries.find((e) => e.name === 'clip.bean').path, 'D:/x.bean');
  m = setBean(m, 'clip.slow.bean', { label: 'Slow', author: '' }).model;
  m = removeEntry(addScripts(m, [{ name: 'dropped.funscript', text: fx.files[3].data.toString() }]).model, 'clip.roll.funscript');
  assert.ok(plan(m).entries.find((e) => e.name === 'dropped.funscript').text, 'a dropped file has no path, so its text is written');
  m = setDetail(setTitle(m, 'Night'), 'tags', ['A']);
  assert.deepEqual(changes(m, opened), ['Title: Night', 'Tags: +A', 'clip.nohash.bean renamed clip.slow.bean', 'clip.slow.bean: label Slow', 'clip.bean replaced by x.bean', 'dropped.funscript added', 'clip.roll.funscript removed', 'Scripts in another order']);
  assert.deepEqual(changes(opened, opened), []);
  // back by hand to what was opened is no change
  assert.equal(dirty(moveEntry(moveEntry(opened, 'clip.nohash.bean', 0), 'clip.nohash.bean', 1), opened), false);
});

test('another video in the changes, and the old one back', async () => {
  const opened = await packModel();
  let m = setTitle(linkVideo(opened, { name: 'hd.mp4', path: 'D:/x/hd.mp4', size: 9 }, { durationMs: 3000, fps: [25, 1], size: 9 }), 'New');
  m = setMap(m, { offsetMs: -1500, scale: 1, confidence: 1, apply: true });
  assert.deepEqual(changes(m, opened), ['Title: New', 'Video: hd.mp4', '4 scripts moved 1.5 s earlier, 9 points cut off']);
  assert.equal(moved(m), moved(setTitle(m, 'Newer')), 'a title typed does not move the scripts again');
  const back = keepVideo(m, opened);
  assert.deepEqual(changes(back, opened), ['Title: New']);
  assert.equal(back.video, opened.video);
});

test('what is drawn of a script: its speeds, axes and points, made once', async () => {
  const m = await packModel(), e = m.entries.find((x) => x.name === 'clip.bean'), r = motionOf(e);
  assert.deepEqual([r.axes.sort(), r.dur, r.buckets.length], [['roll', 'stroke'], 4000, 480]);
  assert.equal(motionOf(e), r);
  assert.equal(motionOf({ name: 'x.bean', kind: 'bean', error: 'no' }), null);
});

test('the shots of two videos paired, and what that comes to in words', () => {
  const H = ['0123456789abcdef', 'fedcba9876543210', '00ff00ff00ff00ff', 'ff00ff00f0f0f0f0', '0f0f0f0f33333333'], shots = (cuts, h) => ({ hash: 'dct64', cuts, h: h.map((i) => [H[i], H[i], H[i]]) });
  const old = { durationMs: 10000, shots: shots([0, 2000, 4000, 7000], [0, 1, 2, 3]) }, cut = { durationMs: 7000, shots: shots([0, 1000, 4000], [1, 2, 3]) };
  const l = lineUp(old, cut, { offsetMs: -3000, scale: 1 });
  assert.deepEqual(l.cuts, [[4000, 1000], [7000, 4000]], 'the cut before the new start is not looked for');
  assert.deepEqual(l.shots.map((x) => x.alike), [null, true, true, true]);
  assert.deepEqual(lineUp(old, { durationMs: 7000, shots: shots([0, 1000, 2500], [1, 4, 4]) }, { offsetMs: -3000, scale: 1 }), { cuts: [[4000, 1000], [7000, null]], extra: [2500], shots: l.shots.map((x, i) => ({ ...x, alike: [null, true, false, false][i] })) });
  const map = { offsetMs: -3000, scale: 1, found: -3000, confidence: 0.9, match: 'perceptual', old, new: cut };
  assert.deepEqual(verdict(map, 10000, 7000), { level: 'ok', head: 'The same video, 3.0 s cut from the start', facts: ['2 of 2 cuts found', '3 of 3 shots look the same'] });
  assert.equal(verdict(map, 10000, 11000).head, 'The same video, 3.0 s cut from the start, 4.0 s added at the end');
  assert.deepEqual(verdict({ ...map, offsetMs: -2960 }, 10000, 7000).facts.at(-1), '40 ms later than the offset found');
  assert.equal(verdict({ ...map, offsetMs: -2960 }, 10000, 7000).level, 'warn');
  assert.equal(verdict({ ...map, offsetMs: 0, found: 0, scale: 1.01 }, 10000, 10100).head, 'The same video, 1.00% slower');
  assert.equal(verdict({ offsetMs: 0, scale: 1, found: 0, confidence: 1, match: 'perceptual', old, new: old }, 10000, 10000).head, 'The same video, with the same timing');
  assert.deepEqual([verdict({ ...map, match: null, new: { ...cut, shots: shots([0, 1000, 4000], [4, 4, 4]) } }, 10000, 7000)].map((v) => [v.level, v.head]), [['warn', 'Probably another video']]);
  assert.equal(verdict({ offsetMs: 0, scale: 1, found: null, confidence: 0, old, new: cut }, 10000, 7000).level, 'bad');
  assert.match(verdict({ offsetMs: 0, scale: 1, found: null, confidence: 0, old: { durationMs: 1, shots: shots([0], [0]) }, new: cut }, 1, 7000).head, /no cut to compare by/);
  assert.equal(verdict(sameMap(null), 10000, 10000).head, 'The same video, frame for frame');
  assert.equal(verdict({ offsetMs: 0, scale: 1, found: null, confidence: 0, failed: 'why' }, 1, 1).level, 'warn');
});
