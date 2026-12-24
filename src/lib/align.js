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
// The frames the sampler draws are shown too, as a strip of film (filmOf). lineUp() pairs the shots of both videos for the
// editor's picture of the match, and verdict() says it in words.
// No pure function here touches the DOM; the sampler does.
import { frameHash, shotTimes, hashDistance, matchBean, luma, BLANK_HASH, SHOTS } from '../vendor/paw.js';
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

/** The shots of two videos side by side through a mapping. old, nw: {shots, durationMs}. -> {cuts: [[old ms, new ms or
 *  null]] for each cut of the old video inside the new one, extra: [ms] the new video's cuts with no old one, shots: [{old: [t0,
 *  t1], nw: [t0, t1] where the mapping puts it, alike: whether the new video shows the same picture there, null when it can't be
 *  told (outside it, or a blank shot)}]}. A cut pairs with the nearest one within SHOTS.tolMs. */
export function lineUp(old, nw, { offsetMs = 0, scale = 1 }) {
  const at = (t) => t * scale + offsetMs, end = (l, i, dur) => l[i + 1] ?? dur, A = old.shots, B = nw.shots, used = new Set();
  const cuts = A.cuts.slice(1).filter((t) => at(t) > SHOTS.tolMs && at(t) < nw.durationMs - SHOTS.tolMs).map((t) => {
    let best = null;
    for (const c of B.cuts.slice(1)) if (Math.abs(c - at(t)) <= SHOTS.tolMs && !used.has(c) && (best === null || Math.abs(c - at(t)) < Math.abs(best - at(t)))) best = c;
    if (best !== null) used.add(best);
    return [t, best];
  });
  const shots = A.cuts.map((t0, i) => {
    const t1 = end(A.cuts, i, old.durationMs), m = at((t0 + t1) / 2), j = m < 0 || m >= nw.durationMs ? -1 : B.cuts.findLastIndex((c) => c <= m);
    const seen = (h) => (h ?? []).filter((x) => x !== BLANK_HASH), a = seen(A.h[i]), b = seen(B.h[j]);
    return { old: [t0, t1], nw: [at(t0), at(t1)], alike: a.length && b.length ? a.some((x) => b.some((y) => hashDistance(x, y) <= SHOTS.bits)) : null };
  });
  // a cut within SHOTS.tolMs of where the old video ends in the new one is the edge of an intro or a tail, not a cut it lacks
  const lo = Math.max(0, at(0)), hi = Math.min(nw.durationMs, at(old.durationMs));
  return { cuts, extra: B.cuts.slice(1).filter((c) => !used.has(c) && c > lo + SHOTS.tolMs && c < hi - SHOTS.tolMs), shots };
}

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`; // play.js has it too, but e2e/align.e2e.mjs loads this file with no bundler
const secs = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s` : `${(ms / 1000).toFixed(1)} s`);
/** What the comparison says of the new video, for a person to act on. map: the editor's ({offsetMs, scale, found, confidence,
 *  match, same, by, old, new}); oldMs, newMs: the lengths. -> {level: 'ok', 'warn' or 'bad', head, facts: [short lines]} */
export function verdict(map, oldMs, newMs) {
  const hand = map.found != null && map.offsetMs !== map.found ? [`${Math.abs(map.offsetMs - map.found)} ms ${map.offsetMs > map.found ? 'later' : 'earlier'} than the offset found`] : [];
  const l = map.old && map.found != null ? lineUp(map.old, map.new, { offsetMs: map.found, scale: map.scale }) : null;
  const inside = l?.cuts.length ?? 0, paired = l?.cuts.filter((c) => c[1] !== null).length ?? 0, told = l?.shots.filter((s) => s.alike !== null) ?? [], alike = told.filter((s) => s.alike).length;
  const facts = [...(inside ? [`${paired} of ${count(inside, 'cut')} found`] : []), ...(told.length ? [`${alike} of ${count(told.length, 'shot')} look the same`] : []), ...hand];
  if (map.same) return { level: hand.length || map.offsetMs ? 'warn' : 'ok', head: 'The same video, frame for frame', facts: map.offsetMs ? [`Offset set by hand to ${map.offsetMs} ms`] : facts };
  if (map.failed) return { level: 'warn', head: 'The videos could not be compared', facts: [map.failed, ...hand] };
  if (map.found == null) {
    const still = map.old && map.old.shots.cuts.length < 2;
    return still ? { level: 'warn', head: 'The old video has no cut to compare by', facts: ['Line them up by hand if it is the same video'] }
      : { level: 'bad', head: 'Another video', facts: ['No cut of the old video is in the new one'] };
  }
  if (!map.match) return { level: 'warn', head: alike * 2 > told.length ? 'Perhaps the same video' : 'Probably another video', facts };
  const { offsetMs: off, scale } = { offsetMs: map.found, scale: map.scale ?? 1 }, tail = newMs - (oldMs * scale + off), near = 150, how = [];
  if (off < -near) how.push(`${secs(-off)} cut from the start`);
  if (off > near) how.push(`${secs(off)} added at the start`);
  if (tail < -near) how.push(`${secs(-tail)} cut from the end`);
  if (tail > near) how.push(`${secs(tail)} added at the end`);
  if (scale !== 1) how.push(`${Math.abs((scale - 1) * 100).toFixed(2)}% ${scale > 1 ? 'slower' : 'faster'}`);
  return { level: hand.length ? 'warn' : 'ok', head: `The same video, ${how.join(', ') || 'with the same timing'}`, facts };
}

// ---- the sampler (a page with a DOM) ----

const FILM = 120;
/** The frames kept of a video for its strip of film: {frames: [{t, c: a small canvas}]}. onframe goes to openVideo. */
export function filmOf() {
  const film = { frames: [] };
  film.onframe = (t, from) => {
    if (film.frames.length >= FILM) return;
    const c = document.createElement('canvas');
    c.width = from.width; c.height = from.height;
    c.getContext('2d').drawImage(from, 0, 0);
    film.frames.push({ t, c });
  };
  return film;
}
/** Fills a film with n frames spread over the video, the middle one of each wider gap first, so an unfinished strip covers
 *  all of it. ondraw() after each. */
export async function shoot(blob, film, { n = 40, ondraw = () => {}, signal } = {}) {
  const v = await openVideo(blob, film.onframe), seen = new Set();
  try {
    for (let step = n >> 1; step >= 1; step >>= 1) for (let i = step >> 1; i < n; i += step) {
      if (seen.has(i)) continue;
      seen.add(i);
      stop(signal);
      await v.frame(((i + 0.5) / n) * v.durationMs);
      ondraw();
    }
  } finally { v.close(); }
}
/** Draws a film as a strip, h css px high and msPx ms a px, the video's whole length across it: frames in a row, each the kept
 *  one nearest to its middle, or nothing where none was taken yet. One begins at `from` ms, so two strips of the same film can have theirs in the same places. */
export function drawFilmStrip(canvas, film, durationMs, h, msPx, from = 0, dpr = globalThis.devicePixelRatio || 1) {
  const ms = msPx / dpr;
  canvas.width = Math.max(1, Math.round(durationMs / ms)); canvas.height = Math.round(h * dpr);
  const f = film?.frames, g = canvas.getContext('2d');
  if (!f?.length || !(durationMs > 0)) return;
  const cw = Math.round((canvas.height * 16) / 9), step = cw * ms;
  for (let t0 = (((from % step) + step) % step) - step; t0 < durationMs; t0 += step) {
    const t = Math.max(0, Math.min(durationMs, t0 + step / 2)), { t: at, c } = f.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    if (Math.abs(at - t) > Math.max(step, durationMs / 20)) continue;
    const k = Math.max(cw / c.width, canvas.height / c.height), sw = cw / k, sh = canvas.height / k;
    g.drawImage(c, (c.width - sw) / 2, (c.height - sh) / 2, sw, sh, Math.round(t0 / ms), 0, cw, canvas.height);
  }
}

const once = (el, ok, bad, ms = 15000) => new Promise((res, rej) => {
  const t = setTimeout(() => done(rej, new Error('the video did not answer within 15 s')), ms);
  const done = (f, x) => { clearTimeout(t); el.removeEventListener(ok, onOk); el.removeEventListener(bad, onBad); f(x); };
  const onOk = () => done(res), onBad = () => done(rej, new Error('the browser cannot decode it'));
  el.addEventListener(ok, onOk);
  el.addEventListener(bad, onBad);
});

/** A video for sampling: -> {durationMs, width, height, W, H, frame(ms) -> gray Uint8Array, close}. onframe(ms, canvas):
 *  each frame drawn, in color. */
export async function openVideo(blob, onframe) {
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
      onframe?.(ms, c);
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

/** A blob measured: opened, its shots taken, closed. onProgress(0..1); onframe(ms, canvas): its frames as they are drawn.
 *  -> {durationMs, shots} */
export async function measure(blob, { frameMs, onProgress = () => {}, onframe, signal } = {}) {
  const v = await openVideo(blob, onframe);
  try {
    let done = 0;
    const budget = sampleCount(v.durationMs) * 2, shots = await videoShots(v, { frameMs, signal, step: () => onProgress(Math.min(0.99, ++done / budget)) });
    onProgress(1);
    return { durationMs: v.durationMs, shots };
  } finally { v.close(); }
}
export const scanShots = async (blob, o) => (await measure(blob, o)).shots;

/** Where the old video's time lands in the new one. old: {shots, durationMs} from a bean's fingerprint or measure() (or a
 *  promise of it, whose progress is the caller's), or a blob of the old video; frameMs and oldFrameMs: one frame of each. Both are measured at once. onProgress(0..1) is the slower
 *  one's; onframe(ms, canvas): the new video's frames as they are drawn; signal cancels (AbortError). -> matchBean's result
 *  ({match, confidence, offsetMs, scale, coverage, gaps}), old and new ({durationMs, shots}). */
export async function alignVideos(old, newBlob, { onProgress = () => {}, onframe, signal, frameMs = 1000 / 30, oldFrameMs = frameMs } = {}) {
  // one that fails stops the other, which closes its video before the error goes on
  const both = new AbortController(), at = [old?.then ? 1 : 0, 0], to = (i) => (p) => { at[i] = p; onProgress(Math.min(...at)); };
  const stopBoth = () => both.abort();
  signal?.addEventListener('abort', stopBoth);
  if (signal?.aborted) stopBoth();
  const run = async (blob, i, o) => { try { return await measure(blob, { ...o, onProgress: to(i), signal: both.signal }); } catch (e) { stopBoth(); throw e; } };
  const given = async () => { const r = await old; if (r?.shots) { to(0)(1); return r; } return run(r, 0, { frameMs: oldFrameMs }); };
  const [a, b] = await Promise.allSettled([given(), run(newBlob, 1, { frameMs, onframe })]);
  signal?.removeEventListener('abort', stopBoth);
  const bad = [a, b].filter((r) => r.status === 'rejected').map((r) => r.reason);
  if (bad.length) throw (!signal?.aborted && bad.find((e) => e.name !== 'AbortError')) || bad[0];
  // the perceptual layer alone: the exact and coarse layers do not apply between two different files
  return { ...matchBean(a.value, b.value), old: a.value, new: b.value };
}
