// paw.js -- the paw reference library: the paw document (parse / validate, evaluate, bake to .funscript, funscript
// import), the bean (parse / validate / write, evaluate, the exact, coarse and perceptual match, the dct64 frame hash)
// and the .paw pack manifest (build, check, sniff). spec/paw-document.md, spec/bean.md and spec/paw.md are the truth:
// where this file and a spec differ, this file has the bug. No dependencies, no I/O, never changes its input. MIT (LICENSE).

export const VERSION = 1;
export const MAX_BYTES = 16 * 1024 * 1024;
export const CAPS = Object.freeze({ channels: 16, keys: 1000000, layers: 4096, controls: 256, binds: 4096, presets: 64, sections: 4096, options: 64, spans: 4096, label: 128 });
export const SECTIONS = Object.freeze(['intro', 'outro', 'intermission', 'filler', 'cutaway', 'blank', 'climax', 'loop']);
const T_MAX = 2147483647, MS_MAX = 86400000;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/, KIND = /^[a-z][a-z0-9_-]{0,31}(@[1-9][0-9]{0,3})?$/, CHANNEL = /^[a-z][a-z0-9_]{0,31}$/, SECTION = /^[a-z][a-z0-9_-]{0,31}$/;
// the params a control may bind, per known kind: their types
const PARAMS = { variant: { enabled: 'bool', strength: 'unit' }, offset: { enabled: 'bool', strength: 'unit' }, range: { enabled: 'bool', strength: 'unit' }, shift: { enabled: 'bool', ms: 'ms' }, hold: { enabled: 'bool' } };

export class PawError extends Error {}
const fail = (path, msg) => { throw new PawError(`${path}: ${msg}`); };
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isInt = Number.isInteger;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ---- rounding (spec "Arithmetic") ----
/** A binary64 number rounded to the nearest integer, half to even. */
export function roundHalfEven(x) {
  const f = Math.floor(x), d = x - f;
  return d < 0.5 ? f : d > 0.5 ? f + 1 : f % 2 === 0 ? f : f + 1;
}
/** n / d exactly, rounded half to even (n, d integers, d > 0, |n| < 2^53). */
export function divRound(n, d) {
  let q = Math.floor(n / d), r = n - q * d;
  while (r < 0) { q--; r += d; }
  while (r >= d) { q++; r -= d; }
  return 2 * r < d ? q : 2 * r > d ? q + 1 : q % 2 === 0 ? q : q + 1;
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The value of keys K at time t, column c (1 = pos; a range's 1 = lo, 2 = hi): held before the first key and after the
 *  last, linear between, rounded half to even. null for no keys. */
export function valueAt(K, t, c = 1) {
  const n = K.length;
  if (!n) return null;
  if (t <= K[0][0]) return K[0][c];
  if (t >= K[n - 1][0]) return K[n - 1][c];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (K[m][0] <= t) lo = m; else hi = m; }
  const ta = K[lo][0], a = K[lo][c], tb = K[hi][0], b = K[hi][c];
  return ta === t ? a : divRound(a * (tb - ta) + (b - a) * (t - ta), tb - ta);
}

// ---- parse / validate (spec "Document" .. "Presets") ----
/** A paw document from JSON text or an already parsed object: validated, returned unchanged (unknown keys kept). */
export function parse(input) {
  if (typeof input !== 'string') return validate(input);
  if (input.length > MAX_BYTES || (input.length * 3 > MAX_BYTES && new TextEncoder().encode(input).length > MAX_BYTES)) fail('document', `larger than ${MAX_BYTES} bytes`);
  let doc;
  try { doc = JSON.parse(input); } catch { fail('document', 'not JSON'); }
  return validate(doc);
}

const label = (o, path) => { if (has(o, 'label') && !(typeof o.label === 'string' && o.label.length <= CAPS.label)) fail(`${path}.label`, `not a string of at most ${CAPS.label} characters`); };
const list = (o, k, cap) => { if (!has(o, k)) return []; if (!Array.isArray(o[k])) fail(k, 'not a list'); if (o[k].length > cap) fail(k, `more than ${cap} entries`); return o[k]; };
const time = (v, path) => { if (!isInt(v) || v < 0 || v > T_MAX) fail(path, `not an integer 0..${T_MAX}`); };
const span = (o, path) => { time(o.t0, `${path}.t0`); time(o.t1, `${path}.t1`); if (!(o.t0 < o.t1)) fail(path, 't0 not before t1'); };
function keys(K, path, cols, lo = 0) {
  if (!Array.isArray(K)) fail(path, 'not a list');
  if (K.length > CAPS.keys) fail(path, `more than ${CAPS.keys} keys`);
  let prev = -1;
  for (let i = 0; i < K.length; i++) {
    const k = K[i], p = `${path}[${i}]`;
    if (!Array.isArray(k) || k.length !== cols) fail(p, cols === 2 ? 'not a [t, pos] key' : 'not a [t, lo, hi] key');
    time(k[0], p);
    if (k[0] <= prev) fail(p, 'time not after the key before');
    prev = k[0];
    if (lo && k[1] === null) { if (i === 0 || i === K.length - 1) fail(p, 'the first and last offset keys are not null'); continue; }
    for (let c = 1; c < cols; c++) if (!isInt(k[c]) || k[c] < lo || k[c] > 1000) fail(p, lo ? `offset not an integer ${lo}..1000 or null` : 'position not an integer 0..1000');
  }
}
const typeOk = (ty, v) => (ty === 'bool' ? typeof v === 'boolean' : ty === 'unit' ? Number.isFinite(v) && v >= 0 && v <= 1 : ty === 'ms' ? isInt(v) && Math.abs(v) <= MS_MAX : true);

/** Throws PawError (path: what) on the first problem; returns doc unchanged. */
export function validate(doc) {
  if (!isObj(doc)) fail('document', 'not an object');
  if (doc.format !== 'paw') fail('format', 'not "paw"');
  if (!isInt(doc.version) || doc.version < 1) fail('version', 'not an integer >= 1');
  if (doc.version > VERSION) fail('version', `${doc.version} is newer than this reader (${VERSION})`);
  if (!isObj(doc.channels)) fail('channels', 'not an object');
  const names = Object.keys(doc.channels);
  if (names.length > CAPS.channels) fail('channels', `more than ${CAPS.channels}`);
  for (const c of names) { if (!CHANNEL.test(c)) fail(`channels.${c}`, 'not a channel name'); keys(doc.channels[c], `channels.${c}`, 2); }
  if (has(doc, 'durationMs')) time(doc.durationMs, 'durationMs');
  if (has(doc, 'meta')) {
    if (!isObj(doc.meta)) fail('meta', 'not an object');
    for (const k of ['title', 'creator', 'tool']) if (has(doc.meta, k) && !(typeof doc.meta[k] === 'string' && doc.meta[k].length <= CAPS.label)) fail(`meta.${k}`, `not a string of at most ${CAPS.label} characters`);
  }
  list(doc, 'sections', CAPS.sections).forEach((s, i) => {
    const p = `sections[${i}]`;
    if (!isObj(s)) fail(p, 'not an object');
    if (typeof s.name !== 'string' || !SECTION.test(s.name)) fail(`${p}.name`, 'not a section name');
    span(s, p); label(s, p);
  });
  const layers = new Map();
  list(doc, 'layers', CAPS.layers).forEach((L, i) => {
    const p = `layers[${i}]`;
    if (!isObj(L)) fail(p, 'not an object');
    if (typeof L.id !== 'string' || !ID.test(L.id)) fail(`${p}.id`, 'not an id');
    if (layers.has(L.id)) fail(`${p}.id`, `"${L.id}" used twice`);
    if (typeof L.kind !== 'string' || !KIND.test(L.kind)) fail(`${p}.kind`, 'not a kind name');
    if (has(L, 'channel') && !(typeof L.channel === 'string' && CHANNEL.test(L.channel))) fail(`${p}.channel`, 'not a channel name');
    if (has(L, 'enabled') && typeof L.enabled !== 'boolean') fail(`${p}.enabled`, 'not true or false');
    label(L, p);
    layers.set(L.id, L);
    const keyed = L.kind === 'variant' || L.kind === 'offset' || L.kind === 'range';
    if (keyed && has(L, 'strength') && !typeOk('unit', L.strength)) fail(`${p}.strength`, 'not a number 0..1');
    if (keyed) { keys(L.keys, `${p}.keys`, L.kind === 'range' ? 3 : 2, L.kind === 'offset' ? -1000 : 0); if (!L.keys.length) fail(`${p}.keys`, 'empty'); }
    if (L.kind === 'shift') {
      if (!typeOk('ms', L.ms)) fail(`${p}.ms`, `not an integer -${MS_MAX}..${MS_MAX}`);
      if (has(L, 't0') !== has(L, 't1')) fail(p, 't0 and t1 go together');
      if (has(L, 't0')) span(L, p);
    }
    if (L.kind === 'hold') span(L, p);
  });
  const controls = new Map();
  list(doc, 'controls', CAPS.controls).forEach((c, i) => {
    const p = `controls[${i}]`;
    if (!isObj(c)) fail(p, 'not an object');
    if (typeof c.id !== 'string' || !ID.test(c.id)) fail(`${p}.id`, 'not an id');
    if (controls.has(c.id)) fail(`${p}.id`, `"${c.id}" used twice`);
    label(c, p);
    if (c.type === 'bool') { if (typeof c.default !== 'boolean') fail(`${p}.default`, 'not true or false'); }
    else if (c.type === 'number') {
      if (!Number.isFinite(c.min) || !Number.isFinite(c.max) || !(c.min < c.max)) fail(p, 'min and max not numbers with min < max');
      if (!Number.isFinite(c.default) || c.default < c.min || c.default > c.max) fail(`${p}.default`, 'not a number min..max');
      if (has(c, 'step') && !(Number.isFinite(c.step) && c.step > 0)) fail(`${p}.step`, 'not a number > 0');
    } else if (c.type === 'choice') {
      if (!Array.isArray(c.options) || !c.options.length || c.options.length > CAPS.options) fail(`${p}.options`, `not a list of 1..${CAPS.options} names`);
      c.options.forEach((o, k) => { if (typeof o !== 'string' || !o.length || o.length > 64 || c.options.indexOf(o) !== k) fail(`${p}.options[${k}]`, 'not a unique name of 1..64 characters'); });
      if (!c.options.includes(c.default)) fail(`${p}.default`, 'not one of the options');
    } else fail(`${p}.type`, 'not "bool", "number" or "choice"');
    list(c, 'binds', CAPS.binds).forEach((b, k) => {
      const q = `${p}.binds[${k}]`;
      if (!isObj(b)) fail(q, 'not an object');
      const L = layers.get(b.layer);
      if (!L) fail(`${q}.layer`, 'not a layer id');
      if (typeof b.param !== 'string' || !ID.test(b.param)) fail(`${q}.param`, 'not a param name');
      const known = PARAMS[L.kind], ty = known?.[b.param];
      if (known && !ty) fail(`${q}.param`, `a ${L.kind} layer has no "${b.param}"`);
      if (c.type === 'bool' && known && ty !== 'bool') fail(`${q}.param`, 'a bool control binds only "enabled"');
      if (c.type === 'number' && known && ty === 'bool') fail(`${q}.param`, 'a number control binds a number param');
      if (c.type === 'choice') {
        if (!isObj(b.values)) fail(`${q}.values`, 'not an object');
        for (const [o, v] of Object.entries(b.values)) {
          if (!c.options.includes(o)) fail(`${q}.values.${o}`, 'not one of the options');
          if (known && !typeOk(ty, v)) fail(`${q}.values.${o}`, `not a ${ty} value`);
        }
      }
    });
    controls.set(c.id, c);
  });
  const presets = new Set();
  list(doc, 'presets', CAPS.presets).forEach((s, i) => {
    const p = `presets[${i}]`;
    if (!isObj(s)) fail(p, 'not an object');
    if (typeof s.id !== 'string' || !ID.test(s.id)) fail(`${p}.id`, 'not an id');
    if (presets.has(s.id)) fail(`${p}.id`, `"${s.id}" used twice`);
    label(s, p);
    if (!isObj(s.values)) fail(`${p}.values`, 'not an object');
    for (const [k, v] of Object.entries(s.values)) {
      const c = controls.get(k);
      if (!c) fail(`${p}.values.${k}`, 'not a control id');
      if (c.type === 'number' ? !(Number.isFinite(v) && v >= c.min && v <= c.max) : c.type === 'bool' ? typeof v !== 'boolean' : !c.options.includes(v)) fail(`${p}.values.${k}`, 'not a value of that control');
    }
    presets.add(s.id);
  });
  if (has(doc, 'defaultPreset') && !presets.has(doc.defaultPreset)) fail('defaultPreset', 'not a preset id');
  return doc;
}

// ---- controls (spec "Controls", "Evaluation" 1-2) ----
function valueOf(c, v, path) {
  if (c.type === 'bool') { if (typeof v !== 'boolean') fail(path, 'not true or false'); return v; }
  if (c.type === 'number') { if (!Number.isFinite(v)) fail(path, 'not a number'); return clamp(v, c.min, c.max); }
  if (!c.options.includes(v)) fail(path, 'not one of the options');
  return v;
}
/** {control id: value}: the defaults, then the document's default preset, then opts.preset, then opts.controls. */
export function controlValues(doc, { preset = null, controls = {} } = {}) {
  const C = doc.controls || [], byId = new Map(C.map((c) => [c.id, c])), val = {};
  for (const c of C) val[c.id] = c.default;
  const apply = (values, where) => { for (const [k, v] of Object.entries(values || {})) { const c = byId.get(k); if (!c) fail(where, `no control "${k}"`); val[k] = valueOf(c, v, `${where}.${k}`); } };
  const presetOf = (id, where) => (doc.presets || []).find((s) => s.id === id) || fail(where, `no preset "${id}"`);
  if (doc.defaultPreset != null) apply(presetOf(doc.defaultPreset, 'defaultPreset').values, 'defaultPreset');
  if (preset != null) apply(presetOf(preset, 'preset').values, 'preset');
  apply(controls, 'controls');
  return val;
}

// ---- the layer kinds (spec "Layers") ----
const strengthOf = (q) => roundHalfEven(clamp(q.strength ?? 1, 0, 1) * 1000);
const blend = (b, v, S) => divRound(b * 1000 + S * (v - b), 1000);
const before = (K, t) => K.filter((k) => k[0] < t), after = (K, t) => K.filter((k) => k[0] > t);
function clipAtZero(K) {
  if (!K.length || K[0][0] >= 0) return K;
  const i = K.findIndex((k) => k[0] >= 0);
  if (i < 0) return [[0, K[K.length - 1][1]]];
  return K[i][0] === 0 ? K.slice(i) : [[0, valueAt(K, 0)], ...K.slice(i)];
}
const KINDS = {
  variant(K, q) {
    const V = q.keys, S = strengthOf(q), t0 = V[0][0], t1 = V[V.length - 1][0];
    if (S === 0) return K;
    let mid;
    if (S === 1000) mid = V.map((k) => [k[0], k[1]]);
    else {
      const ts = [...new Set([...V.map((k) => k[0]), ...K.filter((k) => k[0] >= t0 && k[0] <= t1).map((k) => k[0])])].sort((a, b) => a - b);
      mid = ts.map((t) => [t, blend(valueAt(K, t), valueAt(V, t), S)]);
    }
    return [...before(K, t0), ...mid, ...after(K, t1)];
  },
  offset(K, q) {
    const D = q.keys.filter((k) => k[1] !== null), drop = new Set(q.keys.filter((k) => k[1] === null).map((k) => k[0]));
    const S = strengthOf(q), t0 = D[0][0], t1 = D[D.length - 1][0];
    if (S === 0) return K;
    const ts = [...new Set([...D.map((k) => k[0]), ...K.filter((k) => k[0] >= t0 && k[0] <= t1 && !drop.has(k[0])).map((k) => k[0])])].sort((a, b) => a - b);
    return [...before(K, t0), ...ts.map((t) => [t, clamp(valueAt(K, t) + divRound(S * valueAt(D, t), 1000), 0, 1000)]), ...after(K, t1)];
  },
  range(K, q) {
    const R = q.keys, S = strengthOf(q);
    if (S === 0) return K;
    return K.map(([t, p]) => { const lo = valueAt(R, t, 1), hi = valueAt(R, t, 2); return [t, blend(p, divRound(lo * 1000 + p * (hi - lo), 1000), S)]; });
  },
  shift(K, q) {
    const ms = clamp(roundHalfEven(q.ms), -MS_MAX, MS_MAX);
    if (!ms) return K;
    const a = has(q, 't0') ? q.t0 : -Infinity, b = has(q, 't0') ? q.t1 : Infinity;
    const moved = K.filter((k) => k[0] >= a && k[0] <= b).map((k) => [k[0] + ms, k[1]]);
    const kept = K.filter((k) => (k[0] < a || k[0] > b) && !(k[0] >= a + ms && k[0] <= b + ms));
    return clipAtZero([...kept, ...moved].sort((x, y) => x[0] - y[0]));
  },
  hold(K, q) {
    const L = valueAt(K, q.t0);
    return [...before(K, q.t0), [q.t0, L], [q.t1, L], ...after(K, q.t1)];
  },
};

// ---- the time remap (spec "Time remap") ----
function checkRemap(R) {
  if (!Array.isArray(R)) fail('remap', 'not a list');
  if (R.length > CAPS.spans) fail('remap', `more than ${CAPS.spans} spans`);
  R.forEach((s, i) => { if (!Array.isArray(s) || s.length !== 2) fail(`remap[${i}]`, 'not a [t0, t1] span'); span({ t0: s[0], t1: s[1] }, `remap[${i}]`); });
}
function remapKeys(K, R) {
  if (!K.length) return [];
  const out = [];
  let off = 0;
  for (const [s0, s1] of R) {
    out.push([off, valueAt(K, s0)]);
    for (const k of K) if (k[0] > s0 && k[0] < s1) out.push([off + k[0] - s0, k[1]]);
    off += s1 - s0;
  }
  if (R.length) out.push([off, valueAt(K, R[R.length - 1][1])]);
  return out;
}

// ---- evaluate / bake / import ----
/**
 * (document, controls, time remap) -> channel keyframes. opts: {preset (id), controls ({id: value}), remap ([[t0, t1], ...]
 * source spans in play order; absent = source time)}. -> {channels: {name: [[t, pos], ...]}, skipped: [{id, kind}] (layers
 * of a kind this library does not know)}.
 */
export function evaluate(doc, opts = {}) {
  validate(doc);
  const val = controlValues(doc, opts), params = new Map((doc.layers || []).map((L) => [L.id, {}]));
  for (const c of doc.controls || []) for (const b of c.binds || []) {
    const v = c.type === 'choice' ? (has(b.values, val[c.id]) ? b.values[val[c.id]] : undefined) : val[c.id];
    if (v !== undefined) params.get(b.layer)[b.param] = v;
  }
  const channels = {}, skipped = [];
  for (const [name, K] of Object.entries(doc.channels)) channels[name] = K.map((k) => [k[0], k[1]]);
  for (const L of doc.layers || []) {
    if (!has(KINDS, L.kind)) { skipped.push({ id: L.id, kind: L.kind }); continue; }
    const q = { ...L, ...params.get(L.id) }, name = q.channel ?? 'stroke', K = channels[name];
    if (q.enabled === false || !K?.length) continue;
    channels[name] = KINDS[L.kind](K, q);
  }
  if (opts.remap != null) { checkRemap(opts.remap); for (const name of Object.keys(channels)) channels[name] = remapKeys(channels[name], opts.remap); }
  return { channels, skipped };
}

/** evaluate, then every channel as a .funscript object (pos / 10, rounded half to even). -> {funscripts: {name: {...}}, skipped}. */
export function bake(doc, opts = {}) {
  const { channels, skipped } = evaluate(doc, opts), funscripts = {};
  for (const [name, K] of Object.entries(channels)) funscripts[name] = { version: '1.0', inverted: false, range: 100, actions: K.map(([t, p]) => ({ at: t, pos: divRound(p, 10) })) };
  return { funscripts, skipped };
}

/** A .funscript (JSON text or object) -> a paw document with one channel (opts.channel, default "stroke"). */
export function fromFunscript(input, { channel = 'stroke' } = {}) {
  let f = input;
  if (typeof input === 'string') {
    if (input.length > MAX_BYTES) fail('funscript', `larger than ${MAX_BYTES} bytes`);
    try { f = JSON.parse(input); } catch { fail('funscript', 'not JSON'); }
  }
  if (!isObj(f) || !Array.isArray(f.actions)) fail('funscript', 'no actions list');
  if (f.actions.length > CAPS.keys) fail('funscript.actions', `more than ${CAPS.keys}`);
  if (!CHANNEL.test(channel)) fail('channel', 'not a channel name');
  const inv = f.inverted === true, by = new Map();
  for (const a of f.actions) {
    if (!isObj(a) || !Number.isFinite(a.at) || !Number.isFinite(a.pos)) continue;
    const at = roundHalfEven(a.at), pos = clamp(a.pos, 0, 100);
    if (at >= 0 && at <= T_MAX) by.set(at, roundHalfEven((inv ? 100 - pos : pos) * 10));
  }
  return { format: 'paw', version: VERSION, channels: { [channel]: [...by].sort((x, y) => x[0] - y[0]) } };
}

// ---- beans (spec/bean.md) ----
export const BEAN_VERSION = 1, BEAN_MAX_BYTES = MAX_BYTES;
export const BEAN_CAPS = Object.freeze({ documents: 8, label: 64 });
/** The coarse match's tolerances: duration within durationMs, frame count within frames (fps must be equal). */
export const MATCH = Object.freeze({ durationMs: 100, frames: 2 });
const BEAN_KEYS = ['format', 'version', 'label', 'author', 'tool', 'created', 'fingerprint', 'documents', 'signature'];
const FP_KEYS = ['sha256', 'durationMs', 'fps', 'frames', 'size', 'shots'];
const DOC_KEYS = ['format', 'version', 'channels', 'durationMs', 'sections', 'layers', 'controls', 'presets', 'defaultPreset', 'meta'];
const HEX64 = /^[0-9a-f]{64}$/, CREATED = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z)?$/;
const count = (v) => isInt(v) && v > 0 && v <= Number.MAX_SAFE_INTEGER;
const only = (o, allowed, path) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(path ? `${path}.${k}` : k, 'not a key a bean may hold'); };
const short = (o, k, path = k) => { if (has(o, k) && !(typeof o[k] === 'string' && o[k].length <= BEAN_CAPS.label)) fail(path, `not a string of at most ${BEAN_CAPS.label} characters`); };
const fpsOk = (f) => Array.isArray(f) && f.length === 2 && f.every((x) => isInt(x) && x > 0 && x <= 1000000);
function noUrls(v, path) {
  if (typeof v === 'string') { if (v.includes('://')) fail(path, 'a URL (a bean carries none)'); return; }
  if (Array.isArray(v)) { v.forEach((x, i) => noUrls(x, `${path}[${i}]`)); return; }
  if (isObj(v)) for (const [k, x] of Object.entries(v)) noUrls(x, `${path}.${k}`);
}

/** A bean from JSON text or an already parsed object: validated, returned unchanged. */
export function parseBean(input) {
  if (typeof input !== 'string') return validateBean(input);
  if (input.length > BEAN_MAX_BYTES || (input.length * 3 > BEAN_MAX_BYTES && new TextEncoder().encode(input).length > BEAN_MAX_BYTES)) fail('bean', `larger than ${BEAN_MAX_BYTES} bytes`);
  let b;
  try { b = JSON.parse(input); } catch { fail('bean', 'not JSON'); }
  return validateBean(b);
}

/** Throws PawError (path: what) on the first problem; returns the bean unchanged. Strict: a key the spec does not name is refused. */
export function validateBean(b) {
  if (!isObj(b)) fail('bean', 'not an object');
  if (b.format !== 'bean') fail('format', 'not "bean"');
  if (!isInt(b.version) || b.version < 1) fail('version', 'not an integer >= 1');
  if (b.version > BEAN_VERSION) fail('version', `${b.version} is newer than this reader (${BEAN_VERSION})`);
  only(b, BEAN_KEYS, '');
  for (const k of ['label', 'author', 'tool']) short(b, k);
  if (has(b, 'created') && !(typeof b.created === 'string' && CREATED.test(b.created))) fail('created', 'not a date or a UTC date-time');
  if (has(b, 'signature') && !isObj(b.signature)) fail('signature', 'not an object');
  const fp = b.fingerprint;
  if (!isObj(fp)) fail('fingerprint', 'not an object');
  only(fp, FP_KEYS, 'fingerprint');
  if (has(fp, 'sha256') && !(typeof fp.sha256 === 'string' && HEX64.test(fp.sha256))) fail('fingerprint.sha256', 'not 64 lowercase hex digits');
  if (!count(fp.durationMs) || fp.durationMs > T_MAX) fail('fingerprint.durationMs', `not an integer 1..${T_MAX}`);
  if (!fpsOk(fp.fps)) fail('fingerprint.fps', 'not [numerator, denominator], integers 1..1000000');
  for (const k of ['frames', 'size']) if (has(fp, k) && !count(fp[k])) fail(`fingerprint.${k}`, 'not a positive integer');
  if (has(fp, 'shots')) checkShots(fp.shots, fp.durationMs, 'fingerprint.shots');
  if (!Array.isArray(b.documents) || !b.documents.length || b.documents.length > BEAN_CAPS.documents) fail('documents', `not a list of 1..${BEAN_CAPS.documents}`);
  b.documents.forEach((d, i) => {
    const p = `documents[${i}]`;
    if (!isObj(d)) fail(p, 'not an object');
    only(d, ['apply', 'paw'], p);
    if (d.apply !== 'add' && d.apply !== 'replace') fail(`${p}.apply`, 'not "add" or "replace"');
    if (!isObj(d.paw)) fail(`${p}.paw`, 'not an object');
    only(d.paw, DOC_KEYS, `${p}.paw`);
    if (isObj(d.paw.meta)) only(d.paw.meta, ['creator', 'tool'], `${p}.paw.meta`);
    try { validate(d.paw); } catch (e) { fail(`${p}.paw`, e.message); }
  });
  noUrls(b, 'bean');
  return b;
}

/** A bean's JSON text, keys in the spec's order, after validating it. fields: {fingerprint, documents, label?, author?, tool?, created?}. */
export function writeBean(fields) {
  const b = { format: 'bean', version: BEAN_VERSION };
  for (const k of BEAN_KEYS.slice(2)) if (fields[k] !== undefined) b[k] = fields[k];
  validateBean(b);
  const text = JSON.stringify(b);
  if (text.length > BEAN_MAX_BYTES || new TextEncoder().encode(text).length > BEAN_MAX_BYTES) fail('bean', `larger than ${BEAN_MAX_BYTES} bytes`);
  return text;
}

/** Every document of a bean evaluated (options[i]: document i's evaluate options) and applied in order onto base (channel
 *  -> keys): "replace" puts each of its channels in place of the one of that name, "add" only adds channels not there yet.
 *  -> {channels, skipped: [{document, id, kind}], dropped: [{document, channel}] (an add that found its channel taken)}. */
export function evaluateBean(bean, { base = {}, options = [] } = {}) {
  validateBean(bean);
  const channels = { ...base }, skipped = [], dropped = [];
  bean.documents.forEach((d, i) => {
    const r = evaluate(d.paw, options[i] || {});
    skipped.push(...r.skipped.map((s) => ({ document: i, ...s })));
    for (const [c, K] of Object.entries(r.channels)) {
      const fresh = !has(channels, c);
      if (d.apply === 'add' && !fresh) dropped.push({ document: i, channel: c });
      else if (fresh && Object.keys(channels).length >= CAPS.channels) dropped.push({ document: i, channel: c });
      else channels[c] = K;
    }
  });
  return { channels, skipped, dropped };
}

/** A frame rate as [numerator, denominator]: a pair is kept, a number snaps to the NTSC rates (24000/1001 ...) and to whole
 *  numbers within 0.0005, else to thousandths. null for no rate. */
export function fpsRational(x) {
  if (Array.isArray(x)) return fpsOk(x) ? x : null;
  if (!(Number.isFinite(x) && x > 0 && x <= 1000000)) return null;
  for (const k of [24, 30, 48, 60, 120, 240]) if (Math.abs(x - (k * 1000) / 1001) < 5e-4) return [k * 1000, 1001];
  if (Math.abs(x - Math.round(x)) < 5e-4) return [Math.round(x), 1];
  let n = Math.round(x * 1000), d = 1000, a = n, c = d;
  while (c) [a, c] = [c, a % c];
  return [n / a, d / a];
}

/** Does a bean (or its fingerprint) belong to a video? video: {sha256?, durationMs, fps: [num, den], frames?, size?,
 *  shots?}. Exact first (equal sha256), then coarse (fps equal, duration and frame count within MATCH), then perceptual
 *  (both have shots). -> {match: "exact" | "coarse" | "perceptual" | null, confidence 0..1, offsetMs, scale (video ms =
 *  bean ms x scale + offsetMs), coverage 0..1, gaps: [[t0, t1]]}. Below SHOTS.sure a perceptual result is null with the
 *  mapping it found. */
export function matchBean(bean, video) {
  const fp = bean?.format === 'bean' ? bean.fingerprint : bean, v = video || {};
  const none = { match: null, confidence: 0, offsetMs: 0, scale: 1, coverage: 0, gaps: [] };
  if (!isObj(fp)) return none;
  const sha = typeof v.sha256 === 'string' ? v.sha256.toLowerCase() : null;
  if (fp.sha256 && sha && fp.sha256 === sha) return { match: 'exact', confidence: 1, offsetMs: 0, scale: 1, coverage: 1, gaps: [] };
  if (!count(fp.durationMs) || !count(v.durationMs)) return none;
  const framed = count(fp.frames) && count(v.frames);
  if (fpsOk(fp.fps) && fpsOk(v.fps) && fp.fps[0] * v.fps[1] === v.fps[0] * fp.fps[1] && Math.abs(fp.durationMs - v.durationMs) <= MATCH.durationMs && !(framed && Math.abs(fp.frames - v.frames) > MATCH.frames)) {
    const sized = count(fp.size) && fp.size === v.size && !(fp.sha256 && sha);
    return { match: 'coarse', confidence: (5 + (framed ? 2 : 0) + (sized ? 2 : 0)) / 10, offsetMs: 0, scale: 1, coverage: 1, gaps: [] };
  }
  if (!has(fp, 'shots') || !has(v, 'shots')) return none;
  checkShots(fp.shots, fp.durationMs, 'fingerprint.shots');
  checkShots(v.shots, v.durationMs, 'video.shots');
  return matchShots(fp.shots, fp.durationMs, v.shots, v.durationMs) || none;
}

// ---- the perceptual layer (spec/bean.md "Shots", "Perceptual matching") ----
/** max: shots a layer may hold; bits: two hashes match within this many bits; tolMs: how far apart two detectors may put
 *  one cut; repeat: a shot matching more than this many on the other side votes nothing; sure: the confidence of a match. */
export const SHOTS = Object.freeze({ max: 2000, bits: 16, tolMs: 250, repeat: 8, sure: 0.5 });
export const BLANK_HASH = '0000000000000000';
const HEX16 = /^[0-9a-f]{16}$/;

function checkShots(s, durationMs, path) {
  if (!isObj(s)) fail(path, 'not an object');
  for (const k of Object.keys(s)) if (!['hash', 'cuts', 'h'].includes(k)) fail(`${path}.${k}`, 'not a key shots may hold');
  if (s.hash !== 'dct64') fail(`${path}.hash`, 'not "dct64"');
  const { cuts, h } = s;
  if (!Array.isArray(cuts) || !cuts.length) fail(`${path}.cuts`, 'not a list of at least one cut');
  if (cuts.length > SHOTS.max) fail(`${path}.cuts`, `more than ${SHOTS.max} shots`);
  if (cuts[0] !== 0) fail(`${path}.cuts[0]`, 'not 0');
  cuts.forEach((t, i) => { if (!isInt(t) || t < 0 || t >= durationMs || (i && t <= cuts[i - 1])) fail(`${path}.cuts[${i}]`, 'not an integer after the cut before it and below durationMs'); });
  if (!Array.isArray(h) || h.length !== cuts.length) fail(`${path}.h`, 'not one entry per cut');
  h.forEach((x, i) => { if (!Array.isArray(x) || x.length !== 3 || !x.every((y) => typeof y === 'string' && HEX16.test(y))) fail(`${path}.h[${i}]`, 'not 3 hashes of 16 lowercase hex digits'); });
}

/** The times to hash in each shot: 25 %, 50 % and 75 % of the way through, in integer ms. cuts: the shots' starts. */
export const shotTimes = (cuts, durationMs) => cuts.map((t0, i) => [1, 2, 3].map((k) => t0 + Math.floor((((cuts[i + 1] ?? durationMs) - t0) * k) / 4)));

/** A frame's active picture: rows and columns trimmed from each edge while their brightest pixel is 32 or less. gray: W x H
 *  gray bytes. -> {x, y, w, h}; the whole frame when the crop would be under 4 px either way. */
export function activeRect(gray, W, H) {
  const col = new Uint8Array(W), row = new Uint8Array(H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = gray[y * W + x]; if (v > col[x]) col[x] = v; if (v > row[y]) row[y] = v; }
  const span = (a) => { let i = 0, j = a.length - 1; while (i < j && a[i] <= 32) i++; while (j > i && a[j] <= 32) j--; return [i, j - i + 1]; };
  const [x, w] = span(col), [y, h] = span(row);
  return w < 4 || h < 4 ? { x: 0, y: 0, w: W, h: H } : { x, y, w, h };
}

/** A crop of a gray frame (W wide) box-averaged to 32 x 32, each cell its pixels' sum divided by their count, rounded down. */
export function crop32(gray, W, r) {
  const out = new Uint8Array(1024);
  const edge = (o, len, i) => o + Math.floor((i * len) / 32);
  for (let j = 0; j < 32; j++) {
    const y0 = edge(r.y, r.h, j), y1 = Math.max(y0 + 1, edge(r.y, r.h, j + 1));
    for (let i = 0; i < 32; i++) {
      const x0 = edge(r.x, r.w, i), x1 = Math.max(x0 + 1, edge(r.x, r.w, i + 1));
      let s = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += gray[y * W + x];
      out[j * 32 + i] = Math.floor(s / ((y1 - y0) * (x1 - x0)));
    }
  }
  return out;
}

const K = Array.from({ length: 8 }, (_, u) => Array.from({ length: 32 }, (_, x) => Math.round(4096 * Math.cos(((2 * x + 1) * u * Math.PI) / 64))));
/** The dct64 hash of a 32 x 32 gray crop: 16 lowercase hex digits, BLANK_HASH for a flat crop. Integer arithmetic throughout. */
export function phash64(p) {
  let S = 0, Q = 0;
  for (const v of p) { S += v; Q += v * v; }
  if (1024 * Q - S * S < 9 * 1024 * 1024) return BLANK_HASH;
  const R = [], C = [];
  for (let y = 0; y < 32; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 32; x++) s += K[u][x] * p[y * 32 + x]; R[y * 8 + u] = s; }
  for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let y = 0; y < 32; y++) s += K[v][y] * R[y * 8 + u]; C[v * 8 + u] = s; }
  const M = C.slice(1).sort((a, b) => a - b)[31], h = [0, 0];
  for (let k = 1; k < 64; k++) if (C[k] > M) h[k >> 5] |= 1 << (31 - (k & 31));
  return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/** A gray frame's dct64 hash: its active picture, cropped to 32 x 32, hashed. */
export const frameHash = (gray, W, H) => phash64(crop32(gray, W, activeRect(gray, W, H)));
/** 8-bit R, G, B to gray: BT.601 luma in 8-bit fixed point. */
export const luma = (r, g, b) => (77 * r + 150 * g + 29 * b) >> 8;

const pop = (x) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
/** The bits two hashes differ in, 0..64. */
export const hashDistance = (a, b) => pop((parseInt(a.slice(0, 8), 16) ^ parseInt(b.slice(0, 8), 16)) >>> 0) + pop((parseInt(a.slice(8), 16) ^ parseInt(b.slice(8), 16)) >>> 0);

// the heaviest window [r0, r0 + 2 tol] over votes sorted by r: -> {weight, r0}
function heaviest(vs) {
  let best = { weight: 0, r0: 0 }, w = 0, j = 0;
  for (let i = 0; i < vs.length; i++) {
    while (j < vs.length && vs[j].r <= vs[i].r + 2 * SHOTS.tolMs) w += vs[j++].w;
    if (w > best.weight) best = { weight: w, r0: vs[i].r };
    w -= vs[i].w;
  }
  return best;
}
const fitLine = (vs) => {
  const n = vs.length, mb = vs.reduce((a, x) => a + x.b, 0) / n, mv = vs.reduce((a, x) => a + x.v, 0) / n;
  const sbb = vs.reduce((a, x) => a + (x.b - mb) ** 2, 0), sbv = vs.reduce((a, x) => a + (x.b - mb) * (x.v - mv), 0);
  const s = sbb ? sbv / sbb : 1;
  return { s, o: mv - s * mb };
};

// spec/bean.md "Perceptual matching", steps 1 to 7; null with no votes
function matchShots(bs, bDur, vsh, vDur) {
  const shots = (s, dur) => s.cuts.map((t0, i) => ({ t0, t1: s.cuts[i + 1] ?? dur, first: i === 0, last: i === s.cuts.length - 1, h: s.h[i].filter((x) => x !== BLANK_HASH).map((x) => [parseInt(x.slice(0, 8), 16), parseInt(x.slice(8), 16)]) }));
  const A = shots(bs, bDur), B = shots(vsh, vDur), D = new Uint8Array(A.length * B.length), na = new Uint32Array(A.length), nb = new Uint32Array(B.length);
  A.forEach((a, i) => B.forEach((c, j) => {
    let d = 64;
    for (const x of a.h) for (const y of c.h) d = Math.min(d, pop((x[0] ^ y[0]) >>> 0) + pop((x[1] ^ y[1]) >>> 0));
    D[i * B.length + j] = d;
    if (d <= SHOTS.bits) { na[i]++; nb[j]++; }
  }));
  const votes = [];
  A.forEach((a, i) => B.forEach((c, j) => {
    const d = D[i * B.length + j];
    if (d > SHOTS.bits || na[i] > SHOTS.repeat || nb[j] > SHOTS.repeat) return;
    const w = 1 - d / 32;
    if (!a.first && !c.first) votes.push({ b: a.t0, v: c.t0, w, d });
    if (!a.last && !c.last) votes.push({ b: a.t1, v: c.t1, w, d });
  }));
  if (!votes.length) return null;
  const under = (s, o) => votes.map((x) => ({ ...x, r: x.v - s * x.b - o })).sort((x, y) => x.r - y.r);
  // step 3: the heaviest window over the candidate scales 1 + m / 2000, m = 0, -1, 1, -2, 2, ... -100, 100
  let best = null;
  for (let k = 0; k <= 200; k++) {
    const s = (2000 + (k % 2 ? -1 : 1) * Math.ceil(k / 2)) / 2000, rs = under(s, 0), h = heaviest(rs);
    if (!best || h.weight > best.weight) best = { ...h, s, rs };
  }
  // step 4: a line through that window, then through every vote within tol of it
  let line = fitLine(best.rs.filter((x) => x.r >= best.r0 && x.r <= best.r0 + 2 * SHOTS.tolMs));
  const I = votes.filter((x) => Math.abs(x.v - line.s * x.b - line.o) <= SHOTS.tolMs);
  line = fitLine(I);
  const near = votes.filter((x) => Math.abs(x.v - line.s * x.b - line.o) <= SHOTS.tolMs);
  // step 5: scale snapped to 1 when it moves the bean's end 20 ms or less, else 6 decimals; offset the median
  const scale = Math.abs(line.s - 1) * bDur <= 20 ? 1 : roundHalfEven(line.s * 1e6) / 1e6;
  const offs = near.map((x) => x.v - scale * x.b).sort((x, y) => x - y), m = offs.length >> 1;
  const offsetMs = roundHalfEven(offs.length % 2 ? offs[m] : (offs[m - 1] + offs[m]) / 2) || 0;
  // step 6: confidence
  const n = new Set(near.map((x) => x.b)).size, W = near.reduce((a, x) => a + x.w, 0), meanD = near.reduce((a, x) => a + x.d, 0) / near.length;
  const W2 = heaviest(under(scale, offsetMs).filter((x) => Math.abs(x.r) > 3 * SHOTS.tolMs)).weight;
  // the mapped span on the video, clipped and rounded (step 7), which E counts cuts in
  const lo = roundHalfEven(Math.min(vDur, Math.max(0, offsetMs))), hi = roundHalfEven(Math.min(vDur, Math.max(0, bDur * scale + offsetMs)));
  const inside = (t) => t > lo + SHOTS.tolMs && t < hi - SHOTS.tolMs;
  const E = Math.min(bs.cuts.slice(1).filter((t) => inside(t * scale + offsetMs)).length, vsh.cuts.slice(1).filter(inside).length);
  // alike: of the bean's time inside the mapped span (its shots with a picture), the share whose shot looks like the video's
  // shot at the mapped middle; a shared intro or bumper matches its cuts but not what follows
  let seen = 0, same = 0;
  A.forEach((a, i) => {
    if (!a.h.length) return;
    const m = ((a.t0 + a.t1) / 2) * scale + offsetMs;
    if (m <= lo || m >= hi) return;
    const j = B.findIndex((c) => m >= c.t0 && m < c.t1);
    if (j < 0 || !B[j].h.length) return;
    seen += a.t1 - a.t0;
    if (D[i * B.length + j] <= SHOTS.bits) same += a.t1 - a.t0;
  });
  const alike = seen ? same / seen : 1;
  let c = Math.min(1, n / 3) * Math.max(0, 1 - W2 / W) * Math.min(1, Math.max(0, (32 - meanD) / 24)) * Math.min(1, n / Math.max(1, E) / 0.7) * Math.min(1, alike / 0.8);
  if (n < 2) c = Math.min(c, 0.3);
  const confidence = roundHalfEven(c * 100) / 100;
  // step 7: what of the video the bean covers
  const gaps = [];
  if (lo > 0) gaps.push([0, lo]);
  if (hi < vDur) gaps.push([hi, vDur]);
  return { match: confidence >= SHOTS.sure ? 'perceptual' : null, confidence, offsetMs, scale, coverage: roundHalfEven(((hi - lo) / vDur) * 1000) / 1000, gaps };
}

// ---- the .paw pack manifest (spec/paw.md) ----
export const PACK = Object.freeze({ format: 'paw', version: '2.1', major: 2, manifest: 'paw.json', v1: Object.freeze({ format: 'pawpack', major: 1, manifest: 'pawpack.json' }) });
export const PACK_ROLES = Object.freeze(['video', 'bean', 'script', 'project', 'runs']);
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/** An entry name a reader may create under its unpack folder: relative, '/'-separated, no '..', no drive, nothing Windows refuses. */
export function safeName(name) {
  const s = typeof name === 'string' ? name : '';
  if (!s || s.length > 400 || s.startsWith('/') || /[\\:<>"|?*\x00-\x1f\x7f]/.test(s)) return false;
  return s.split('/').every((p) => p && p !== '.' && p !== '..' && !/[. ]$/.test(p) && !DEVICE.test(p.split('.')[0].trimEnd()));
}

/** A .paw manifest, keys in the spec's order. fields: {title?, created, app, video, project?, published?}; the writer adds
 *  `files`. A title is checked as a reader checks it. */
export function packManifest({ title, tags, artist, characters, created, app, video = null, project, published } = {}) {
  if (title != null) checkTitle(title);
  if (tags != null) checkTags(tags);
  if (artist != null) checkTitle(artist, 'artist');
  if (characters != null) checkTags(characters, 'characters');
  return { format: PACK.format, version: PACK.version, ...(title != null ? { title } : {}), ...(tags != null ? { tags } : {}), ...(artist != null ? { artist } : {}),
    ...(characters != null ? { characters } : {}), created, app, video, ...(project ? { project } : {}), ...(published ? { published } : {}) };
}
/** Manifest tags or characters (2.1): up to 64 strings of 1 to 64 characters, no `://`, none repeated ignoring case. Throws PawError. */
function checkTags(t, key = 'tags') {
  if (!Array.isArray(t) || t.length > 64) fail(key, `not a list of at most 64 ${key}`);
  const seen = new Set();
  t.forEach((x, i) => {
    if (typeof x !== 'string' || !x.length || [...x].length > 64) fail(`${key}[${i}]`, 'not a string of 1 to 64 characters');
    if (x.includes('://')) fail(`${key}[${i}]`, 'holds a URL');
    if (seen.has(x.toLowerCase())) fail(`${key}[${i}]`, 'repeated');
    seen.add(x.toLowerCase());
  });
}
/** A manifest title or artist (2.1): a string of 1 to 128 characters with no `://`. Throws PawError. */
function checkTitle(t, key = 'title') {
  if (typeof t !== 'string' || !t.length || [...t].length > 128) fail(key, 'not a string of 1 to 128 characters');
  if (t.includes('://')) fail(key, 'holds a URL');
}

/** The entry list of a pack ({name, role, size?, sha256?} each), as a writer is about to write it (listed: false) or as a
 *  manifest lists it (listed: true: size and sha256 required). v1: the .pawpack 1.x rules (no bean, no script needed).
 *  Throws PawError; returns files. */
export function checkPackFiles(files, { listed = true, v1 = false } = {}) {
  if (!Array.isArray(files) || !files.length) fail('files', 'empty');
  const seen = new Set([PACK.manifest, PACK.v1.manifest]), n = {};
  files.forEach((f, i) => {
    const p = `files[${i}]`;
    if (!isObj(f)) fail(p, 'not an object');
    if (!safeName(f.name)) fail(`${p}.name`, `${JSON.stringify(f.name)} is not a plain relative name`);
    if (seen.has(f.name.toLowerCase())) fail(`${p}.name`, `${f.name} is in the pack twice, or named like the manifest`);
    seen.add(f.name.toLowerCase());
    if (typeof f.role !== 'string' || !SECTION.test(f.role)) fail(`${p}.role`, 'not a role name');
    n[f.role] = (n[f.role] || 0) + 1;
    if (listed && !(typeof f.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(f.sha256))) fail(`${p}.sha256`, `${f.name} has no checksum`);
    if (listed && !(isInt(f.size) && f.size >= 0)) fail(`${p}.size`, 'not an integer >= 0');
  });
  for (const r of ['video', 'project', 'runs']) if (n[r] > 1) fail('files', `more than one ${r}`);
  if (!v1 && !n.script) fail('files', 'no script');
  if (!v1 && !n.bean) fail('files', 'no bean');
  return files;
}

/** A manifest read from a pack: a .paw 2.x or a .pawpack 1.x a reader of this version opens. Throws PawError. -> {format,
 *  major, manifest (the entry name it sits under)}. */
export function checkPackManifest(m) {
  if (!isObj(m)) fail('manifest', 'not an object');
  const v1 = m.format === PACK.v1.format;
  if (m.format !== PACK.format && !v1) fail('format', 'not "paw" (or "pawpack")');
  const ver = typeof m.version === 'string' ? /^(\d{1,6})\.(\d{1,6})$/.exec(m.version) : null;
  if (!ver) fail('version', 'not a "MAJOR.MINOR" string');
  const major = Number(ver[1]), top = v1 ? PACK.v1.major : PACK.major;
  if (major > top) fail('version', `${m.format} ${m.version} is newer than this reader`);
  if (!v1 && major < PACK.major) fail('version', 'a paw pack starts at 2.0');
  if (!v1 && m.title !== undefined) checkTitle(m.title);
  if (!v1 && m.tags !== undefined) checkTags(m.tags);
  if (!v1 && m.artist !== undefined) checkTitle(m.artist, 'artist');
  if (!v1 && m.characters !== undefined) checkTags(m.characters, 'characters');
  checkPackFiles(m.files, { v1 });
  return { format: m.format, major, manifest: v1 ? PACK.v1.manifest : PACK.manifest };
}

/** Which pack a file is, from its first bytes (at least 30 + the first entry's name length): "paw", "pawpack" or null. A ZIP
 *  local header at offset 0 whose entry name is paw.json (or pawpack.json). */
export function sniffPack(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length < 30 || b[0] !== 0x50 || b[1] !== 0x4b || b[2] !== 3 || b[3] !== 4) return null;
  const n = b[26] | (b[27] << 8);
  if (b.length < 30 + n) return null;
  const name = String.fromCharCode(...b.subarray(30, 30 + n));
  return name === PACK.manifest ? PACK.format : name === PACK.v1.manifest ? PACK.v1.format : null;
}
