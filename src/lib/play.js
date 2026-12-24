// play.js -- the motion maths of the screen: the position at the playhead, the graph around it, the heat strip and the
// document summary. No DOM; every number comes from the evaluated channels (positions 0..1000, times in ms).
import { valueAt } from '../vendor/paw.js';
import { dithered, heat } from './look.js';

/** The position of channel `name` at time t, 0..1000, or null when there is no such channel or it is empty. */
export function positionAt(channels, name, t) {
  const K = channels[name];
  return K?.length ? valueAt(K, t) : null;
}

/** The motion in [t0, t1] as SVG points "x,y ...", x in 0..w, y in 0..h (1000 at the top). Edge points are interpolated. */
export function graphPoints(K, t0, t1, w, h) {
  if (!K?.length) return '';
  const pts = [[t0, valueAt(K, t0)], ...K.filter((k) => k[0] > t0 && k[0] < t1), [t1, valueAt(K, t1)]];
  return pts.map(([t, p]) => `${(((t - t0) / (t1 - t0)) * w).toFixed(1)},${(h - (p / 1000) * h).toFixed(1)}`).join(' ');
}

/** The speed of the motion per bucket, in funscript units a second (0..100 is the whole stroke): the fastest segment in each share
 *  of the durationMs from `start` on. */
export function heatBuckets(K, durationMs, n = 240, start = 0) {
  const out = new Array(n).fill(0);
  if (!K?.length || !(durationMs > 0)) return out;
  for (let i = 1; i < K.length; i++) {
    const [ma, a] = K[i - 1], [mb, b] = K[i], ta = ma - start, tb = mb - start;
    if (tb <= ta || tb <= 0) continue;
    if (ta >= durationMs) break;
    const ups = (Math.abs(b - a) * 100) / (tb - ta);
    const from = Math.max(0, Math.floor((ta / durationMs) * n)), to = Math.min(n, Math.max(from + 1, Math.ceil((tb / durationMs) * n)));
    for (let j = from; j < to; j++) out[j] = Math.max(out[j], ups);
  }
  return out;
}

/** The color of a speed; none has the ground's. */
export const heatColor = (ups) => (ups > 0 ? heat(ups) : 'var(--bg-sunken)');

/** A CSS background for the buckets: hard-edged runs, equal neighbors merged. */
export function heatCss(ups) {
  dithered(); // drawn again with another look
  const n = ups.length, runs = [];
  ups.forEach((u, i) => {
    const c = heatColor(u), last = runs[runs.length - 1];
    if (last && last.c === c) last.b = i + 1; else runs.push({ c, a: i, b: i + 1 });
  });
  return runs.length ? `linear-gradient(90deg, ${runs.map((r) => `${r.c} ${((r.a / n) * 100).toFixed(2)}% ${((r.b / n) * 100).toFixed(2)}%`).join(', ')})` : 'none';
}

/** What a script's motion comes to: {strokes (from one turn to the next), perMin (strokes a minute of what moves), length
 *  (the mean stroke, 0..100), mean and top (speed, % of the stroke a second; top is passed 5% of the moving time),
 *  moving (0..1 of the time that it does)}, or null for none. A part that stands still is not a stroke. */
export function scriptStats(K) {
  if (!(K?.length > 1)) return null;
  const parts = []; // [ms, 0..100 moved, signed]
  for (let i = 1; i < K.length; i++) { const ms = K[i][0] - K[i - 1][0]; if (ms > 0) parts.push([ms, (K[i][1] - K[i - 1][1]) / 10]); }
  const moves = parts.filter(([, d]) => d), ms = moves.reduce((a, [x]) => a + x, 0), way = moves.reduce((a, [, d]) => a + Math.abs(d), 0);
  if (!ms) return null;
  const strokes = moves.reduce((n, [, d], i) => n + (!i || Math.sign(d) !== Math.sign(moves[i - 1][1])), 0);
  const fast = moves.map(([x, d]) => [Math.abs(d) * 1000 / x, x]).sort((a, b) => b[0] - a[0]);
  let over = 0, top = fast[0][0];
  for (const [v, x] of fast) { top = v; if ((over += x) >= ms * 0.05) break; }
  return { strokes, perMin: Math.round((strokes * 60000) / ms), length: Math.round(way / strokes), mean: Math.round((way * 1000) / ms), top: Math.round(top), moving: ms / (K[K.length - 1][0] - K[0][0]) };
}

/** Sections placed on lanes so overlapping ones do not cover each other: [{...section, lane}]. */
export function sectionLanes(sections) {
  const ends = [];
  return [...(sections || [])].sort((a, b) => a.t0 - b.t0).map((s) => {
    let lane = ends.findIndex((e) => e <= s.t0);
    if (lane < 0) lane = ends.length;
    ends[lane] = s.t1;
    return { ...s, lane };
  });
}

/** Sections as chapters: [{name, t0, t1, kind}] in the order they start, each once, with a name to read: the label, else what kind it is. */
export function chaptersOf(sections) {
  const seen = new Set();
  return [...(sections || [])].sort((a, b) => a.t0 - b.t0 || b.t1 - a.t1).map((s) => ({ name: (s.label || s.name || 'Chapter').replace(/^./, (c) => c.toUpperCase()), t0: s.t0, t1: s.t1, kind: s.name }))
    .filter((c) => { const k = `${c.name}|${c.t0}|${c.t1}`; return !seen.has(k) && seen.add(k); });
}
/** The chapter at t: of those that cover it the one that started last; null between two. */
export const chapterAt = (chapters, t) => chapters.findLast((c) => t >= c.t0 && t < c.t1) ?? null;
/** Where the next chapter (d 1) or the one before (d -1) starts, or null. Back goes to the start of this one first, as a CD player does. */
export function chapterFrom(chapters, t, d) {
  const starts = [...new Set(chapters.map((c) => c.t0))];
  return (d > 0 ? starts.find((s) => s > t + 250) : starts.findLast((s) => s < t - 1500)) ?? null;
}

/** The length of the script's own motion: the last keyframe over every channel, ms. */
export const motionEnd = (channels) => Math.max(0, ...Object.values(channels).map((K) => (K.length ? K[K.length - 1][0] : 0)));

/** What the metadata panel lists about one paw document. */
export function summarize(doc) {
  const kinds = {};
  for (const L of doc.layers || []) (kinds[L.kind] ||= []).push({ id: L.id, channel: L.channel ?? 'stroke', enabled: L.enabled !== false, label: L.label ?? null });
  return {
    version: doc.version,
    durationMs: doc.durationMs ?? null,
    meta: doc.meta || {},
    channels: Object.entries(doc.channels).map(([name, K]) => ({ name, keys: K.length, t0: K.length ? K[0][0] : null, t1: K.length ? K[K.length - 1][0] : null })),
    layerKinds: Object.entries(kinds).map(([kind, layers]) => ({ kind, layers })),
    sections: (doc.sections || []).map((s) => ({ name: s.name, t0: s.t0, t1: s.t1, label: s.label ?? null })),
    controls: (doc.controls || []).map((c) => ({ id: c.id, type: c.type, label: c.label ?? null, default: c.default, binds: (c.binds || []).length })),
    presets: (doc.presets || []).map((p) => ({ id: p.id, label: p.label ?? null, controls: Object.keys(p.values).length })),
    defaultPreset: doc.defaultPreset ?? null,
  };
}

/** m:ss.s for a time in ms. */
export const clock = (ms) => `${Math.floor(ms / 60000)}:${(Math.floor(ms / 1000) % 60).toString().padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;

/** m:ss, or h:mm:ss from an hour on. */
export function hms(ms) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), two = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** A speed (heatBuckets) in a word. */
export const speedWord = (ups) => (!(ups > 0) ? 'still' : ups < 150 ? 'slow' : ups < 300 ? 'medium' : 'fast');

/** "1 value", "2 values". */
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A section's tooltip, "label, m:ss.s to m:ss.s", at most 60 characters: a long label is cut with an ellipsis. */
export function sectionTip(label, t0, t1) {
  const times = `, ${clock(t0)} to ${clock(t1)}`, room = 60 - times.length;
  return (label.length > room ? `${label.slice(0, room - 1)}…` : label) + times;
}
