// The non-UI logic: Paw's conformance vectors through this player's wrappers, the ZIP and MP4 readers, a synthetic pack
// (test/fixture.mjs: a video made by ffmpeg, beans, funscripts) and the motion maths. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseBean, evaluate, parse, activeRect, frameHash, luma } from '../src/vendor/paw.js';
import { readZip } from '../src/lib/zip.js';
import { probeMp4, averageFps } from '../src/lib/mp4.js';
import { readPack, addFiles, emptySession, sourcesOf, docsOf, evaluateSource, matchReport, videoFacts, classify, sha256, channelOf, pickAfter, scriptRows, itemKey, mapSource } from '../src/lib/load.js';
import { frameClock, frameStep, STALE_MS } from '../src/lib/clock.js';
import { positionAt, graphPoints, heatBuckets, heatCss, scriptStats, sectionLanes, summarize, motionEnd, count, sectionTip } from '../src/lib/play.js';
import { buildFixture, writeZip, DOC } from '../e2e/fixture.mjs';

const fx = buildFixture();
const blob = (b) => new Blob([b]);
const dir = new URL('../packages/paw/vectors/', import.meta.url);
const vectors = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f, JSON.parse(readFileSync(new URL(f, dir), 'utf8'))]);

for (const [f, v] of vectors) {
  if (v.op === 'bean' && !v.error && !v.base) test(`vector ${f} through evaluateSource`, () => {
    assert.deepEqual(evaluateSource({ kind: 'bean', bean: parseBean(JSON.stringify(v.bean)) }, v.options), v.expect);
  });
  if (v.op === 'match') test(`vector ${f} through matchReport`, () => {
    const r = matchReport(parseBean(v.bean), v.video);
    const { text, ...rest } = r;
    assert.deepEqual(rest, v.expect);
    assert.equal(r.match === null, /does not match/.test(text), 'a refusal says so in words, a match does not');
  });
  if (v.op === 'hash') test(`vector ${f} through activeRect and frameHash, as align.js hashes a frame`, () => {
    const c = v.rgb && Buffer.from(v.rgb, 'hex'), g = v.gray ? Buffer.from(v.gray, 'hex') : Uint8Array.from({ length: v.w * v.h }, (_, i) => luma(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]));
    assert.deepEqual({ rect: activeRect(g, v.w, v.h), hash: frameHash(g, v.w, v.h) }, v.expect);
  });
  if (v.op === 'manifest' && v.error) test(`vector ${f}: readPack refuses it`, async () => {
    const zip = writeZip([{ name: 'paw.json', data: Buffer.from(JSON.stringify(v.manifest)) }]);
    await assert.rejects(readPack(blob(zip)), (e) => e.message.includes(v.error));
  });
}

test('a bean plays through a perceptual match: every time mapped by scale and offset, a shift\'s ms left alone', () => {
  const bean = parseBean(JSON.stringify({ format: 'bean', version: 1, fingerprint: { durationMs: 10000, fps: [25, 1] }, documents: [{ apply: 'replace', paw: { format: 'paw', version: 1,
    channels: { stroke: [[0, 0], [1000, 1000], [5000, 0]] }, layers: [{ id: 'late', kind: 'shift', t0: 1000, t1: 5000, ms: 40 }] } }] }));
  const src = { kind: 'bean', name: 'a.bean', bean };
  assert.equal(mapSource(src, { match: 'coarse', offsetMs: 0, scale: 1 }, 10000), src);
  assert.equal(mapSource(src, { match: null, offsetMs: 500, scale: 1 }, 10000), src, 'a guess is not played through');
  const d = docsOf(mapSource(src, { match: 'perceptual', offsetMs: -500, scale: 1.01 }, 10000))[0];
  assert.deepEqual(d.channels.stroke, [[0, 495], [510, 1000], [4550, 0]]);
  assert.deepEqual([d.layers[0].t0, d.layers[0].t1, d.layers[0].ms], [510, 4550, 40]);
  assert.deepEqual(evaluateSource(mapSource(src, { match: 'perceptual', offsetMs: -500, scale: 1.01 }, 10000)).channels.stroke[0], [0, 495]);
});

test('the vendored paw.js is the Paw repository file, unchanged', () => {
  const read = (u) => readFileSync(new URL(u, import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // a checkout with core.autocrlf has CRLF
  assert.equal(read('../src/vendor/paw.js'), read('../packages/paw/lib/paw.js'));
});

test('zip: reads ZIP64 STORED entries in order, each a slice of the pack', async () => {
  const z = await readZip(blob(fx.pack));
  assert.deepEqual(z.map((e) => e.name), ['paw.json', ...fx.files.map((f) => f.name)]);
  assert.deepEqual(Buffer.from(await z[1].blob.arrayBuffer()), fx.video);
});
test('zip: refuses a file that is not a ZIP and a deflated entry', async () => {
  await assert.rejects(readZip(blob(Buffer.from('not a zip at all, just text'))), /not a ZIP/);
  const zip = Buffer.from(writeZip([{ name: 'a.txt', data: Buffer.from('hello') }]));
  zip.writeUInt16LE(8, 8); // the local header's method
  const cd = zip.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  zip.writeUInt16LE(8, cd + 10);
  await assert.rejects(readZip(blob(zip)), /compressed/);
});

test('mp4: the frame rate, the frame count and the length of the generated video', async () => {
  assert.deepEqual(await probeMp4(blob(fx.video)), { fps: [30000, 1001], frames: 120, durationMs: 4004 });
  assert.equal(await probeMp4(blob(Buffer.from('definitely not an mp4 file'))), null);
  // a bean's fps is the average, as Pawscript writes it: 5944 frames over 200 s is 29.72 fps by its common step but
  // 29.721 as an average of uneven frames (a video that showed 29.721 against 29.72 and failed the match)
  assert.deepEqual(averageFps(29721, 1000), [29721, 1000]);
  assert.deepEqual(averageFps(120, 4.004), [30000, 1001]);
  assert.deepEqual(averageFps(1500, 60), [25, 1]);
  assert.equal(averageFps(0, 4), null);
});

test('pack: manifest checked, every entry present and hashed', async () => {
  const p = await readPack(blob(fx.pack));
  assert.equal(p.format, 'paw');
  assert.equal(p.major, 2);
  assert.deepEqual(p.files.map((f) => f.role), ['video', 'bean', 'bean', 'script', 'script']);
  assert.ok(p.files.every((f) => f.state === 'checked'));
});
test('pack: a changed byte, a missing entry and a manifest that is not first are refused in words', async () => {
  const bad = Buffer.from(fx.pack);
  bad[bad.indexOf(Buffer.from('"label":"fixture cut"')) + 10] ^= 1;
  await assert.rejects(readPack(blob(bad)), /clip\.bean fails its SHA-256 check/);
  const m = { ...fx.manifest, files: [...fx.manifest.files, { name: 'ghost.bean', role: 'bean', size: 1, sha256: '0'.repeat(64) }] };
  const gone = writeZip([{ name: 'paw.json', data: Buffer.from(JSON.stringify(m)) }, ...fx.files]);
  await assert.rejects(readPack(blob(gone)), /ghost\.bean is listed in the manifest but not in the pack/);
  await assert.rejects(readPack(blob(writeZip([fx.files[0]]))), /first entry is not paw\.json/);
});

test('files: a pack opens with its video, probed, and every bean and funscript', async () => {
  const s = await addFiles(emptySession(), [{ name: 'clip.paw', blob: blob(fx.pack) }]);
  assert.deepEqual(s.notes, []);
  assert.equal(s.video.name, 'clip.mp4');
  assert.deepEqual(s.video.probe.fps, [30000, 1001]);
  assert.deepEqual(sourcesOf(s).map((x) => x.name), ['clip.bean', 'clip.nohash.bean', 'clip.funscript'], 'the roll is part of clip.funscript');
  assert.equal(s.pack.files.length, 5);
});
test('files: classify tells a pack from its bytes, not its name', async () => {
  assert.equal(await classify({ name: 'whatever.bin', blob: blob(fx.pack) }), 'pack');
  assert.equal(await classify({ name: 'a.bean', blob: blob('{}') }), 'bean');
  assert.equal(await classify({ name: 'a.txt', blob: blob('x') }), null);
});
test('files: a bean then its video; the match is exact, then coarse, then refused in words', async () => {
  const facts = async (name) => {
    const s = await addFiles(await addFiles(emptySession(), [{ name, blob: blob(name === 'clip.bean' ? fx.bean : name === 'clip.nohash.bean' ? fx.coarse : fx.wrong) }]), [{ name: 'clip.mp4', blob: blob(fx.video) }]);
    s.video.sha256 = await sha256(s.video.blob);
    return { s, bean: s.beans[0].bean, facts: videoFacts(s.video, 4004) };
  };
  let r = await facts('clip.bean');
  assert.equal(matchReport(r.bean, r.facts).match, 'exact');
  r = await facts('clip.nohash.bean');
  assert.match(matchReport(r.bean, r.facts).text, /\(confidence 0\.7\)\. The bean has no SHA-256 to compare\.$/);
  r = await facts('clip.bean');
  r.facts.sha256 = undefined;
  assert.match(matchReport(r.bean, r.facts).text, /\(confidence 0\.9\)\. The video's SHA-256 was not computed\.$/, 'the coarse text names the reason there is no SHA-256 match');
  r.facts.sha256 = '0'.repeat(64);
  assert.match(matchReport(r.bean, r.facts).text, /The video's SHA-256 is not the bean's\.$/);
  r = await facts('clip.wrong.bean');
  const m = matchReport(r.bean, r.facts);
  assert.equal(m.match, null);
  assert.match(m.text, /bean is 25 fps and the video is 29\.97 fps/);
});
test('files: no frame rate to compare says so', () => {
  const m = matchReport(parseBean(fx.coarse), { durationMs: 4004, fps: null });
  assert.match(m.text, /frame rate of this video cannot be read/);
});
test('files: a plain funscript takes its channel from the name; junk is named in the notes', async () => {
  const s = await addFiles(emptySession(), [{ name: 'clip.roll.funscript', blob: blob(fx.files[4].data) }, { name: 'bad.funscript', blob: blob('{nope') }, { name: 'x.txt', blob: blob('x') }]);
  assert.deepEqual(Object.keys(sourcesOf(s)[0].doc.channels), ['roll']);
  assert.equal(s.notes.length, 2);
  assert.ok(s.notes.every((n) => /^(bad\.funscript|x\.txt):/.test(n)));
});

test('evaluate: presets and controls change the motion; an unknown layer kind is reported', async () => {
  const s = await addFiles(emptySession(), [{ name: 'clip.bean', blob: blob(fx.bean) }]);
  const src = sourcesOf(s)[0];
  const base = evaluateSource(src, [{ preset: 'wild' }]);
  const gentle = evaluateSource(src, [{ preset: 'gentle' }]);
  assert.notDeepEqual(base.channels.stroke, gentle.channels.stroke);
  assert.deepEqual(base.skipped, [{ document: 0, id: 'spurt', kind: 'orgasm@1' }]);
  assert.deepEqual(evaluateSource(src, [{ preset: 'wild' }]).channels, evaluate(parse(JSON.stringify(DOC)), { preset: 'wild' }).channels);
  assert.throws(() => evaluateSource(src, [{ controls: { nope: 1 } }]), /no control/);
  assert.equal(docsOf(src).length, 1);
});

test('motion: the position at a time, the graph window, the strip', () => {
  const ch = { stroke: DOC.channels.stroke };
  assert.equal(positionAt(ch, 'stroke', 500), 500);
  assert.equal(positionAt(ch, 'stroke', 1000), 0);
  assert.equal(positionAt(ch, 'nope', 0), null);
  assert.equal(positionAt({ stroke: [] }, 'stroke', 0), null);
  assert.equal(graphPoints(ch.stroke, 0, 2000, 200, 100), '0.0,0.0 100.0,100.0 200.0,0.0');
  assert.equal(graphPoints([], 0, 1, 1, 1), '');
  const heat = heatBuckets(ch.stroke, 4000, 4);
  assert.deepEqual(heat, [100, 100, 100, 100]); // 1000 units over 1000 ms is 100 units a second
  assert.match(heatCss(heat), /^linear-gradient\(90deg, color-mix/);
  assert.equal(heatCss(heatBuckets([], 4000, 4)), 'linear-gradient(90deg, var(--bg-sunken) 0.00% 100.00%)');
  assert.equal(motionEnd(DOC.channels), 4000);
});
test('motion: overlapping sections get their own lanes', () => {
  const l = sectionLanes([{ name: 'a', t0: 0, t1: 10 }, { name: 'b', t0: 5, t1: 20 }, { name: 'c', t0: 10, t1: 15 }]);
  assert.deepEqual(l.map((x) => x.lane), [0, 1, 0]);
});
test('summary: layers grouped by kind, sections, controls and presets', () => {
  const s = summarize(parse(JSON.stringify(DOC)));
  assert.deepEqual(s.layerKinds.map((k) => [k.kind, k.layers.length]), [['offset', 1], ['range', 1], ['orgasm@1', 1]]);
  assert.equal(s.layerKinds[0].layers[0].enabled, false);
  assert.deepEqual(s.channels.map((c) => c.name), ['stroke', 'roll']);
  assert.equal(s.sections.length, 3);
  assert.equal(s.presets[0].controls, 2);
  assert.equal(s.defaultPreset, 'gentle');
});

test('sectionTip: at most 60 characters, a long label cut with an ellipsis', () => {
  assert.equal(sectionTip('climax', 65000, 70500), 'climax, 1:05.0 to 1:10.5');
  const long = sectionTip('x'.repeat(128), 0, 3600000);
  assert.equal(long.length, 60);
  assert.match(long, /^x+…, 0:00.0 to 60:00.0$/);
});
test('count: one is singular', () => {
  assert.equal(count(1, 'keyframe'), '1 keyframe');
  assert.equal(count(0, 'value'), '0 values');
  assert.equal(count(2, 'value'), '2 values');
});
test('channelOf: only a known axis name is a channel', () => {
  assert.equal(channelOf('scene.roll.funscript'), 'roll');
  assert.equal(channelOf('scene.Surge.funscript'), 'surge');
  assert.equal(channelOf('scene.L0.funscript'), 'stroke');
  assert.equal(channelOf('scene.r2.funscript'), 'pitch');
  assert.equal(channelOf('scene.final.funscript'), 'stroke');
  assert.equal(channelOf('scene.constructor.funscript'), 'stroke');
  assert.equal(channelOf('scene.funscript'), 'stroke');
});
test('pickAfter: the newest script dropped is picked; a video or a pack changes nothing / resets', async () => {
  const f = (name, data) => ({ name, blob: blob(data) });
  const one = [f('a.funscript', fx.files[4].data)], two = [f('b.funscript', fx.files[4].data), f('c.funscript', fx.files[4].data)];
  const s0 = emptySession(), s1 = await addFiles(s0, one), s2 = await addFiles(s1, two);
  assert.equal(pickAfter(s0, s1, one, ''), 'a.funscript');
  assert.equal(pickAfter(s1, s2, two, 'a.funscript'), 'c.funscript');
  const junk = [f('x.txt', 'x'), f('bad.funscript', '{nope')], s3 = await addFiles(s2, junk);
  assert.equal(pickAfter(s2, s3, junk, 'a.funscript'), 'a.funscript');
  const pk = [f('clip.paw', fx.pack)], s4 = await addFiles(s3, pk);
  assert.equal(pickAfter(s3, s4, pk, 'c.funscript'), '');
  const re = await addFiles(s2, [f('a.funscript', fx.files[4].data)]);
  assert.equal(re.video, s2.video);
});

test('clock: the last frame plus the wall time since it, times the rate, for at most one frame interval', () => {
  const c = frameClock(), now = (wall, rate = 1, cur = 0) => c.now(wall, rate, cur, true, true);
  assert.equal(now(0, 1, 120), 120, 'no frame yet: currentTime');
  c.frame(1000, 5000);
  assert.equal(now(5010), 1010);
  assert.equal(now(5040), 1040);
  assert.equal(now(5100), 1050, 'one frame interval at most, 50 ms until two frames are seen');
  c.frame(1033, 5033);
  assert.equal(now(5043), 1050, 'held: the frame before had been extrapolated to 1050');
  assert.equal(now(5060), 1060);
  assert.equal(now(5100), 1066, 'the interval is now 33 ms');
  assert.equal(c.now(5100 + STALE_MS + 1, 1, 2000, true, true), 2000, 'a stale frame: currentTime');
  assert.equal(c.now(6000, 1, 1500, false, true), 1500, 'paused: currentTime, and it may go back');
  c.jump();
  assert.equal(now(6000, 1, 300), 300, 'a seek goes back');
});

test('clock: never goes back while it plays, across a late frame, a rate change and the first frame after play', () => {
  const c = frameClock(), per = 1001 / 30, out = [];
  let media = 0, wall = 1000, rate = 1, cur = 0, next = wall;
  const at = (w) => out.push(c.now(w, rate, cur, true, true));
  for (let w = 1000; w < 4000; w += 5) {
    if (w === 2000) { rate = 2; c.forget(); } // ratechange
    if (w === 3000) { rate = 0.5; c.forget(); }
    if (w >= next) { // a frame; every tenth one shows 60 ms late, the media time it reports is still its own
      media += per; cur = media + 7; // currentTime runs a little ahead of the frame on screen
      const late = Math.round(media / per) % 10 === 0 ? 60 : 0;
      c.frame(media, next + late);
      next += per / rate + late;
    }
    at(w);
  }
  for (let i = 1; i < out.length; i++) assert.ok(out[i] >= out[i - 1], `back from ${out[i - 1]} to ${out[i]} at sample ${i}`);
  assert.ok(out.at(-1) > 2500, `and it moves: ${out.at(-1)}`);
});

test('frameStep: the middle of the next or previous frame, never before 0', () => {
  const ntsc = [30000, 1001], per = 1001 / 30;
  assert.equal(frameStep(0, [25, 1], 1), 60);
  assert.equal(frameStep(60, [25, 1], 1), 100);
  assert.equal(frameStep(100, [25, 1], -1), 60);
  assert.equal(frameStep(80, [25, 1], 1), 140, 'from a frame boundary: the frame that starts there, then the next');
  assert.equal(frameStep(0, [25, 1], -1), 0);
  let ms = 0;
  for (let i = 0; i < 100; i++) ms = frameStep(ms, ntsc, 1);
  assert.ok(Math.abs(ms - 100.5 * per) < 1e-6, '100 steps at 29.97 fps land in frame 100');
  for (let i = 0; i < 100; i++) ms = Math.round(frameStep(ms, ntsc, -1)); // the player seeks to whole ms
  assert.ok(Math.abs(ms - 0.5 * per) < 1, 'and 100 back land in frame 0');
});

test('scriptRows: label, author, axes and match per script; itemKey per item', async () => {
  const s = await addFiles(emptySession(), [{ name: 'clip.paw', blob: blob(fx.pack) }, { name: 'clip.wrong.bean', blob: blob(fx.wrong) }]);
  const facts = videoFacts(s.video, 4004);
  assert.deepEqual(scriptRows(sourcesOf(s), facts), [
    { name: 'clip.bean', label: 'fixture cut', author: 'test', axes: ['stroke', 'roll'], match: 'exact' },
    { name: 'clip.nohash.bean', label: 'no hash', author: null, axes: ['stroke', 'roll'], match: 'coarse' },
    { name: 'clip.wrong.bean', label: 'other video', author: null, axes: ['stroke', 'roll'], match: null },
    { name: 'clip.funscript', label: 'clip.funscript', author: null, axes: ['stroke', 'roll'], match: undefined },
  ]);
  assert.equal(scriptRows(sourcesOf(s), null)[0].match, undefined, 'no video, no match');
  assert.equal(itemKey(s), 'paw:clip.paw:2026-12-14T12:00:00.000Z');
  assert.equal(itemKey({ ...emptySession(), video: { name: 'a.mp4', blob: blob(new Uint8Array(3)) } }), 'video:a.mp4:3');
  assert.equal(itemKey({ ...s, stash: { base: 'http://stash:9999', id: '7' } }), 'stash:http://stash:9999/7');
  assert.equal(itemKey(emptySession()), null);
  assert.equal(itemKey({ ...emptySession(), beans: [{ name: 'b.bean' }], funscripts: [{ name: 'a.roll.funscript' }, { name: 'a.funscript' }] }), 'script:a.funscript', 'scripts with no video: the first name, as the scan keys them');
});

test('script stats: strokes from turn to turn, speeds while it moves', () => {
  // up and down 100% in 500 ms each, four times, a pause of 4 s, then two slow halves
  const K = [[0, 0], [500, 1000], [1000, 0], [1500, 1000], [2000, 0], [6000, 0], [7000, 500], [8000, 0]];
  assert.deepEqual(scriptStats(K), { strokes: 6, perMin: 90, length: 83, mean: 125, top: 200, moving: 0.5 });
  assert.equal(scriptStats([[0, 5], [100, 5]]), null);
  assert.equal(scriptStats([]), null);
  // a stroke in two parts is one stroke
  assert.equal(scriptStats([[0, 0], [100, 300], [300, 1000], [500, 0]]).strokes, 2);
});
