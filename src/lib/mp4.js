// mp4.js -- the frame rate, the frame count and the length of an MP4 / MOV video, read from its moov box, and the
// subtitles stored in it. A browser tells a page neither, and a bean's fingerprint needs the first.
// ponytail: MP4 / MOV only; a webm or mkv gives null and the match says it cannot compare the frame rate.

import { fpsRational } from '../vendor/paw.js';

const MOOV_MAX = 64 * 1024 * 1024;
const u32 = (v, o) => v.getUint32(o), type = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

// the boxes in v between a and b: [{type, a (payload start), b (box end)}]
function boxes(v, a, b) {
  const out = [];
  while (a + 8 <= b) {
    let size = u32(v, a), head = 8;
    if (size === 1) { size = Number(v.getBigUint64(a + 8)); head = 16; } else if (size === 0) size = b - a;
    if (size < head || a + size > b) break;
    out.push({ type: type(v, a + 4), a: a + head, b: a + size });
    a += size;
  }
  return out;
}

/** The frame rate as a bean's fingerprint has it: the average, frames over the track's length in seconds, as Pawscript
 *  takes it (ffprobe's avg_frame_rate) and writes it (fpsRational: NTSC and whole rates snapped, else thousandths). The
 *  most common frame step can differ from it on a video whose frames are not evenly spaced (29.72 against 29.721), and
 *  the match compares the two exactly. null without frames or a length. */
export const averageFps = (frames, seconds) => (frames > 0 && seconds > 0 ? fpsRational(frames / seconds) : null);

/** The moov box of an MP4 as a DataView, or null. */
async function moovOf(blob) {
  let at = 0;
  while (at + 8 <= blob.size) {
    const h = new DataView(await blob.slice(at, at + 16).arrayBuffer());
    let size = u32(h, 0), head = 8;
    if (size === 1) { size = Number(h.getBigUint64(8)); head = 16; } else if (size === 0) size = blob.size - at;
    if (size < head) return null;
    if (type(h, 4) === 'moov') return size > MOOV_MAX ? null : new DataView(await blob.slice(at + head, at + size).arrayBuffer());
    at += size;
  }
  return null;
}
const find = (list, t) => list.find((x) => x.type === t);
/** The tracks of a moov: [{kind ('vide', 'soun', 'sbtl'...), trak, timescale, dur, lang, table(name) -> its box in the stbl}]. */
const tracks = (moov) => boxes(moov, 0, moov.byteLength).filter((x) => x.type === 'trak').flatMap((trak) => {
  const mdia = find(boxes(moov, trak.a, trak.b), 'mdia'), m = mdia ? boxes(moov, mdia.a, mdia.b) : [], hdlr = find(m, 'hdlr'), mdhd = find(m, 'mdhd'), minf = find(m, 'minf');
  const stbl = minf && find(boxes(moov, minf.a, minf.b), 'stbl');
  if (!hdlr || !mdhd || !stbl) return [];
  const v1 = moov.getUint8(mdhd.a) === 1, l = moov.getUint16(mdhd.a + (v1 ? 32 : 20)), all = boxes(moov, stbl.a, stbl.b);
  return [{ kind: type(moov, hdlr.a + 8), trak, timescale: u32(moov, mdhd.a + (v1 ? 20 : 12)), dur: v1 ? Number(moov.getBigUint64(mdhd.a + 24)) : u32(moov, mdhd.a + 16),
    lang: String.fromCharCode(...[10, 5, 0].map((n) => ((l >> n) & 31) + 96)), table: (t) => find(all, t) }];
});

/** -> {fps: [num, den] (averageFps, else the most common frame step), frames, durationMs, subs} of the first video track, or
 *  null. subs: true when there are subtitles in the file (mp4Subs). */
export async function probeMp4(blob) {
  const moov = await moovOf(blob), all = moov ? tracks(moov) : [], v = all.find((x) => x.kind === 'vide' && x.table('stts'));
  if (!v) return null;
  const { timescale, dur } = v, stts = v.table('stts');
  let frames = 0, best = { n: 0, delta: 0 };
  for (let i = 0, n = u32(moov, stts.a + 4); i < n; i++) {
    const c = u32(moov, stts.a + 8 + i * 8), d = u32(moov, stts.a + 12 + i * 8);
    frames += c;
    if (c > best.n) best = { n: c, delta: d };
  }
  if (!timescale || !best.delta) return null;
  return { fps: averageFps(frames, dur / timescale) ?? [timescale, best.delta], frames, durationMs: Math.round((dur * 1000) / timescale), ...(all.some(isText(moov)) && { subs: true }) };
}

/** Where the keyframes of the first video track are, in s, each half a frame in so a seek there lands on it and decodes one
 *  frame; [] when the file does not say (every frame is one, a fragmented file, a webm). */
export async function keyTimes(blob) {
  const v = await moovOf(blob), k = v && tracks(v).find((x) => x.kind === 'vide' && x.table('stts')), stss = k?.table('stss');
  if (!stss || !k.timescale) return [];
  const stts = k.table('stts'), out = [], n = u32(v, stss.a + 4), runs = u32(v, stts.a + 4);
  // a frame shows its ctts after its place in the file, less where the edit list starts the track
  const ctts = k.table('ctts'), edts = find(boxes(v, k.trak.a, k.trak.b), 'edts'), elst = edts && find(boxes(v, edts.a, edts.b), 'elst');
  let late = ctts && u32(v, ctts.a + 4) ? u32(v, ctts.a + 12) : 0;
  if (elst && u32(v, elst.a + 4) === 1 && v.getUint8(elst.a) === 0) late -= Math.max(0, v.getInt32(elst.a + 12));
  let run = 0, first = 1, at = 0; // the run of stts that a frame is in, the number and the time of the run's first frame
  for (let i = 0; i < n; i++) {
    const f = u32(v, stss.a + 8 + i * 4);
    while (run < runs && f >= first + u32(v, stts.a + 8 + run * 8)) { const c = u32(v, stts.a + 8 + run * 8); at += c * u32(v, stts.a + 12 + run * 8); first += c; run++; }
    if (run >= runs) break;
    out.push((at + (f - first + 0.5) * u32(v, stts.a + 12 + run * 8) + late) / k.timescale);
  }
  return out;
}

// a track of timed text ('text' is a list of chapters there)
const isText = (moov) => (x) => { const d = ['sbtl', 'subt'].includes(x.kind) && x.table('stsd'); return !!d && type(moov, d.a + 12) === 'tx3g'; };
const NEAR = 1 << 20; // samples at most this far apart are read at once
/** The subtitles stored in an MP4 (tx3g): [{lang, cues: [{t0, t1, text}]}], ms. Their styles are left out. */
export async function mp4Subs(blob) {
  const moov = await moovOf(blob), out = [];
  for (const x of moov ? tracks(moov).filter(isText(moov)) : []) {
    const at = (t, i) => u32(moov, x.table(t).a + i), stsz = 'stsz', wide = !x.table('stco'), chunkAt = (c) => (wide ? Number(moov.getBigUint64(x.table('co64').a + 8 + c * 8)) : at('stco', 8 + c * 4));
    if (!x.table(stsz) || !x.table('stsc') || !x.table('stts') || (wide && !x.table('co64'))) continue;
    const same = at(stsz, 4), n = at(stsz, 8), samples = [];
    // where each sample is: runs of chunks with as many samples in each
    for (let r = 0, runs = at('stsc', 4), chunks = at(wide ? 'co64' : 'stco', 4); r < runs; r++) {
      const last = r + 1 < runs ? at('stsc', 8 + (r + 1) * 12) - 1 : chunks;
      for (let c = at('stsc', 8 + r * 12) - 1; c < last; c++) for (let k = at('stsc', 12 + r * 12), pos = chunkAt(c); k > 0 && samples.length < n; k--) {
        const size = same || at(stsz, 12 + samples.length * 4);
        samples.push({ pos, size });
        pos += size;
      }
    }
    let t = 0, i = 0;
    for (let r = 0, runs = at('stts', 4); r < runs; r++) for (let c = at('stts', 8 + r * 8), d = at('stts', 12 + r * 8); c > 0 && i < samples.length; c--, i++) { samples[i].t0 = t; t += d; samples[i].t1 = t; }
    const cues = [], text = samples.filter((s) => s.size > 2 && s.t1 > s.t0);
    for (let a = 0, b; a < text.length; a = b) {
      for (b = a + 1; b < text.length && text[b].pos >= text[b - 1].pos && text[b].pos - text[a].pos < NEAR;) b++;
      const from = text[a].pos, v = new DataView(await blob.slice(from, text[b - 1].pos + text[b - 1].size).arrayBuffer());
      for (const s of text.slice(a, b)) {
        const o = s.pos - from, len = Math.min(v.getUint16(o), s.size - 2), bytes = new Uint8Array(v.buffer, v.byteOffset + o + 2, len);
        const words = new TextDecoder(bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8').decode(bytes).trim();
        if (words) cues.push({ t0: (s.t0 * 1000) / x.timescale, t1: (s.t1 * 1000) / x.timescale, text: words });
      }
    }
    if (cues.length) out.push({ lang: x.lang, cues });
  }
  return out;
}
