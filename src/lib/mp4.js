// mp4.js -- the frame rate, the frame count and the length of an MP4 / MOV video, read from its moov box. A browser
// does not tell a page the frame rate, and a bean's fingerprint needs it.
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

/** -> {fps: [num, den] (averageFps, else the most common frame step), frames, durationMs} of the first video track, or null. */
export async function probeMp4(blob) {
  let at = 0, moov = null;
  while (at + 8 <= blob.size && !moov) {
    const h = new DataView(await blob.slice(at, at + 16).arrayBuffer());
    let size = u32(h, 0), head = 8;
    if (size === 1) { size = Number(h.getBigUint64(8)); head = 16; } else if (size === 0) size = blob.size - at;
    if (size < head) return null;
    if (type(h, 4) === 'moov') {
      if (size > MOOV_MAX) return null;
      moov = new DataView(await blob.slice(at + head, at + size).arrayBuffer());
    }
    at += size;
  }
  if (!moov) return null;
  const find = (list, t) => list.find((x) => x.type === t);
  for (const trak of boxes(moov, 0, moov.byteLength).filter((x) => x.type === 'trak')) {
    const mdia = find(boxes(moov, trak.a, trak.b), 'mdia');
    if (!mdia) continue;
    const m = boxes(moov, mdia.a, mdia.b), hdlr = find(m, 'hdlr'), mdhd = find(m, 'mdhd'), minf = find(m, 'minf');
    if (!hdlr || !mdhd || !minf || type(moov, hdlr.a + 8) !== 'vide') continue;
    const stbl = find(boxes(moov, minf.a, minf.b), 'stbl'), stts = stbl && find(boxes(moov, stbl.a, stbl.b), 'stts');
    if (!stts) continue;
    const v1 = moov.getUint8(mdhd.a) === 1, timescale = u32(moov, mdhd.a + (v1 ? 20 : 12));
    const dur = v1 ? Number(moov.getBigUint64(mdhd.a + 24)) : u32(moov, mdhd.a + 16);
    let frames = 0, best = { n: 0, delta: 0 };
    for (let i = 0, n = u32(moov, stts.a + 4); i < n; i++) {
      const c = u32(moov, stts.a + 8 + i * 8), d = u32(moov, stts.a + 12 + i * 8);
      frames += c;
      if (c > best.n) best = { n: c, delta: d };
    }
    if (!timescale || !best.delta) return null;
    return { fps: averageFps(frames, dur / timescale) ?? [timescale, best.delta], frames, durationMs: Math.round((dur * 1000) / timescale) };
  }
  return null;
}
