// align.js -- where a bean's time lands in another copy of its video, by the perceptual layer of spec/bean.md: each video
// is described as its shots (fingerprint.shots: the cuts, and the dct64 hash of the frames 25, 50 and 75 % through each
// shot), and the vendored matchBean finds the mapping, video ms = bean ms x scale + offsetMs, and how sure it is. The
// shots are measured here, in the page, with no ffmpeg:
//  1. The video is sampled through a hidden <video>: a 128 px wide gray frame (paw.js luma) every dt ms (dt = 250 ms, or
//     the length / 120 for a video over 30 s), so finding the cuts costs at most 120 grabs.
//  2. Two samples in a row whose dct64 hashes are CUT_D bits or more apart bracket a cut. It is found to the frame by
//     bisection (about 4 grabs at dt = 250 ms). One that is not a hard cut (a fade, fast motion) is not a cut: its time
//     is only good to the sample, and the matcher's line fit through such times found a 0.1 % speed difference in
//     copies that have none.
//  3. Each shot's three frames (paw.js shotTimes) are grabbed and hashed (paw.js frameHash, which crops each frame to its
//     active picture, so letterbox bars are trimmed).
// No pure function here touches the DOM; the sampler does.
import { frameHash, shotTimes, hashDistance, matchBean, luma, BLANK_HASH } from '../vendor/paw.js';
import { frameVideo } from './file.js';

export const CUT_D = 22, MAX_SAMPLES = 120;
const GRID_W = 128;

// ---- pure ----

/** The bits two dct64 hashes differ in; a blank frame differs from anything by 32 and from blank by 0. */
export const hashGap = (a, b) => (a === BLANK_HASH || b === BLANK_HASH ? (a === b ? 0 : 32) : hashDistance(a, b));

/** The cuts between samples [{t, hash}]: [[ta, tb]] for each pair in a row whose hashes are CUT_D bits or more apart. */
export const cutPairs = (samples) => samples.slice(1).flatMap((s, i) => (hashGap(samples[i].hash, s.hash) >= CUT_D ? [[samples[i].t, s.t]] : []));

/** Cut times (ms, any order) as fingerprint.shots cuts for a video durMs long: integers, 0 first, strictly ascending, each
 *  below durMs. */
export const shotCuts = (times, durMs) => [...new Set([0, ...times.map(Math.round)])].filter((t) => t >= 0 && t < durMs).sort((a, b) => a - b);

// ---- the sampler (a page with a DOM) ----

const once = (el, ok, bad, ms = 15000) => new Promise((res, rej) => {
  const t = setTimeout(() => done(rej, new Error('the video did not answer within 15 s')), ms);
  const done = (f, x) => { clearTimeout(t); el.removeEventListener(ok, onOk); el.removeEventListener(bad, onBad); f(x); };
  const onOk = () => done(res), onBad = () => done(rej, new Error('the browser cannot decode it'));
  el.addEventListener(ok, onOk);
  el.addEventListener(bad, onBad);
});

/** A video for sampling: -> {durationMs, width, height, W, H, frame(ms) -> gray Uint8Array, close}. */
export async function openVideo(blob) {
  const { v, close } = frameVideo(blob);
  try { await once(v, 'loadedmetadata', 'error'); } catch (e) { close(); throw e; }
  const W = GRID_W, H = Math.max(8, Math.round((GRID_W * v.videoHeight) / Math.max(1, v.videoWidth)));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const durationMs = Math.round(v.duration * 1000);
  return {
    durationMs, width: v.videoWidth, height: v.videoHeight, W, H, el: v,
    async frame(ms) {
      v.currentTime = Math.min(Math.max(0, ms), durationMs - 1) / 1000;
      await once(v, 'seeked', 'error');
      ctx.drawImage(v, 0, 0, W, H);
      const d = ctx.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H);
      for (let i = 0; i < g.length; i++) g[i] = luma(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
      return g;
    },
    close,
  };
}

const stop = (signal) => { if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError'); };
const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
/** A cut between the frames at ta and tb found to the frame: the start of the first frame of the shot after it (frames on
 *  a grid of frameMs from 0), or null when it is not a hard cut: the last frame step holds under 60% of the change
 *  across the bracket (motion or a fade spreads it out), or it is under twice the frame steps either side of it. */
async function edge(v, ta, tb, frameMs, signal, step) {
  let A = await v.frame(ta), B = await v.frame(tb);
  const whole = diff(A, B);
  while (tb - ta > frameMs / 2) {
    stop(signal);
    const m = (ta + tb) / 2, M = await v.frame(m);
    step();
    if (diff(M, A) <= diff(M, B)) { ta = m; A = M; } else { tb = m; B = M; }
  }
  // the step at the cut also has to stand out from the frame steps either side of it, which fast motion's do not
  const cut = diff(A, B);
  if (cut < 0.6 * whole || cut < 2 * Math.max(diff(await v.frame(ta - frameMs), A), diff(B, await v.frame(tb + frameMs)))) return null;
  return Math.ceil(Math.floor(tb / frameMs + 1e-6) * frameMs);
}

/** An opened video's shots, as fingerprint.shots: {hash: "dct64", cuts, h}. frameMs: one frame of it. step() after each
 *  grab; signal cancels (AbortError). MAX_SAMPLES keeps it far under the spec's 2000 shots. */
export async function videoShots(v, { frameMs = 1000 / 30, step = () => {}, signal } = {}) {
  const dt = Math.max(250, v.durationMs / MAX_SAMPLES), samples = [];
  for (let t = dt / 2; t < v.durationMs; t += dt) { stop(signal); samples.push({ t: Math.round(t), hash: frameHash(await v.frame(t), v.W, v.H) }); step(); }
  const found = [];
  for (const [ta, tb] of cutPairs(samples)) { const t = await edge(v, ta, tb, frameMs, signal, step); if (t != null) found.push(t); }
  const cuts = shotCuts(found, v.durationMs), h = [];
  for (const ts of shotTimes(cuts, v.durationMs)) {
    const row = [];
    for (const t of ts) { stop(signal); row.push(frameHash(await v.frame(t), v.W, v.H)); step(); }
    h.push(row);
  }
  return { hash: 'dct64', cuts, h };
}

/** The grabs videoShots takes before its cuts are known, for a progress bar. */
const sampleCount = (durMs) => Math.ceil(durMs / Math.max(250, durMs / MAX_SAMPLES));

/** A blob's shots: opened, measured, closed. onProgress(0..1). */
export async function scanShots(blob, { frameMs, onProgress = () => {}, signal } = {}) {
  const v = await openVideo(blob);
  try {
    let done = 0;
    const budget = sampleCount(v.durationMs) * 2;
    return await videoShots(v, { frameMs, signal, step: () => onProgress(Math.min(0.99, ++done / budget)) });
  } finally { v.close(); }
}

/** Where the old video's time lands in the new one. old: {shots, durationMs} from a bean's fingerprint, or a blob of the
 *  old video, whose shots are measured the same way as the new one's. frameMs and oldFrameMs: one frame of each.
 *  onProgress(0..1); signal cancels (AbortError). -> matchBean's result ({match, confidence, offsetMs, scale, coverage,
 *  gaps}), old and new ({durationMs, shots}, and the new video's width and height). */
export async function alignVideos(old, newBlob, { onProgress = () => {}, signal, frameMs = 1000 / 30, oldFrameMs = frameMs } = {}) {
  const fromBean = old?.shots ? old : null;
  // both opened; if one fails the other is closed before the error goes on
  const opened = await Promise.allSettled([fromBean ? null : openVideo(old), openVideo(newBlob)]);
  const bad = opened.find((r) => r.status === 'rejected');
  if (bad) { for (const r of opened) r.value?.close(); throw bad.reason; }
  const [A, B] = opened.map((r) => r.value);
  try {
    const budget = 2 * (sampleCount(B.durationMs) + (A ? sampleCount(A.durationMs) : 0));
    let done = 0;
    const step = () => onProgress(Math.min(0.99, ++done / budget));
    const [sa, sb] = await Promise.all([A ? videoShots(A, { frameMs: oldFrameMs, step, signal }) : fromBean.shots, videoShots(B, { frameMs, step, signal })]);
    const oldInfo = { durationMs: A ? A.durationMs : fromBean.durationMs, shots: sa }, newInfo = { durationMs: B.durationMs, width: B.width, height: B.height, shots: sb };
    // the perceptual layer alone: the exact and coarse layers do not apply between two different files
    const r = matchBean({ durationMs: oldInfo.durationMs, shots: sa }, { durationMs: newInfo.durationMs, shots: sb });
    onProgress(1);
    return { ...r, old: oldInfo, new: newInfo };
  } finally { A?.close(); B.close(); }
}
