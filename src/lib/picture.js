// picture.js -- one video's picture, kept with it: its colors, a turn, a mirror, the black borders cut off, and how far it is
// zoomed and moved. The <video> always fills the stage with the whole picture in its middle; place() is the transform
// that puts what shows of it where it belongs. No DOM but in findBorders().

/** zoom: 1 is the picture as Fit or Fill has it; x, y: how far it is moved, in parts of the stage; turn: degrees; crop: the width by height
 *  of what is inside the black borders, 0 for the whole picture. */
export const PLAIN = { brightness: 1, contrast: 1, saturate: 1, zoom: 1, x: 0, y: 0, turn: 0, flip: false, crop: 0 };
export const ZOOM_MAX = 8;
export const CROPS = [[0, 'Whole picture'], [2.39, '2.39:1'], [1.85, '1.85:1'], [16 / 9, '16:9'], [4 / 3, '4:3'], [1, '1:1'], [9 / 16, '9:16']];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** The picture as kept, with the default for anything unusable. */
export function cleanPic(p) {
  const num = (k, a, b) => (Number.isFinite(p?.[k]) ? clamp(p[k], a, b) : PLAIN[k]);
  return { brightness: num('brightness', 0.5, 1.5), contrast: num('contrast', 0.5, 1.5), saturate: num('saturate', 0.5, 1.5), zoom: num('zoom', 1, ZOOM_MAX), x: num('x', -ZOOM_MAX, ZOOM_MAX), y: num('y', -ZOOM_MAX, ZOOM_MAX),
    turn: [90, 180, 270].includes(p?.turn) ? p.turn : 0, flip: p?.flip === true, crop: p?.crop ? num('crop', 0.2, 5) : 0 };
}
export const isPlain = (p) => Object.keys(PLAIN).every((k) => p[k] === PLAIN[k]);
export const filterOf = (p) => ['brightness', 'contrast', 'saturate'].filter((k) => p[k] !== 1).map((k) => `${k}(${p[k]})`).join(' ');
/** The width by height of what is on screen, of a video that is `ratio`. */
export const ratioOf = (ratio, p) => (p.turn % 180 ? 1 / (p.crop || ratio) : p.crop || ratio);

/** How what shows lies in a stage w x h, px, unzoomed: its scale k, its size fw x fh, the part cw x ch of the element it comes from. */
function fitted({ w, h, ratio, pic, fit }) {
  const pw = Math.min(w, h * ratio), ph = pw / ratio, c = pic.crop || ratio;
  const [cw, ch] = c > ratio ? [pw, pw / c] : [ph * c, ph], [sw, sh] = pic.turn % 180 ? [ch, cw] : [cw, ch];
  const k = Math[fit === 'cover' ? 'max' : 'min'](w / sw, h / sh);
  return { k, cw, ch, fw: sw * k, fh: sh * k };
}
// the middle of the picture at a zoom, before it is moved: `top` px from the stage's top while there is black under it (room.js),
// which runs out as it grows
const middle = ({ h, top }, { fh }, z) => (fh * z >= h ? h / 2 : (h - fh ? (top * (h - fh * z)) / (h - fh) : 0) + (fh * z) / 2);
/** x and y kept where the picture still reaches the stage's edges. */
export function held(s, x = s.pic.x, y = s.pic.y, zoom = s.pic.zoom) {
  const f = fitted(s), lx = Math.max(0, (f.fw * zoom - s.w) / 2) / s.w, ly = Math.max(0, (f.fh * zoom - s.h) / 2) / s.h;
  return { x: clamp(x, -lx, lx) || 0, y: clamp(y, -ly, ly) || 0, zoom };
}
/** s: {w, h (the stage, px), ratio, pic, fit, top}. -> {transform, clip} for the <video>, clip null with no crop; null when nothing
 *  of it is needed, so a plain picture stays with the element's own fit. */
export function place(s) {
  const { w, h, pic } = s;
  if (!(w && h && s.ratio) || (pic.zoom === 1 && !pic.turn && !pic.flip && !pic.crop)) return null;
  const f = fitted(s), at = held(s), n = (v) => +v.toFixed(3);
  return {
    transform: `translate(${n(at.x * w)}px, ${n(middle(s, f, pic.zoom) - h / 2 + at.y * h)}px)${pic.flip ? ' scaleX(-1)' : ''} rotate(${pic.turn}deg) scale(${n(f.k * pic.zoom)})`,
    clip: pic.crop ? `inset(${n((h - f.ch) / 2)}px ${n((w - f.cw) / 2)}px)` : null,
  };
}
/** The picture zoomed to `zoom` with what is under the point px, py of the stage staying there: {zoom, x, y}. */
export function zoomAt(s, zoom, px = s.w / 2, py = s.h / 2) {
  zoom = clamp(zoom, 1, ZOOM_MAX);
  if (zoom < 1.02) return { zoom: 1, x: 0, y: 0 };
  const f = fitted(s), a = held(s), by = zoom / s.pic.zoom, m0 = middle(s, f, s.pic.zoom), m1 = middle(s, f, zoom);
  return held(s, (px - s.w / 2) * (1 - by) / s.w + a.x * by, (py - m1 - (py - m0 - a.y * s.h) * by) / s.h, zoom);
}

/** The black borders of a picture from the brightest value every row and column has had, w x h: the width by height of what is
 *  inside, 0 when there are none. The two sides are taken as equal, so the narrower one counts. */
export function insideOf(rows, cols, dark = 26) {
  const edge = (l) => Math.min(l.findIndex((v) => v > dark), [...l].reverse().findIndex((v) => v > dark)), y = edge(rows), x = edge(cols);
  if (y < 0 || x < 0 || (y < rows.length * 0.02 && x < cols.length * 0.02)) return 0;
  return (cols.length - 2 * x) / (rows.length - 2 * y);
}
/** Finds the borders of a video off the page ({v, close} of file.js frameVideo) in five of its frames; closes it. */
export async function findBorders({ v, close }) {
  const W = 320, once = (name) => new Promise((ok, no) => { v.addEventListener(name, ok, { once: true }); v.addEventListener('error', () => no(new Error('it cannot be read')), { once: true }); });
  try {
    if (v.readyState < 1) await once('loadedmetadata');
    const H = Math.round((W * v.videoHeight) / v.videoWidth), c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true }), rows = new Array(H).fill(0), cols = new Array(W).fill(0);
    c.width = W; c.height = H;
    for (const u of [0.15, 0.35, 0.5, 0.65, 0.85]) {
      const there = once('seeked');
      v.currentTime = v.duration * u;
      await there;
      g.drawImage(v, 0, 0, W, H);
      const d = g.getImageData(0, 0, W, H).data;
      for (let i = 0; i < d.length; i += 4) { const l = Math.max(d[i], d[i + 1], d[i + 2]), n = i / 4, x = n % W, y = (n - x) / W; if (l > rows[y]) rows[y] = l; if (l > cols[x]) cols[x] = l; }
    }
    const inside = insideOf(rows, cols), whole = W / H;
    return inside && Math.abs(inside / whole - 1) > 0.02 ? (inside * v.videoWidth) / v.videoHeight / whole : 0;
  } finally { close(); }
}
