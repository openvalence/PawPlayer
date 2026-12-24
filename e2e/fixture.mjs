// fixture.mjs -- a synthetic pack: a 4.004 s test video made by ffmpeg (120 frames at 30000/1001 fps, VP9 in an MP4 so a
// plain Chromium plays it), two beans, two funscripts, and a ZIP64 STORED .paw around them. Built once into e2e/.out/.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { bake, writeBean, packManifest, parse } from '../src/vendor/paw.js';

export const OUT = new URL('./.out/', import.meta.url);
const sha = (b) => createHash('sha256').update(b).digest('hex');

const ZERO = Buffer.alloc(64 << 20);
const zeroRuns = (n, f) => { for (let left = n; left > 0; left -= ZERO.length) f(ZERO.subarray(0, Math.min(left, ZERO.length))); };

/** A ZIP with ZIP64 records and every entry STORED, entries in the order given: its pieces, Buffers and {zeros: n} for an
 *  entry {name, zeros: n} of n zero bytes. With file, writeZipFile puts that file's n bytes there; the CRC stays the
 *  zeros', which the player never checks on a video (it checks the SHA-256, up to 256 MiB). */
function zipParts(entries) {
  const parts = [], cd = [];
  let at = 0n;
  const push = (b) => { parts.push(b); at += BigInt(b.length ?? b.zeros); };
  for (const { name, data, zeros, file } of entries) {
    let crc = 0;
    if (data) crc = crc32(data); else zeroRuns(zeros, (b) => { crc = crc32(b, crc); });
    const n = Buffer.from(name), size = BigInt(data ? data.length : zeros), lho = at;
    const h = Buffer.alloc(30 + n.length + 20);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(45, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(0xffffffff, 18); h.writeUInt32LE(0xffffffff, 22); h.writeUInt16LE(n.length, 26); h.writeUInt16LE(20, 28);
    n.copy(h, 30); h.writeUInt16LE(1, 30 + n.length); h.writeUInt16LE(16, 32 + n.length); h.writeBigUInt64LE(size, 34 + n.length); h.writeBigUInt64LE(size, 42 + n.length);
    push(h); push(data ?? { zeros, file });
    const c = Buffer.alloc(46 + n.length + 28);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(45, 4); c.writeUInt16LE(45, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(0xffffffff, 20); c.writeUInt32LE(0xffffffff, 24); c.writeUInt16LE(n.length, 28); c.writeUInt16LE(28, 30); c.writeUInt32LE(0xffffffff, 42);
    n.copy(c, 46); c.writeUInt16LE(1, 46 + n.length); c.writeUInt16LE(24, 48 + n.length);
    c.writeBigUInt64LE(size, 50 + n.length); c.writeBigUInt64LE(size, 58 + n.length); c.writeBigUInt64LE(lho, 66 + n.length);
    cd.push(c);
  }
  const cdAt = at, cdBuf = Buffer.concat(cd);
  push(cdBuf);
  const z = Buffer.alloc(56 + 20 + 22), eocd64 = at;
  z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE(45, 12); z.writeUInt16LE(45, 14);
  z.writeBigUInt64LE(BigInt(entries.length), 24); z.writeBigUInt64LE(BigInt(entries.length), 32); z.writeBigUInt64LE(BigInt(cdBuf.length), 40); z.writeBigUInt64LE(cdAt, 48);
  z.writeUInt32LE(0x07064b50, 56); z.writeBigUInt64LE(eocd64, 64); z.writeUInt32LE(1, 72);
  z.writeUInt32LE(0x06054b50, 76); z.writeUInt16LE(0xffff, 84); z.writeUInt16LE(0xffff, 86); z.writeUInt32LE(0xffffffff, 88); z.writeUInt32LE(0xffffffff, 92);
  push(z);
  return parts;
}
export const writeZip = (entries) => Buffer.concat(zipParts(entries));

function copyInto(fd, at, file) {
  const from = openSync(file, 'r'), b = Buffer.alloc(8 << 20);
  for (let n; (n = readSync(from, b)); at += n) writeSync(fd, b, 0, n, at);
  closeSync(from);
}
/** The same ZIP written to a file, a zero run left as a hole: the file is sparse, so a 4 GiB run costs no disk. */
export function writeZipFile(path, entries) {
  writeFileSync(path, '');
  try { execFileSync('fsutil', ['sparse', 'setflag', path], { stdio: 'ignore', windowsHide: true }); } catch { /* not NTFS: the zeros are written */ }
  const fd = openSync(path, 'r+');
  let at = 0;
  for (const p of zipParts(entries)) { if (p.zeros) { if (p.file) copyInto(fd, at, p.file); at += p.zeros; } else { writeSync(fd, p, 0, p.length, at); at += p.length; } }
  closeSync(fd);
}

export const DOC = {
  format: 'paw', version: 1,
  durationMs: 4004,
  meta: { creator: 'fixture', tool: 'e2e/fixture.mjs' },
  channels: {
    stroke: [[0, 1000], [1000, 0], [2000, 1000], [3000, 0], [4000, 1000]],
    roll: [[0, 500], [2000, 800], [4000, 500]],
  },
  layers: [
    { id: 'shake', kind: 'offset', label: 'Shake', keys: [[1000, 0], [1250, 150], [1500, -150], [1750, 150], [2000, 0]], enabled: false },
    { id: 'depth', kind: 'range', label: 'Depth', keys: [[0, 200, 800]] },
    { id: 'spurt', kind: 'orgasm@1' },
  ],
  controls: [
    { id: 'shake', type: 'bool', label: 'Shake', default: false, binds: [{ layer: 'shake', param: 'enabled' }] },
    { id: 'depth', type: 'number', label: 'Depth', default: 1, min: 0, max: 1, step: 0.05, binds: [{ layer: 'depth', param: 'strength' }] },
  ],
  presets: [
    { id: 'gentle', label: 'Gentle', values: { shake: false, depth: 0.5 } },
    { id: 'wild', label: 'Wild', values: { shake: true, depth: 1 } },
  ],
  defaultPreset: 'gentle',
  sections: [{ name: 'intro', t0: 0, t1: 800 }, { name: 'loop', t0: 1000, t1: 3000, label: 'the loop' }, { name: 'climax', t0: 3000, t1: 4004 }],
};

export function buildFixture() {
  mkdirSync(OUT, { recursive: true });
  const videoPath = new URL('clip.mp4', OUT);
  if (!existsSync(videoPath)) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30000/1001', '-frames:v', '120', '-c:v', 'libvpx-vp9', '-b:v', '150k', '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', videoPath.pathname.replace(/^\/([A-Za-z]:)/, '$1')]);
  }
  const video = readFileSync(videoPath);
  // the same clip as Stash's live /stream.mp4 sends it: a fragmented MP4 (frag_keyframe+empty_moov, as stream_transcode.go
  // asks ffmpeg for), a keyframe every 15 frames, so 8 fragments and no length in the moov
  const fragPath = new URL('clip.frag.mp4', OUT);
  if (!existsSync(fragPath)) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', videoPath.pathname.replace(/^\/([A-Za-z]:)/, '$1'), '-c:v', 'libvpx-vp9', '-b:v', '150k', '-g', '15', '-threads', '2', '-an', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', fragPath.pathname.replace(/^\/([A-Za-z]:)/, '$1')]);
  }
  const frag = readFileSync(fragPath);
  const fingerprint = { sha256: sha(video), durationMs: 4004, fps: [30000, 1001], frames: 120, size: video.length };
  const paw = parse(JSON.stringify(DOC));
  const bean = writeBean({ label: 'fixture cut', author: 'test', tool: 'fixture', created: '2026-12-14', fingerprint, documents: [{ apply: 'replace', paw }] });
  const coarse = writeBean({ label: 'no hash', fingerprint: { durationMs: 4004, fps: [30000, 1001], frames: 120 }, documents: [{ apply: 'replace', paw }] });
  const wrong = writeBean({ label: 'other video', fingerprint: { durationMs: 9000, fps: [25, 1] }, documents: [{ apply: 'replace', paw }] });
  const fs = bake(paw).funscripts;
  const script = (name) => Buffer.from(JSON.stringify(fs[name]));
  const files = [
    { name: 'clip.mp4', role: 'video', data: video },
    { name: 'clip.bean', role: 'bean', data: Buffer.from(bean) },
    { name: 'clip.nohash.bean', role: 'bean', data: Buffer.from(coarse) },
    { name: 'clip.funscript', role: 'script', data: script('stroke') },
    { name: 'clip.roll.funscript', role: 'script', data: script('roll') },
  ];
  const manifest = { ...packManifest({ created: '2026-12-14T12:00:00.000Z', app: { name: 'fixture', version: '0', commit: null }, video: { name: 'clip.mp4', durationMs: 4004, fps: 29.97, width: 320, height: 180, size: video.length } }),
    files: files.map((f) => ({ name: f.name, role: f.role, size: f.data.length, sha256: sha(f.data) })) };
  const pack = writeZip([{ name: 'paw.json', data: Buffer.from(JSON.stringify(manifest)) }, ...files]);
  const out = { video, frag, bean, coarse, wrong, manifest, files, pack, paths: {} };
  for (const [name, data] of [['clip.paw', pack], ['clip.bean', bean], ['clip.nohash.bean', coarse], ['clip.wrong.bean', wrong], ['clip.funscript', files[3].data]]) {
    const p = new URL(name, OUT);
    writeFileSync(p, data);
    out.paths[name] = p.pathname.replace(/^\/([A-Za-z]:)/, '$1');
  }
  out.paths['clip.mp4'] = videoPath.pathname.replace(/^\/([A-Za-z]:)/, '$1');
  return out;
}

/** A large pack: the fixture's files behind an entry of `fill` zero bytes (role "extra"). The default, 4 GiB + 1 MiB,
 *  puts the video past the 4 GiB mark, so every offset needs ZIP64. Sparse on disk; built once into e2e/.out/<name>.
 *  -> its path. */
export function buildBigPack(fx, name = 'big.paw', FILL = 2 ** 32 + 2 ** 20) {
  const path = new URL(name, OUT).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  if (existsSync(path) && statSync(path).size > FILL) return path;
  const h = createHash('sha256');
  zeroRuns(FILL, (b) => h.update(b));
  const fill = { name: 'filler.bin', role: 'extra', size: FILL, sha256: h.digest('hex') };
  const files = [fill, ...fx.manifest.files.filter((f) => f.name !== 'clip.nohash.bean' && f.name !== 'clip.roll.funscript')];
  const data = Object.fromEntries(fx.files.map((f) => [f.name, f.data]));
  const manifest = { ...fx.manifest, files };
  writeZipFile(path, [{ name: 'paw.json', data: Buffer.from(JSON.stringify(manifest)) }, ...files.map((f) => (f === fill ? { name: f.name, zeros: FILL } : { name: f.name, data: data[f.name] }))]);
  return path;
}

/** Videos for the shot alignment (src/lib/align.js), built once into e2e/.out/: a 28 s source of 8 test patterns at
 *  30000/1001 fps, and copies of it with the first 5.5 s cut, with a 4 s tail added, and letterboxed with the first 2.2 s
 *  cut, and slowed by 1% (a re-timed copy); plus an unrelated 20 s video of other patterns. VP9 in MP4, so a plain Chromium plays them. -> name -> path. */
export function buildAlignFixtures() {
  mkdirSync(OUT, { recursive: true });
  const p = (n) => new URL(n, OUT).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const R = 'r=30000/1001', S = 's=320x180';
  const enc = ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '300k', '-pix_fmt', 'yuv420p', '-an'];
  const concat = (out, parts) => {
    if (existsSync(p(out))) return;
    const inputs = parts.flatMap(([src, t]) => ['-t', String(t), '-f', 'lavfi', '-i', src]);
    const graph = parts.map((_, i) => `[${i}]scale=320:180,setsar=1,fps=30000/1001,format=yuv420p[v${i}]`).join(';') + ';' + parts.map((_, i) => `[v${i}]`).join('') + `concat=n=${parts.length}:v=1:a=0[o]`;
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', graph, '-map', '[o]', ...enc, p(out)]);
  };
  const SRC = [[`testsrc2=${S}:${R}`, 4], [`smptehdbars=${S}:${R}`, 3], [`mandelbrot=${S}:${R}`, 4], [`rgbtestsrc=${S}:${R}`, 3],
    [`cellauto=${S}:${R}:rule=30`, 4], [`testsrc=${S}:${R}`, 3], [`life=${S}:${R}:mold=10:ratio=0.3:seed=1`, 4], [`gradients=${S}:${R}:seed=3`, 3]];
  concat('align.src.mp4', SRC);
  concat('align.other.mp4', [[`zoneplate=${S}:${R}:kt2=2`, 4], [`colorchart=${R}`, 3], [`sierpinski=${S}:${R}:seed=5`, 5], [`colorspectrum=${S}:${R}`, 4], [`cellauto=${S}:${R}:rule=110`, 4]]);
  const from = (out, args) => { if (!existsSync(p(out))) execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, ...enc, p(out)]); };
  from('align.cut.mp4', ['-ss', '5.5', '-i', p('align.src.mp4')]);
  from('align.box.mp4', ['-ss', '2.2', '-i', p('align.src.mp4'), '-vf', 'scale=320:120,pad=320:180:0:30:black,setsar=1']);
  from('align.tail.mp4', ['-i', p('align.src.mp4'), '-t', '4', '-f', 'lavfi', '-i', `sierpinski=${S}:${R}:seed=9`, '-filter_complex', '[0]setsar=1[a];[1]setsar=1,format=yuv420p[b];[a][b]concat=n=2:v=1:a=0[o]', '-map', '[o]']);
  from('align.slow.mp4', ['-i', p('align.src.mp4'), '-vf', 'setpts=PTS*1.01', '-r', '30000/1001']);
  // two different videos behind one 4.5 s bumper of 3 shots: the bumper's cuts match, and nothing after them
  const BUMPER = [[`yuvtestsrc=${S}:${R}`, 1.5], [`haldclutsrc=level=6:${R}`, 1.5], [`pal100bars=${S}:${R}`, 1.5]];
  concat('align.bumper1.mp4', [...BUMPER, ...SRC.slice(0, 5)]);
  concat('align.bumper2.mp4', [...BUMPER, [`zoneplate=${S}:${R}:kt2=2`, 4], [`colorchart=${R}`, 3], [`sierpinski=${S}:${R}:seed=5`, 5], [`colorspectrum=${S}:${R}`, 4]]);
  return Object.fromEntries(['src', 'other', 'cut', 'box', 'tail', 'slow', 'bumper1', 'bumper2'].map((k) => [k, p(`align.${k}.mp4`)]));
}

/** A 30 s video with two audio tracks (English, Japanese), a funscript and an English .srt beside it, in a folder of their own. */
export function tracksFixture() {
  const dir = fileURLToPath(new URL('./.out/tracks/', import.meta.url)), at = (n) => `${dir}two tracks.${n}`, film = at('mp4');
  mkdirSync(dir, { recursive: true });
  if (!existsSync(film)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=640x360:r=24:d=30:speed=0.02:c0=0x1a2a6c:c1=0xb21f5f', '-f', 'lavfi', '-i', 'sine=f=300:d=30', '-f', 'lavfi', '-i', 'sine=f=500:d=30',
    '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-g', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=jpn', '-movflags', '+faststart', film]);
  writeFileSync(at('funscript'), JSON.stringify({ actions: Array.from({ length: 60 }, (_, i) => ({ at: i * 500, pos: i % 2 ? 90 : 10 })) }));
  writeFileSync(at('en.srt'), '1\n00:00:00,000 --> 00:00:30,000\nFirst line\nSecond line\n');
  return { dir, film, script: at('funscript'), subs: at('en.srt') };
}
