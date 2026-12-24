// The shot alignment (src/lib/align.js: each video's shots, then paw.js matchBean) on real decoded video, in headless
// Chromium: copies of one 28 s source with the first 5.5 s cut, letterboxed with the first 2.2 s cut, and with a 4 s tail
// added each land at their offset with high confidence; one slowed by 1% comes back as scale 1.01; an unrelated video and
// two videos behind one shared bumper come out low. Then beans moved by the mappings found (src/lib/edit.js) have their
// points where the new video has them, scale included. Headless, muted: no window, no sound.
// Run: node e2e/align.e2e.mjs
import { launch } from './guard.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildAlignFixtures } from './fixture.mjs';
import { moved, setMap } from '../src/lib/edit.js';
import { parseBean } from '../src/vendor/paw.js';

const vids = buildAlignFixtures();
const root = fileURLToPath(new URL('..', import.meta.url));
const types = { js: 'text/javascript', mp4: 'video/mp4', html: 'text/html' };
const server = createServer(async (q, r) => {
  const path = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  if (path === '/') return r.end('<!doctype html><title>align</title>');
  try { const b = await readFile(root + path); r.writeHead(200, { 'content-type': types[path.split('.').pop()] ?? 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404); r.end(); }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launch();
try {
  const page = await browser.newPage();
  await page.goto(base);
  const run = (to, from = 'src') => page.evaluate(async ([base, to, from]) => {
    const { alignVideos } = await import(`${base}/src/lib/align.js`);
    const blob = async (n) => (await fetch(`${base}/e2e/.out/align.${n}.mp4`)).blob();
    const t0 = performance.now();
    const r = await alignVideos(await blob(from), await blob(to), { frameMs: 1001 / 30 });
    return { ...r, cuts: `${r.old.shots.cuts.length - 1}/${r.new.shots.cuts.length - 1}`, ms: Math.round(performance.now() - t0) };
  }, [base, to, from]);
  const frame = 1001 / 30;
  const got = {};
  for (const [to, want] of [['cut', -5505], ['box', -2202], ['tail', 0]]) {
    const r = (got[to] = await run(to));
    console.log(`${to}: ${r.match}, offset ${r.offsetMs} ms (want ${want}), scale ${r.scale}, confidence ${r.confidence}, coverage ${r.coverage}, cuts old/new ${r.cuts}, ${r.ms} ms`);
    assert.ok(Math.abs(r.offsetMs - want) <= 1.5 * frame, `${to}: offset ${r.offsetMs}, want ${want}`);
    assert.ok(r.match === 'perceptual' && r.confidence >= 0.6, `${to}: ${r.match}, confidence ${r.confidence}`);
    assert.equal(r.scale, 1, `${to}: no speed difference`);
  }
  // a copy slowed by 1%: the cuts fall on a line of slope 1.01
  const slow = (got.slow = await run('slow'));
  console.log(`slow: ${slow.match}, offset ${slow.offsetMs}, scale ${slow.scale}, confidence ${slow.confidence}, cuts old/new ${slow.cuts}`);
  assert.ok(Math.abs(slow.scale - 1.01) < 0.002, `scale ${slow.scale}`);
  assert.ok(Math.abs(slow.offsetMs) <= 1.5 * frame && slow.confidence >= 0.6, `slow: offset ${slow.offsetMs}, confidence ${slow.confidence}`);
  const other = await run('other');
  console.log(`other: ${other.match}, offset ${other.offsetMs}, confidence ${other.confidence}, cuts old/new ${other.cuts}`);
  assert.ok(other.confidence < 0.3, `an unrelated video is low: ${other.confidence}`);
  // two different videos behind the same 3-shot bumper: its cuts match and the rest do not. matchBean's alike factor (the share
  // of mapped time whose shots look the same) leaves it no match, so Move is not ticked and the player won't play it
  const bumper = await run('bumper2', 'bumper1');
  console.log(`bumper: ${bumper.match}, offset ${bumper.offsetMs}, confidence ${bumper.confidence}, cuts old/new ${bumper.cuts}`);
  assert.equal(bumper.match, null, `a shared bumper is not a match: confidence ${bumper.confidence}`);

  // a bean moved by the offset found: its points land where the cut copy shows the same frames, and those before the cut
  // are dropped, with a point added at the new start
  const bean = parseBean(JSON.stringify({ format: 'bean', version: 1, fingerprint: { durationMs: 28028, fps: [30000, 1001] },
    documents: [{ apply: 'replace', paw: { format: 'paw', version: 1, channels: { stroke: [[1000, 0], [6000, 1000], [10000, 0], [27000, 500]] }, sections: [{ name: 'intro', t0: 0, t1: 7000 }] } }] }));
  const m = setMap({ entries: [{ name: 'a.bean', role: 'bean', bean }], video: { durationMs: 22522, fps: [30000, 1001], frames: 675, size: 1 } }, { ...got.cut, apply: true });
  const mv = moved(m);
  assert.equal(mv.error, null);
  const b = JSON.parse(mv.list[0].text), off = got.cut.offsetMs;
  // the stroke from 1000 to 6000 crosses the new start: a point at 0 keeps its motion
  assert.deepEqual(b.documents[0].paw.channels.stroke, [[0, Math.round((1000 * (-off - 1000)) / 5000)], [6000 + off, 1000], [10000 + off, 0], [27000 + off, 500]]);
  assert.deepEqual(b.documents[0].paw.sections, [{ name: 'intro', t0: 0, t1: 7000 + off }]);
  assert.equal(mv.list[0].dropped, 1);
  assert.equal(b.fingerprint.durationMs, 22522);
  // on the slowed copy every time is mapped by the scale too: new = old x scale + offsetMs, rounded half to even
  const ms = moved(setMap({ entries: [{ name: 'a.bean', role: 'bean', bean }], video: { durationMs: 28308, fps: [30000, 1001], size: 1 } }, { ...slow, apply: true }));
  const at = (t) => Math.round(t * slow.scale + slow.offsetMs);
  assert.deepEqual(JSON.parse(ms.list[0].text).documents[0].paw.channels.stroke.map((k) => k[0]), [1000, 6000, 10000, 27000].map(at));
  console.log('align e2e ok');
} finally {
  await browser.close();
  server.close();
}
