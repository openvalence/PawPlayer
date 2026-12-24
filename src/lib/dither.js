// dither.js -- the dither identity: the field for a card with no frame yet or none at all, the speed strip and the value bar. BAYER4, vnoise and fbm are copied
// from Pawscript's src/ui/kit/dither-fx.js (paw-rcjp); the rule is its own: a cell is on when the field V is over the
// Bayer threshold, never blended. A field is drawn once to a small canvas and used as a CSS mask, so it costs nothing per
// frame and takes its colour (a token, or the speed strip's gradient) from CSS.
import { cell as cellSize, dithered, heat } from './look.js';

const BF = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const hash = (i, j) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const sm = (t) => t * t * (3 - 2 * t);
function vnoise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = sm(x - i), v = sm(y - j);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => 0.6 * vnoise(x, y) + 0.3 * vnoise(x * 2 + 17, y * 2 + 9) + 0.1 * vnoise(x * 4 + 3, y * 4 + 41);

const FIELDS = 8; // 16:9, 288 px wide; eight fields, picked by the item's key
const masks = {};
/** A dither field as a data URL for mask-image, one of FIELDS, chosen by any string. */
export function ditherMask(key = '') {
  if (!dithered()) return 'linear-gradient(rgb(0 0 0 / .08), rgb(0 0 0 / .6))';
  let n = 0;
  for (const ch of key) n = (n * 31 + ch.charCodeAt(0)) | 0;
  const f = Math.abs(n) % FIELDS, CELL = cellSize(), NX = 288 / CELL, NY = Math.round(162 / CELL), k = 3 / CELL, id = `${f}/${CELL}`;
  if (masks[id]) return masks[id];
  const c = document.createElement('canvas');
  c.width = NX * CELL; c.height = NY * CELL;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    // a mottle that thins toward the top: dense low, sparse high, like light pooling on the floor of the frame
    const V = fbm(i / 22 / k + f * 7.3, j / 22 / k + f * 3.1) * (0.35 + 0.75 * (j / NY));
    if (V > 0.12 + 0.55 * BF[(j & 3) * 4 + (i & 3)]) g.fillRect(i * CELL, j * CELL, CELL - 1, CELL - 1);
  }
  return (masks[id] = `url(${c.toDataURL()})`);
}

// ---- a script's speed as a strip of cells (a card's, the player's timeline): the height and the density of a column are
// the speed there, so a quiet part is empty. What is still to come is lit and what has been played is thin.
const FAST = 400; // units a second that fill the height, as far as speeds are told apart by it
/** The cells of a strip nx x ny, row 0 at the top: a Uint8Array, 0 off, 1 thin, 2 lit. share: the part of the width the
 *  script covers; progress: 0..1 played, null for none: what is ahead is lit, what was played is thin. */
export function stripCells(buckets, nx, ny, share = 1, progress = null) {
  const cells = new Uint8Array(nx * ny);
  for (let i = 0; i < nx; i++) {
    const v = speedAt(buckets, (i + 0.5) / nx / share);
    if (!(v > 0)) continue;
    const top = 0.2 + 0.8 * v, lit = progress === null || (i + 0.5) / nx >= progress;
    for (let j = 0; j < ny; j++) {
      const y = (ny - 1 - j) / ny; // the bottom row is on wherever there is motion
      if (y > top) continue;
      const d = lit ? 0.55 + 0.6 * (1 - y / top) : 0.12 + 0.34 * (1 - y / top);
      if (d > BF[(j & 3) * 4 + (i & 3)]) cells[j * nx + i] = lit ? 2 : 1;
    }
  }
  return cells;
}
/** The speed at u (0..1 along the script) as 0..1 of FAST; 0 outside it. */
const upsAt = (buckets, u) => (u < 0 || u >= 1 ? 0 : buckets[Math.floor(u * buckets.length)]);
const speedAt = (buckets, u) => Math.min(1, upsAt(buckets, u) / FAST);

/** Draws the strip w x h css px on a canvas, on the device's pixel grid. Called when a value changes, never per frame. */
export function drawStrip(canvas, buckets, { w, h, share = 1, progress = null, cell = cellSize(), dpr = globalThis.devicePixelRatio || 1 }) {
  const cd = Math.max(2, Math.round(cell * dpr)), dot = cd - Math.max(1, Math.round(dpr));
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const nx = Math.floor(canvas.width / cd), ny = Math.floor(canvas.height / cd), y0 = canvas.height - ny * cd;
  const g = canvas.getContext('2d');
  if (!dithered()) {
    for (let i = 0; i < nx; i++) {
      const v = speedAt(buckets, (i + 0.5) / nx / share), top = Math.round((0.2 + 0.8 * v) * canvas.height);
      if (!(v > 0)) continue;
      g.fillStyle = heat(upsAt(buckets, (i + 0.5) / nx / share));
      g.globalAlpha = progress === null || (i + 0.5) / nx >= progress ? 0.85 : 0.3;
      g.fillRect(i * cd, canvas.height - top, cd, top);
    }
    return;
  }
  const cells = stripCells(buckets, nx, ny, share, progress);
  for (let i = 0; i < nx; i++) {
    g.fillStyle = heat(upsAt(buckets, (i + 0.5) / nx / share));
    for (let j = 0; j < ny; j++) {
      const c = cells[j * nx + i];
      if (!c) continue;
      g.globalAlpha = c === 2 ? 1 : 0.65;
      g.fillRect(i * cd, y0 + j * cd, dot, dot);
    }
  }
}
/** Draws a value 0..1 as a bar of cells: full up to the value (from `from`), thin around it. */
export function drawBar(canvas, value, { w, h, from = 0, cell = cellSize(), dpr = globalThis.devicePixelRatio || 1 }) {
  const cd = Math.max(2, Math.round(cell * dpr)), dot = cd - Math.max(1, Math.round(dpr));
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const nx = Math.floor(canvas.width / cd), ny = Math.floor(canvas.height / cd), g = canvas.getContext('2d');
  g.fillStyle = getComputedStyle(canvas).color;
  if (!dithered()) {
    const W = canvas.width, a = Math.round(from * W), b = Math.round(value * W);
    g.globalAlpha = 0.2;
    g.fillRect(0, 0, W, canvas.height);
    g.globalAlpha = 1;
    g.fillRect(a, 0, b - a, canvas.height);
    return;
  }
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = (i + 0.5) / nx, on = x >= from && x <= value;
    if (!on && 0.22 <= BF[(j & 3) * 4 + (i & 3)]) continue;
    g.globalAlpha = on ? 1 : 0.4;
    g.fillRect(i * cd, j * cd, dot, dot);
  }
}
/** A square of 4 x 4 cells with `density` (0..1) of them on, to repeat as a CSS mask: {url, size in css px}. Even, so it
 *  says how much and nothing else; the element's own size or clip carries the value. */
export function ditherTile(density, cell = cellSize(), dpr = globalThis.devicePixelRatio || 1) {
  const cd = Math.max(2, Math.round(cell * dpr)), dot = cd - Math.max(1, Math.round(dpr)), c = document.createElement('canvas');
  c.width = c.height = 4 * cd;
  const g = c.getContext('2d');
  if (!dithered()) { g.globalAlpha = density; g.fillRect(0, 0, 4 * cd, 4 * cd); return { url: `url(${c.toDataURL()})`, size: (4 * cd) / dpr }; }
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) if (density > BF[j * 4 + i]) g.fillRect(i * cd, j * cd, dot, dot);
  return { url: `url(${c.toDataURL()})`, size: (4 * cd) / dpr };
}

// ---- title colors, wipes and the scope ----
/** heatBuckets() as the stops of a CSS gradient, one color for each of n steps along the text (Title.svelte). */
export const speedColors = (buckets, n = 48) => (dithered(), Array).from({ length: n }, (_, i) => heat(upsAt(buckets, (i + 0.5) / n))).join(', ');

/** The leading edge of a wipe, 16 cells from full to empty, as a CSS mask {url, w, h in css px}. */
function wipeEdge(cell, dpr = globalThis.devicePixelRatio || 1) {
  const cd = Math.max(1, Math.round(cell * dpr)), c = document.createElement('canvas');
  c.width = 16 * cd; c.height = 4 * cd;
  const g = c.getContext('2d');
  if (dithered()) for (let j = 0; j < 4; j++) for (let i = 0; i < 16; i++) if (1 - (i + 0.5) / 16 > BF[j * 4 + (i & 3)]) g.fillRect(i * cd, j * cd, cd, cd);
  return { url: `url(${c.toDataURL()})`, w: (16 * cd) / dpr, h: (4 * cd) / dpr };
}
/** The masks app.css draws every button, switch and meter with, as custom properties for the page's root. */
export function ditherVars() {
  const e3 = wipeEdge(cellSize()), out = { '--edge': e3.url, '--edge-w': `${e3.w}px`, '--edge-h': `${e3.h}px` };
  for (const [name, d] of [['thin', 0.1], ['some', 0.3], ['most', 0.72]]) { const t = ditherTile(d); out[`--${name}`] = t.url; out['--cells'] = `${t.size}px`; }
  return out;
}

/** The place in pts ([[ms, 0..1], ...]) to read from at `t`: the last point at or before it. */
function before(pts, t) {
  let a = 0, b = pts.length - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (pts[m][0] <= t) a = m; else b = m - 1; }
  return a;
}
/** pts at time t on a straight line between its points, 0..1; held before the first and after the last. */
export function lineAt(pts, t, i = before(pts, t)) {
  const a = pts[i], b = pts[i + 1];
  if (!b || t <= a[0]) return a[1];
  return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
}
/** Motion as a film for Scope.svelte to slide: pts [[ms, 0..1]] from t0 on, w x h css px with msPx ms a px. The line is the
 *  position and its colour the speed, over a dark edge so it reads on any picture; the cells under it thin out toward the
 *  bottom; a turn is a white block, where there is room for it. want: the same points before a limit pulled them in, drawn
 *  where they differ. cells: the cells under the line. pad: css px kept free above and below. */
export function drawFilm(canvas, pts, { w, h, t0, msPx, want = null, pad = 6, cells = true, cell = cellSize(), dpr = globalThis.devicePixelRatio || 1 }) {
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  if (!pts?.length) return;
  const g = canvas.getContext('2d'), flat = !dithered(), W = canvas.width, H = canvas.height, P = pad * dpr, ms = msPx / dpr, t1 = t0 + W * ms;
  const css = getComputedStyle(canvas), X = (t) => (t - t0) / ms, Y = (v) => P + (1 - v) * (H - 2 * P);
  const speed = (a, b) => (b[0] > a[0] ? (Math.abs(b[1] - a[1]) * 1e5) / (b[0] - a[0]) : 0);
  const first = before(pts, t0), end = pts[pts.length - 1][0];
  const cd = Math.max(2, Math.round(cell * dpr)), dot = flat ? cd : cd - Math.max(1, Math.round(dpr)), ny = Math.floor(H / cd);
  for (let i = 0, k = first; cells && i * cd < W; i++) {
    const t = t0 + (i + 0.5) * cd * ms;
    if (t < pts[0][0] || t > end) continue;
    while (k < pts.length - 1 && pts[k + 1][0] <= t) k++;
    const top = Math.ceil(Y(lineAt(pts, t, k)) / cd);
    g.fillStyle = heat(pts[k + 1] ? speed(pts[k], pts[k + 1]) : 0);
    g.globalAlpha = flat ? 0.3 : 0.75;
    if (flat) { g.fillRect(i * cd, top * cd, cd, H - top * cd); continue; }
    for (let j = top; j < ny; j++) if (0.62 * (1 - (j - top) / (ny - top + 1)) > BF[(j & 3) * 4 + (i & 3)]) g.fillRect(i * cd, j * cd, dot, dot);
  }
  g.globalAlpha = 1;
  g.lineCap = g.lineJoin = 'round';
  const line = (P0, width, ink) => { // ink(a, b): the colour of a stretch; a run of one colour is one path
    g.lineWidth = width * dpr;
    g.beginPath();
    for (let k = before(P0, t0) + 1, was = null; k < P0.length && P0[k - 1][0] < t1; k++) {
      const a = P0[k - 1], b = P0[k], c = ink(a, b);
      if (c !== was) { if (was) g.stroke(); g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.strokeStyle = was = c; }
      g.lineTo(X(b[0]), Y(b[1]));
    }
    g.stroke();
  };
  line(pts, 7, () => 'rgb(4 5 7 / .75)');
  if (want) { g.setLineDash([3 * dpr, 4 * dpr]); { const warn = css.getPropertyValue('--warn'); line(want, 1.5, () => warn); } g.setLineDash([]); }
  line(pts, 3, (a, b) => heat(speed(a, b)));
  g.fillStyle = css.color;
  const B = Math.round(5 * dpr);
  for (let k = Math.max(1, first), last = -Infinity; k < pts.length - 1 && pts[k][0] < t1; k++) {
    const y = pts[k][1], x = X(pts[k][0]);
    if ((y - pts[k - 1][1]) * (pts[k + 1][1] - y) >= 0) continue; // it goes on the same way
    if (x - last >= 9 * dpr) g.fillRect(Math.round(x - B / 2), Math.round(Y(y) - B / 2), B, B);
    last = x;
  }
}
