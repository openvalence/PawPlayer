// interp.js -- what a device is sent between a script's points: the four ways MultiFunPlayer has. PCHIP is Pawscript's own
// (packages/device/feed.js); the rest is here. A script is [{at, pos 0..100}]; a point added between two is tagged sub: true,
// which the scheduler may drop, never one of the script's own.
import { commandScript } from '../../packages/device/feed.js';

/** id: [name, what it does]. */
export const INTERP = {
  pchip: ['PCHIP', 'Eases in and out of every stroke. Never passes a point of the script'],
  makima: ['Makima', 'Rounder than PCHIP. Can pass a point of the script a little'],
  linear: ['Linear', 'Constant speed from point to point'],
  step: ['Step', 'Waits at each point, then moves to the next as fast as the speed limit lets it'],
};

/** Modified Akima slopes (pos per ms) at every point, as MATLAB's makima. */
export function makimaSlopes(s) {
  const n = s.length, d = [];
  for (let i = 0; i < n - 1; i++) d.push((s[i + 1].pos - s[i].pos) / (s[i + 1].at - s[i].at));
  if (n < 3) return new Array(n).fill(d[0] ?? 0);
  const a = 2 * d[0] - d[1], z = 2 * d[n - 2] - d[n - 3];
  const e = [2 * a - d[0], a, ...d, z, 2 * z - d[n - 2]];   // two made up at each end; e[i + 1] ends at point i, e[i + 2] starts there
  return s.map((_, i) => {
    const w1 = Math.abs(e[i + 3] - e[i + 2]) + Math.abs(e[i + 3] + e[i + 2]) / 2, w2 = Math.abs(e[i + 1] - e[i]) + Math.abs(e[i + 1] + e[i]) / 2;
    return w1 + w2 > 0 ? (w1 * e[i + 1] + w2 * e[i + 2]) / (w1 + w2) : 0;
  });
}

/** The points the device is sent: s cut at stepMs or more along the curve `type`. maxSpeed (%/s, 0 for none) is how fast a
 *  step moves: one that asked for more would be cut short by the speed limit and creep the rest of the way. */
export function shape(s, type, stepMs, maxSpeed = 0) {
  if (type === 'pchip') return commandScript(s, 'pchip', stepMs);
  if (type === 'step') {
    const out = s.slice(0, 1);
    for (let k = 1; k < s.length; k++) {
      const a = s[k - 1], b = s[k], h = b.at - a.at, need = Math.max(stepMs, maxSpeed ? Math.ceil((Math.abs(b.pos - a.pos) / maxSpeed) * 1000) : 0);
      if (a.pos !== b.pos && h - need >= stepMs) out.push({ at: b.at - need, pos: a.pos });   // it arrives on time, as the others do
      out.push(b);
    }
    return out;
  }
  if (type !== 'makima' || s.length < 3) return s;
  const m = makimaSlopes(s), out = [s[0]];
  for (let k = 1; k < s.length; k++) {
    const a = s[k - 1], b = s[k], h = b.at - a.at, n = Math.floor(h / stepMs);
    for (let q = 1; q < n; q++) {
      const u = q / n, u2 = u * u, u3 = u2 * u;
      const pos = (2 * u3 - 3 * u2 + 1) * a.pos + (u3 - 2 * u2 + u) * h * m[k - 1] + (3 * u2 - 2 * u3) * b.pos + (u3 - u2) * h * m[k];
      out.push({ at: Math.round(a.at + h * u), pos: Math.min(100, Math.max(0, pos)), sub: true });
    }
    out.push(b);
  }
  return out;
}

/** Motion for an axis with no script, for as long as the stroke's keyframes K run: a slow drift around the middle, a new
 *  place every 1.5 to 3.5 s. The same K gives the same motion. [[ms, 0..1000]]. */
export function wander(K) {
  if (!K?.length) return null;
  let seed = 7;
  const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32, out = [], end = K[K.length - 1][0];
  for (let t = K[0][0]; t < end; t += Math.round(1500 + r() * 2000)) out.push([t, Math.round(150 + r() * 700)]);
  out.push([end, 500]);
  return out;
}

/** The stroke's speed as a strength, for a vibration: 1000 at 400 % of the stroke a second, 0 where it holds still.
 *  [[ms, 0..1000]], a point in the middle of every stretch. */
export function speedOf(K) {
  if (!K?.length) return null;
  const out = [[K[0][0], 0]];
  for (let i = 1; i < K.length; i++) {
    const [a, p] = K[i - 1], [b, q] = K[i], v = Math.min(1000, Math.round((Math.abs(q - p) * 250) / (b - a)));
    if (!v && b - a > 400) out.push([a + 200, 0], [b - 200, 0]);   // still: off soon after it stops, until just before it goes on
    else out.push([Math.round((a + b) / 2), v]);
  }
  out.push([K[K.length - 1][0] + 1, 0]);
  return out.filter((x, i) => !i || x[0] > out[i - 1][0]);
}

/** Where nothing moves for minMs or more: [{a, b}], b being where the motion starts again. channels: {name: [[ms, 0..1000]]}.
 *  What comes after the last move is not one: the video ends there. */
export function quietParts(channels, minMs = 15000) {
  const moves = [];
  for (const K of Object.values(channels)) for (let i = 1; i < K.length; i++) if (Math.abs(K[i][1] - K[i - 1][1]) > 20) moves.push([K[i - 1][0], K[i][0]]);
  const out = [];
  let end = 0;
  for (const [a, b] of moves.sort((x, y) => x[0] - y[0])) { if (a - end >= minMs) out.push({ a: end, b: a }); end = Math.max(end, b); }
  return out;
}

/** How the strokes of a script are changed for a device before anything is sent: id: [name, what it does]. */
export const STROKES = { all: ['All', 'Every stroke of the script'], half: ['Half', 'Every second stroke, as deep as the ones it stands for, at about half the speed'] };
/** What a device does where the script holds still for GAP_MS or more: id: [name, what it does, ms a stroke takes]. */
export const GAPS = { none: ['Hold still', 'Nothing moves until the script does', 0], slow: ['Slow strokes', 'Slow strokes through the middle, 2.5 s each', 2500], steady: ['Steady strokes', 'Strokes through the middle, 1.2 s each', 1200] };
export const GAP_MS = 6000;
/** s [{at, pos 0..100}] stretched, thinned and with its gaps filled. stretch: 0..100, how much of the way its own lowest and
 *  highest points go to 0 and 100. Every time in the result is one of the script's, or inside a gap. */
export function reshape(s, { stretch = 0, strokes = 'all', gaps = 'none' } = {}) {
  if (s.length < 2) return s;
  if (stretch) {
    let lo = Infinity, hi = -Infinity;
    for (const { pos } of s) { lo = Math.min(lo, pos); hi = Math.max(hi, pos); }
    const u = stretch / 100;
    if (hi - lo >= 5) s = s.map(({ at, pos }) => ({ at, pos: pos + (((pos - lo) * 100) / (hi - lo) - pos) * u }));
  }
  if (strokes === 'half') {
    const turns = s.filter((p, i) => !i || i === s.length - 1 || (p.pos - s[i - 1].pos) * (s[i + 1].pos - p.pos) <= 0);
    const pick = (f, i) => f(...turns.slice(Math.max(0, i - 1), i + 2).map((p) => p.pos));
    s = turns.filter((_, i) => i % 2 === 0 || i === turns.length - 1).map((p, n, all) => ({ at: p.at, pos: n === all.length - 1 && turns.length % 2 === 0 ? p.pos : pick(n % 2 ? Math.max : Math.min, 2 * n) }));
  }
  const every = GAPS[gaps]?.[2];
  if (!every) return s;
  const out = [s[0]];
  for (let i = 1; i < s.length; i++) {
    let a = s[i - 1], b = s[i], from = i - 1;
    while (i < s.length - 1 && Math.abs(s[i + 1].pos - a.pos) <= 2 && Math.abs(b.pos - a.pos) <= 2) b = s[++i];   // held over more than one point
    if (Math.abs(b.pos - a.pos) > 2 || b.at - a.at < GAP_MS) { for (let k = from + 1; k <= i; k++) out.push(s[k]); continue; }
    // whole strokes, up and down again, so it is back where the script goes on
    const n = Math.max(1, Math.round((b.at - a.at) / every / 2)) * 2, step = (b.at - a.at) / n, away = a.pos > 50 ? 25 : 75;
    for (let k = 1; k < n; k++) out.push({ at: Math.round(a.at + k * step), pos: k % 2 ? away : 100 - away });
    out.push(b);
  }
  return out;
}

/** What becomes of strokes faster than the speed limit: id: [name, what it does]. */
export const OVER = {
  short: ['Shorter', 'Both ends of a stroke that is too fast come in, so it keeps its middle and its beat'],
  fewer: ['Fewer', 'Fast strokes are played as one of every three or five, as deep as the limit allows'],
  clip: ['Cut off', 'A stroke that is too fast is cut off where the limit stops it, so fast parts drift to one side'],
};
/** s [{at, pos 0..100}] with every stroke at `max` (pos a second) or slower: `how` is a key of OVER, 'clip' leaves it to the
 *  scheduler, which holds the limit whatever comes out of here. A stroke is from one turn to the next; the points inside it
 *  keep their share of it. Every time in the result is one of the script's. */
export function underLimit(s, max, how) {
  if (!(max > 0) || how === 'clip' || s.length < 2) return s;
  const v = (a, b) => (Math.abs(b.pos - a.pos) * 1000) / (b.at - a.at), slow = max * 1.0001;
  let T = s.flatMap((p, i) => (!i || i === s.length - 1 || (p.pos - s[i - 1].pos) * (s[i + 1].pos - p.pos) <= 0 ? [{ at: p.at, pos: p.pos, i }] : []));
  if (!T.some((p, i) => i && v(T[i - 1], p) > slow)) return s;
  const after = new Map(T.map((p, i) => [p.i, T[i + 1]?.i]));   // the turn after each, before any is left out
  if (how === 'fewer') {
    const out = [T[0]];
    for (let i = 0; i < T.length - 1;) {
      let j = i + 1;   // an odd number of strokes later it goes the same way; only while what is skipped is too fast as well
      if (v(T[i], T[j]) > slow) while (j + 2 < T.length && v(out.at(-1), T[j]) > slow && v(T[j], T[j + 1]) > slow) j += 2;
      out.push(T[j]);
      i = j;
    }
    T = out;
  }
  const was = T, now = T.map((p) => ({ ...p }));
  for (let pass = 0; pass < 6; pass++) {   // a turn comes in as far as the faster of its two strokes needs; then again, for what that changed
    const to = now.map((p) => p.pos);
    let done = true;
    for (let i = 1; i < now.length; i++) {
      const a = now[i - 1], b = now[i], x = v(a, b);
      if (!(x > slow)) continue;
      done = false;
      const mid = (a.pos + b.pos) / 2, near = (q, p) => { const n = mid + ((p.pos - mid) * max) / x; return Math.abs(n - p.pos) > Math.abs(q - p.pos) ? n : q; };
      to[i - 1] = near(to[i - 1], a); to[i] = near(to[i], b);
    }
    if (done) break;
    now.forEach((p, i) => { p.pos = to[i]; });
  }
  const out = [];
  for (let k = 0; k < now.length; k++) {
    out.push({ at: now[k].at, pos: now[k].pos });
    const a = was[k], b = was[k + 1];
    if (!b || a.pos === b.pos || after.get(a.i) !== b.i) continue;   // the last, a hold, or one stroke made of more
    if (now[k].pos === a.pos && now[k + 1].pos === b.pos) out.push(...s.slice(a.i + 1, b.i));
    else for (const p of s.slice(a.i + 1, b.i)) out.push({ at: p.at, pos: now[k].pos + ((p.pos - a.pos) / (b.pos - a.pos)) * (now[k + 1].pos - now[k].pos) });
  }
  return out;
}
