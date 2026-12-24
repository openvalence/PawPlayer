// LocalFile (src/lib/file.js), the desktop app's stand-in for a File: held against a real Blob of the same bytes, slice by
// slice, and read by the pack reader. Rust's side of it is media.rs (cargo test). Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { LocalFile, mediaUrl } from '../src/lib/file.js';
import { readPack, sha256 } from '../src/lib/load.js';
import { buildFixture } from '../e2e/fixture.mjs';

const fx = buildFixture();
let asked = [];
const disk = new Map([[3, Buffer.from('0123456789')], [4, fx.pack]]);
globalThis.window = { __TAURI_INTERNALS__: { async invoke(cmd, { id, start, end }) {
  asked.push([cmd, id, start, end]);
  const b = disk.get(id)?.subarray(start, end);
  if (!b) throw 'D:/a.mp4 changed since it was opened. Open it again.'; // Rust's errors come as plain strings
  return cmd === 'file_read' ? new Uint8Array(b).buffer : createHash('sha256').update(b).digest('hex');
} } };
const local = (id, name) => new LocalFile({ id, name, size: disk.get(id)?.length ?? 5, url: `http://127.0.0.1:7/t/${id}` });

test('slices as a Blob slices, whatever the bounds', async () => {
  const f = local(3, 'a.txt'), b = new Blob([disk.get(3)]);
  for (const [x, y] of [[], [0], [3], [2, 5], [-4], [-4, -1], [5, 2], [0, 99], [20, 30], [-99, 3], [0, 0]]) {
    const p = f.slice(x, y), q = b.slice(x, y);
    assert.equal(p.size, q.size, `${x}, ${y}`);
    assert.equal(await p.text(), await q.text(), `${x}, ${y}`);
    assert.equal(await p.slice(1, -1).text(), await q.slice(1, -1).text(), `a slice of ${x}, ${y}`);
  }
  assert.equal(f.name, 'a.txt');
  assert.equal(await sha256(f.slice(2, 5)), createHash('sha256').update('234').digest('hex'));
});

test('its address names the bytes and the type, never the path', () => {
  const f = local(3, 'a.mp4');
  assert.equal(mediaUrl(f), 'http://127.0.0.1:7/t/3/0-10');
  assert.equal(mediaUrl(f.slice(2).slice(1, 4, 'video/mp4')), 'http://127.0.0.1:7/t/3/3-6?type=video/mp4');
});

test('a pack is read by ranges: the video plays from its entry, and only a hash touches it', async () => {
  asked = [];
  const f = local(4, 'clip.paw'), r = await readPack(f);
  assert.deepEqual(r.files.map((x) => x.name), ['clip.mp4', 'clip.bean', 'clip.nohash.bean', 'clip.funscript', 'clip.roll.funscript']);
  const v = r.entries.get('clip.mp4'), at = fx.pack.indexOf(fx.video);
  assert.equal(new URL(v.url).pathname, `/t/4/${at}-${at + fx.video.length}`);
  // the first read is the end of the file, where a ZIP keeps its directory; in a pack this small the video is in reach of it
  const end = at + fx.video.length, reads = asked.filter(([cmd]) => cmd === 'file_read').slice(1);
  assert.ok(reads.length && reads.every(([, , a, b]) => b <= at || a >= end), 'no other read brings the video to the page');
  assert.ok(asked.some(([cmd, , a, b]) => cmd === 'file_sha256' && a === at && b === end), 'it is hashed in Rust');
});

test("Rust's refusal is an Error with its words", async () => {
  await assert.rejects(local(9, 'gone').arrayBuffer(), { name: 'Error', message: 'D:/a.mp4 changed since it was opened. Open it again.' });
});
