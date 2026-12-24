// edit.js -- the pack editor's model, no DOM: a pack (or a video with its beans and funscripts beside it) as a list of
// entries, the edits made to it, what each bean matches, and the plan Save hands to Rust (src-tauri/src/edit.rs). Every
// edit returns a new model; nothing is written until Save.
//
// An entry is {name, role, from (its name in the pack, copied raw) | path (a file on disk) | text (written here), bean
// (parsed) | script (the funscript's JSON), size, changed}. A video linked in place of the pack's own keeps the pack's
// name for it with the new file's extension, so the beans and funscripts still share its stem (spec/paw.md). id is the name an
// entry had when it was opened or added: it stays through a rename and a replaced file, so changes() can tell those apart.
import { parseBean, writeBean, fromFunscript, packManifest, checkPackManifest, safeName, matchBean, roundHalfEven, PawError, PACK, SHOTS } from '../vendor/paw.js';
import { matchReport, channelOf, movePoints, moveDoc, mapper, mapText, evaluateSource } from './load.js';
import { heatBuckets, scriptStats, count } from './play.js';

export { moveDoc };

/** The longest pack title, in characters (spec/paw.md, manifest 2.1). */
export const TITLE_MAX = 128;
/** Why a pack title is refused, or '' when it can be written. An empty title is no title. */
export function titleProblem(title) {
  const n = [...title].length;
  if (n > TITLE_MAX) return `The title is ${n} characters, and ${TITLE_MAX} is the most a pack title can have.`;
  if (title.includes('://')) return 'A pack title can\'t hold "://", so it can\'t carry a link.';
  return '';
}
/** The most tags (or characters) a pack can have, and the longest one, in characters (manifest 2.1). */
export const TAGS_MAX = 64, TAG_MAX = 64;
/** Why a pack artist is refused, or ''. Same rules as the title. */
export function artistProblem(a) {
  const n = [...a].length;
  if (n > TITLE_MAX) return `The artist is ${n} characters, and ${TITLE_MAX} is the most it can have.`;
  if (a.includes('://')) return 'The artist can\'t hold "://", so it can\'t carry a link.';
  return '';
}
/** One tag or character typed into a chip input, added to list. A repeat ignoring case, a link or one over 64 characters
 *  is refused with the reason. what: 'tag' or 'character'. -> {list, error} */
export function addChip(list, text, what = 'tag') {
  const t = text.trim();
  if (!t) return { list, error: '' };
  if ([...t].length > TAG_MAX) return { list, error: `A ${what} can have ${TAG_MAX} characters at most.` };
  if (t.includes('://')) return { list, error: `A ${what} can't hold "://", so it can't carry a link.` };
  const had = list.find((x) => x.toLowerCase() === t.toLowerCase());
  if (had) return { list, error: `${had} is already there.` };
  if (list.length >= TAGS_MAX) return { list, error: `A pack can have ${TAGS_MAX} ${what}s at most.` };
  return { list: [...list, t], error: '' };
}
/** A list pasted or typed at once, its parts split at commas, semicolons, tabs and lines. A part that is there already is
 *  left out and said; what is refused stays out with the reason. -> {list, error, note} */
export function addChips(list, text, what = 'tag') {
  const parts = text.split(/[,;\t\r\n]+/).map((t) => t.trim()).filter(Boolean), was = list.length;
  if (parts.length < 2) return { ...addChip(list, text.replace(/[,;\t\r\n]+/g, ' '), what), note: '' };
  let had = 0, error = '';
  for (const t of parts) {
    if (list.some((x) => x.toLowerCase() === t.toLowerCase())) { had++; continue; }
    const r = addChip(list, t, what);
    list = r.list;
    error ||= r.error;
  }
  return { list, error, note: had ? `${count(list.length - was, what)} added. ${had} ${had === 1 ? 'was' : 'were'} there already.` : '' };
}
/** What a typed text may become, best first: the names that start with it, then those with a word that does, then those that
 *  hold it, the ones used most first in each. names: [[name, times used]]; not: the names already taken. */
export function suggest(names, text, not = [], n = 8) {
  const q = text.trim().toLowerCase(), taken = new Set(not.map((x) => x.toLowerCase()));
  const rank = (x) => (x.startsWith(q) ? 0 : x.includes(` ${q}`) ? 1 : x.includes(q) ? 2 : 3);
  return names.map(([name, uses]) => ({ name, uses, r: rank(name.toLowerCase()) })).filter((x) => x.r < 3 && !taken.has(x.name.toLowerCase()))
    .sort((a, b) => a.r - b.r || b.uses - a.uses || a.name.localeCompare(b.name)).slice(0, n);
}

/** Why a list of tags or characters is refused (paw.js checkTags), or ''. */
export function chipsProblem(list, what = 'tag') {
  if (list.length > TAGS_MAX) return `There are ${list.length} ${what}s, and ${TAGS_MAX} is the most a pack can have.`;
  let seen = [];
  for (const x of list) { const r = addChip(seen, x, what); if (r.error) return r.error; seen = r.list; }
  return '';
}
/** A bean's fingerprint sha256 that Rust fills with the video's own, taken while the video is copied. */
export const VIDEO_SHA = '0'.repeat(64);
const msg = (e) => (e instanceof PawError || e instanceof Error ? e.message : String(e));
const kindOf = (name) => (/\.bean$/i.test(name) ? 'bean' : /\.funscript$/i.test(name) ? 'funscript' : null);
const stemOf = (name) => name.replace(/\.[^./]*$/, '');

/** An entry for a bean or funscript from its text; error says why it is refused. */
export function scriptEntry(name, role, text, src) {
  const kind = kindOf(name);
  const e = { id: name, name, role, ...src, size: new TextEncoder().encode(text).length, kind };
  try {
    if (kind === 'bean') e.bean = parseBean(text);
    else { e.script = JSON.parse(text); fromFunscript(e.script); }
  } catch (x) { e.error = msg(x); }
  return e;
}

/** A model of a pack read by load.js readPack: texts maps each bean's and funscript's name to its text. video: the facts
 *  of the pack's video ({durationMs, fps [n, d], frames?, size, sha256?}) or null. */
export function fromPack(path, pack, texts, video) {
  const entries = pack.files.map((f) => (texts.has(f.name) && kindOf(f.name)
    ? scriptEntry(f.name, f.role, texts.get(f.name), { from: f.name })
    : { id: f.name, name: f.name, role: f.role, from: f.name, size: f.size }));
  const { files, ...manifest } = pack.manifest;
  return { mode: 'pack', src: path, dest: path, manifest, title: manifest.title ?? '', ...details(manifest), entries, video, oldVideo: video, map: null };
}

/** The pack's 2.1 details as the editor holds them: {tags, artist, characters}, '' and [] for none. */
const details = (d = {}) => ({ tags: d.tags ?? [], artist: d.artist ?? '', characters: d.characters ?? [] });

/** A model for a Stash scene with no pack: only its tags, studio (the artist) and performers (the characters), written to
 *  Stash and never to a file. scene: {id, title, tags, artist, characters} as names. */
export const fromStash = (scene) => ({ mode: 'stash', src: null, dest: null, manifest: null, title: scene.title ?? '', ...details(scene), entries: [], video: null, oldVideo: null, map: null });

/** A model for Make a pack: a video ({name, path, size}, its facts) and the beans and funscripts beside it ({name, path,
 *  text}). The pack goes beside the video as <video stem>.paw. */
export function fromLoose(video, facts, scripts) {
  const dir = video.path.slice(0, video.path.length - video.name.length);
  return {
    mode: 'make', src: null, dest: `${dir}${stemOf(video.name)}.paw`, manifest: null, title: '', ...details(),
    entries: [{ name: video.name, role: 'video', path: video.path, size: video.size }, ...scripts.map((s) => scriptEntry(s.name, kindOf(s.name) === 'bean' ? 'bean' : 'script', s.text, { path: s.path }))],
    video: facts, oldVideo: facts, map: null,
  };
}

export const setTitle = (m, title) => ({ ...m, title });
/** One of the details set: key 'tags', 'artist' or 'characters'. */
export const setDetail = (m, key, value) => ({ ...m, [key]: value });

// a file dropped on the window has no path the page can see, so its text is what Save writes
const from = (f) => (f.path ? { path: f.path } : { text: f.text });
/** Beans and funscripts added ({name, path, text} each, no path for a dropped one): a bad one is refused with the reason; a name the pack has already
 *  is replaced. -> {model, refused: [lines]} */
export function addScripts(m, files) {
  const refused = [];
  let entries = m.entries;
  for (const f of files) {
    const kind = kindOf(f.name);
    if (!kind) { refused.push(`${f.name}: not a .bean or .funscript.`); continue; }
    if (!safeName(f.name)) { refused.push(`${f.name}: not a name a pack may hold.`); continue; }
    const e = scriptEntry(f.name, kind === 'bean' ? 'bean' : 'script', f.text, { ...from(f), changed: true });
    if (e.error) { refused.push(`${f.name} is refused: ${e.error}`); continue; }
    const at = entries.findIndex((x) => x.name.toLowerCase() === f.name.toLowerCase());
    entries = at < 0 ? [...entries, e] : entries.map((x, i) => (i === at ? { ...e, id: x.id, picked: f.name } : x));
  }
  return { model: { ...m, entries }, refused };
}

export const removeEntry = (m, name) => ({ ...m, entries: m.entries.filter((e) => e.name !== name) });

/** Another file ({name, path, text}) in the place of an entry, under the entry's own name. It has to be of the same kind.
 *  -> {model, error} */
export function replaceEntry(m, name, file) {
  const e = m.entries.find((x) => x.name === name);
  if (!e?.kind || kindOf(file.name) !== e.kind) return { model: m, error: `${file.name} is not a ${e?.kind === 'bean' ? '.bean' : '.funscript'}, so it can't replace ${name}.` };
  const n = scriptEntry(name, e.role, file.text, { ...from(file), changed: true, picked: file.name });
  if (n.error) return { model: m, error: `${file.name} is refused: ${n.error}` };
  return { model: { ...m, entries: m.entries.map((x) => (x === e ? { ...n, id: e.id } : x)) }, error: '' };
}

/** An entry under another name, given without the extension, which stays. -> {model, error} */
export function renameEntry(m, name, stem) {
  const e = m.entries.find((x) => x.name === name), next = stem.trim() + /\.[^./]*$/.exec(name)[0];
  if (!e || next === name || !stem.trim()) return { model: m, error: '' };
  if (!safeName(next)) return { model: m, error: `${next} is not a name a pack may hold.` };
  if (m.entries.some((x) => x !== e && x.name.toLowerCase() === next.toLowerCase())) return { model: m, error: `${next} is in the pack already.` };
  return { model: { ...m, entries: m.entries.map((x) => (x === e ? { ...e, name: next } : x)) }, error: '' };
}

/** A bean moved to place `to` among the beans, or a funscript among the funscripts. The first bean is the pack's own: a
 *  player opens on it (spec/paw.md). */
export function moveEntry(m, name, to) {
  const e = m.entries.find((x) => x.name === name), kin = m.entries.filter((x) => x.kind === e.kind && x !== e);
  kin.splice(Math.max(0, Math.min(kin.length, to)), 0, e);
  let i = 0;
  const entries = m.entries.map((x) => (x.kind === e.kind ? kin[i++] : x));
  return entries.every((x, k) => x === m.entries[k]) ? m : { ...m, entries };
}

const motions = new WeakMap();
/** What the editor draws of a bean or funscript: {K (its stroke, else its first channel, evaluated), dur (ms, to its last
 *  point), axes, buckets (its speeds over dur), points, stats (play.js scriptStats)}, or null when it cannot be read. */
export function motionOf(e) {
  const of = e.bean ?? e.script;
  if (!of || e.error) return null;
  if (motions.has(of)) return motions.get(of);
  let r = null;
  try {
    const c = e.bean ? 'stroke' : channelOf(e.name);
    const { channels } = evaluateSource(e.bean ? { kind: 'bean', bean: e.bean } : { kind: 'funscript', doc: fromFunscript(e.script, { channel: c }) });
    const K = channels.stroke?.length ? channels.stroke : Object.values(channels).find((k) => k.length) ?? [], dur = K.at(-1)?.[0] ?? 0;
    r = { K, dur, axes: Object.keys(channels), buckets: heatBuckets(K, dur, 480), points: Object.values(channels).reduce((a, k) => a + k.length, 0), stats: scriptStats(K) };
  } catch { /* what is wrong is said by Save */ }
  motions.set(of, r);
  return r;
}

/** A bean's label and author changed: the bean is written again with writeBean. A signed bean is refused, since a
 *  changed bean no longer matches its signature. -> {model, error} */
export function setBean(m, name, { label, author }) {
  const e = m.entries.find((x) => x.name === name);
  if (!e?.bean) return { model: m, error: `${name} is not a bean.` };
  if (e.bean.signature) return { model: m, error: `${name} is signed. Changing it would break the signature, so it is not edited.` };
  const clean = (s) => (s?.trim() ? s.trim() : undefined);
  try {
    const bean = { ...e.bean, label: clean(label), author: clean(author) };
    const text = writeBean(bean);
    return { model: { ...m, entries: m.entries.map((x) => (x === e ? { ...e, bean: JSON.parse(text), text, from: undefined, path: undefined, size: text.length, changed: true } : x)) }, error: null };
  } catch (x) { return { model: m, error: `${name}: ${msg(x)}` }; }
}

/** A video linked in place of the pack's own. file: {name, path, size, blob: what the page plays and measures}; facts: the new video's {durationMs, fps, frames?,
 *  size, sha256?, width, height}. The alignment is measured afterwards (setMap). */
export function linkVideo(m, file, facts) {
  const old = m.entries.find((e) => e.role === 'video');
  const ext = /\.[^./]*$/.exec(file.name)?.[0] ?? '';
  const name = old ? stemOf(old.name) + ext.toLowerCase() : file.name;
  const entry = { id: old?.id ?? name, name, role: 'video', path: file.path, size: file.size, changed: true, picked: file.name, blob: file.blob };
  const entries = old ? m.entries.map((e) => (e === old ? entry : e)) : [entry, ...m.entries];
  return { ...m, entries, video: { ...facts, name }, map: null, shots: null };
}

// ---- re-encoding a webm or mkv (src-tauri/src/encode.rs) ----

/** The video Save would put in the pack, when it is a webm or mkv: its frame rate can't be read (mp4.js reads MP4 and MOV
 *  only), so it is offered a re-encode to MP4. -> encode_start's {path, entry?} plus its file name, or null. A pack's own
 *  video is read in place, as the entry of the pack. */
export function encodeSource(m) {
  const v = m?.entries.find((e) => e.role === 'video');
  if (!v || !/\.(webm|mkv)$/i.test(v.name)) return null;
  if (v.path) return { path: v.path, name: v.picked ?? v.path.split(/[\\/]/).pop() };
  return v.from && m.src ? { path: m.src, entry: v.from, name: v.name } : null;
}

/** The video that was opened back in place of the one linked: the scripts are as they were. */
export const keepVideo = (m, opened) => ({ ...m, entries: m.entries.map((e) => (e.role === 'video' ? opened.entries.find((x) => x.role === 'video') ?? null : e)).filter(Boolean), video: opened.video, map: null, shots: null });

/** The MP4 an encode made ({path, size, encoder, blob}) in place of the webm or mkv, named <stem>.mp4, with its facts. same: it
 *  stands for the video that was opened (the pack's own, or Make a pack's), so it is the same frames at the same times and
 *  the scripts go onto it at offset 0 and scale 1 (sameMap). -> {model, same} */
export function useEncoded(m, file, facts) {
  const v = m.entries.find((e) => e.role === 'video');
  const was = v.picked ?? v.path?.split(/[\\/]/).pop() ?? v.name;
  const r = linkVideo(m, { name: `${stemOf(v.name)}.mp4`, path: file.path, size: file.size, blob: file.blob }, facts), same = !v.changed;
  const entries = r.entries.map((e) => (e.role === 'video' ? { ...e, picked: was, encoder: file.encoder, same } : e));
  return { model: { ...r, entries }, same };
}

/** The mapping for an MP4 made from the opened video: offset 0, scale 1, Move ticked; the alignment (r, alignVideos'
 *  result, or null when it failed) stays to confirm it, with what it found. same: the beans show their match against the
 *  MP4 by length and frame rate, since a clip with no cuts gives the alignment no confidence. */
export const sameMap = (r) => ({ ...(r ?? { confidence: 0 }), found: r?.confidence > 0 ? r.offsetMs : null, offsetMs: 0, scale: 1, apply: true, same: true });

/** Runs encode_start through call (invoke), its "encode-progress" events through on (listen), and gives onProgress
 *  {p, speed, leftMs}: leftMs is the time so far over the share done, once 2% is done. -> encode_start's {path, encoder,
 *  codec}; throws ffmpeg's last error line. */
export async function reencode(src, { call, on, onProgress = () => {}, now = Date.now }) {
  const t0 = now();
  const off = await on('encode-progress', (e) => {
    const { p, speed } = e.payload;
    onProgress({ p, speed, leftMs: p >= 0.02 ? Math.round(((now() - t0) / p) * (1 - p)) : null });
  });
  try { return await call('encode_start', { path: src.path, entry: src.entry ?? null }); } finally { off(); }
}

/** The alignment found (align.js alignVideos: matchBean's result), and whether Save moves the scripts by it. offsetMs can
 *  be set by hand. */
export const setMap = (m, map) => ({ ...m, map });

// ---- moving scripts onto the new video ----

// a funscript metadata time: ms as a number, or "HH:MM:SS.mmm" as OpenFunscripter writes chapters and bookmarks
const fromClock = (s) => { const m = /^(\d+):(\d\d):(\d\d(?:\.\d+)?)$/.exec(s); return m ? (m[1] * 3600 + m[2] * 60 + +m[3]) * 1000 : null; };
const toClock = (ms) => { const p = (n, w = 2) => String(Math.floor(n)).padStart(w, '0'); return `${p(ms / 3600000)}:${p((ms / 60000) % 60)}:${p((ms / 1000) % 60)}.${p(ms % 1000, 3)}`; };
const actPoint = (a) => ({ t: a.at, v: typeof a.pos === 'number' ? a.pos : null });
const moveActions = (A, at, dur) => movePoints(A, at, dur, actPoint, (a, t, v) => ({ ...a, at: Math.round(t), pos: v }));
const shiftTime = (x, at, dur) => {
  const ms = typeof x === 'number' ? x : fromClock(x);
  if (ms == null) return { x, t: null };
  const t = Math.round(at(ms));
  return { x: typeof x === 'number' ? Math.min(dur, Math.max(0, t)) : toClock(Math.min(dur, Math.max(0, t))), t };
};

/** A funscript mapped onto a video dur ms long (map: {offsetMs, scale} or an offset in ms): its actions and every embedded axis's (those outside dropped and
 *  counted, a point added at an edge the motion crosses), its metadata's chapters (clipped; those wholly outside
 *  dropped) and bookmarks (those outside dropped), and metadata.duration set to the new length in the unit it had.
 *  -> {script, dropped} */
export function moveFunscript(f, map, dur) {
  const off = mapper(map);
  const [actions, dropped] = moveActions(f.actions, off, dur);
  const out = { ...f, actions };
  let n = dropped;
  if (Array.isArray(f.axes)) out.axes = f.axes.map((x) => { if (!Array.isArray(x?.actions)) return x; const [a, d] = moveActions(x.actions, off, dur); n += d; return { ...x, actions: a }; });
  const md = f.metadata;
  if (md && typeof md === 'object') {
    const m = (out.metadata = { ...md });
    if (Array.isArray(md.chapters)) m.chapters = md.chapters.filter((c) => {
      const a = shiftTime(c?.startTime, off, dur), b = shiftTime(c?.endTime, off, dur);
      return a.t == null || b.t == null || (b.t > 0 && a.t < dur);
    }).map((c) => ({ ...c, startTime: shiftTime(c.startTime, off, dur).x, endTime: shiftTime(c.endTime, off, dur).x }));
    if (Array.isArray(md.bookmarks)) m.bookmarks = md.bookmarks.filter((b) => { const t = shiftTime(b?.time, off, dur).t; return t == null || (t >= 0 && t <= dur); })
      .map((b) => ({ ...b, time: shiftTime(b.time, off, dur).x }));
    // seconds as OpenFunscripter writes it, unless it is plainly ms (over 10 times the last action's time in seconds)
    if (typeof md.duration === 'number') m.duration = md.duration > (10 * (f.actions.at(-1)?.at ?? 0)) / 1000 ? dur : dur / 1000;
  }
  return { script: out, dropped: n };
}

/** A video's shots (align.js videoShots) for a fingerprint durMs long: the cuts at or past its end are dropped. */
const fitShots = (s, durMs) => { const n = s.cuts.filter((t) => t < durMs).length; return { hash: s.hash, cuts: s.cuts.slice(0, n), h: s.h.slice(0, n) }; };

/** The video as a bean's fingerprint: its sha256 is VIDEO_SHA, for Rust to fill, and its shots when they were measured.
 *  Null when the frame rate cannot be read (a fingerprint needs it). */
export function fingerprintOf(v, shots) {
  if (!v?.fps || !(v.durationMs > 0)) return null;
  const durationMs = Math.round(v.durationMs);
  return { sha256: VIDEO_SHA, durationMs, fps: v.fps, ...(v.frames ? { frames: v.frames } : {}), size: v.size, ...(shots ? { shots: fitShots(shots, durationMs) } : {}) };
}

// the beans Save gives the video's shots besides those it moves: one made here from the funscripts, and in Make a pack an
// unsigned bean with no shots that matches the video exactly or by length and frame rate
const shotless = (m) => m.entries.filter((e) => e.bean && !e.bean.signature && !e.bean.fingerprint.shots
  && (e.videoSha || (m.mode === 'make' && m.video && ['exact', 'coarse'].includes(matchBean(e.bean, m.video).match))));
/** Save has to measure the video's shots first (m.shots, align.js videoShots): a bean it writes gets them. */
export const needsShots = (m) => !m.shots && (!!m.map?.apply || shotless(m).length > 0);

let memo = null; // the last result: a title typed or a tag added asks again for the same scripts
/** What Save does to each bean and funscript when the scripts are moved: [{name, kind, dropped, total, text}] or an error.
 *  Every time moves by the mapping, new = old x scale + offsetMs. Beans get the new video's fingerprint and shots. */
export function moved(m) {
  if (!m.map?.apply) return { list: [], error: null };
  const of = [m.entries, m.map, m.video, m.shots];
  if (!memo || of.some((x, i) => x !== memo.of[i])) memo = { of, r: moveAll(m) };
  return memo.r;
}
function moveAll(m) {
  const off = { offsetMs: Math.round(m.map.offsetMs || 0), scale: m.map.scale ?? 1 }, dur = Math.round(m.video.durationMs), fp = fingerprintOf(m.video, m.shots);
  if (!fp) return { list: [], error: 'The new video\'s frame rate cannot be read (only MP4 and MOV carry it), so a bean cannot be given its fingerprint. Link it without moving the scripts.' };
  const list = [];
  for (const e of m.entries) {
    try {
      if (e.bean) {
        if (e.bean.signature) return { list, error: `${e.name} is signed, so it cannot be moved onto the new video. Remove it first.` };
        let dropped = 0, total = 0;
        const documents = e.bean.documents.map((d) => {
          total += Object.values(d.paw.channels).reduce((a, k) => a + k.length, 0);
          const r = moveDoc(d.paw, off, dur);
          dropped += r.dropped;
          return { ...d, paw: r.doc };
        });
        list.push({ name: e.name, kind: 'bean', dropped, total, text: writeBean({ ...e.bean, fingerprint: fp, documents }) });
      } else if (e.script) {
        const r = moveFunscript(e.script, off, dur);
        list.push({ name: e.name, kind: 'funscript', dropped: r.dropped, total: e.script.actions.length, text: JSON.stringify(r.script) });
      }
    } catch (x) { return { list, error: `${e.name} cannot be moved: ${msg(x)}` }; }
  }
  return { list, error: null };
}

/** A bean made from the funscripts, for a pack that has none (a .paw needs one): one paw document with a channel per
 *  funscript, named by its axis, fingerprinted to the video. -> {model, error} */
export function beanFromFunscripts(m, created = new Date().toISOString().slice(0, 10)) {
  const fp = fingerprintOf(m.video);
  if (!fp) return { model: m, error: 'The video\'s frame rate cannot be read (only MP4 and MOV carry it), so a bean cannot be made for it.' };
  const channels = {};
  for (const e of m.entries.filter((x) => x.script)) {
    const c = channelOf(e.name);
    if (!channels[c]) channels[c] = fromFunscript(e.script, { channel: c }).channels[c];
  }
  if (!Object.keys(channels).length) return { model: m, error: 'There is no funscript to make a bean from.' };
  const video = m.entries.find((e) => e.role === 'video');
  const name = `${stemOf(video?.name ?? 'pack')}.bean`;
  try {
    const text = writeBean({ tool: 'PawPlayer', created, fingerprint: fp, documents: [{ apply: 'replace', paw: { format: 'paw', version: 1, channels } }] });
    const e = { ...scriptEntry(name, 'bean', text, {}), text, changed: true, videoSha: true };
    return { model: { ...m, entries: [...m.entries.filter((x) => x.name.toLowerCase() !== name.toLowerCase()), e] }, error: null };
  } catch (x) { return { model: m, error: msg(x) }; }
}

// ---- what the editor shows ----

const rate = (fps) => (Array.isArray(fps) ? Math.round((fps[0] / fps[1]) * 1000) / 1000 : fps ?? null);
/** A bean beanMs long on a video newMs long through a mapping {offsetMs, scale, confidence} (spec/bean.md step 7), in
 *  matchBean's shape: what of the video it covers, and the spans it has no motion for. match is "perceptual" from
 *  SHOTS.sure, else null. */
export function through(beanMs, map, newMs) {
  const scale = map.scale ?? 1, offsetMs = map.offsetMs ?? 0, clip = (t) => roundHalfEven(Math.min(newMs, Math.max(0, t)));
  const lo = clip(offsetMs), hi = clip(beanMs * scale + offsetMs), gaps = [];
  if (lo > 0) gaps.push([0, lo]);
  if (hi < newMs) gaps.push([Math.max(lo, hi), newMs]);
  return { match: map.confidence >= SHOTS.sure ? 'perceptual' : null, confidence: map.confidence, offsetMs, scale, coverage: roundHalfEven((Math.max(0, hi - lo) / newMs) * 1000) / 1000, gaps };
}

/** Each bean against the video as it would be saved: matchReport (exact, coarse or none, with the reason), and with a new
 *  video and a mapping, the bean through it. -> [{name, report, shot}] */
export function beanMatches(m) {
  return m.entries.filter((e) => e.bean).map((e) => ({
    name: e.name,
    report: m.video ? matchReport(e.bean, m.video) : null,
    shot: m.map && m.video?.durationMs ? through(e.bean.fingerprint.durationMs, m.map, m.video.durationMs) : null,
  }));
}

/** Why Save would be refused now, one line each; [] when it can save. */
export function problems(m) {
  const out = [m.mode === 'stash' ? '' : titleProblem(m.title.trim()), artistProblem(m.artist.trim()), chipsProblem(m.tags), chipsProblem(m.characters, 'character')].filter(Boolean);
  if (m.mode === 'stash') return out;
  if (!m.entries.some((e) => e.role === 'bean')) out.push('A .paw needs at least one bean. Add one, or make one from the funscripts.');
  if (!m.entries.some((e) => e.role === 'script')) out.push('A .paw needs at least one funscript, for players that do not read beans. Add one.');
  for (const e of m.entries) if (e.error) out.push(`${e.name} cannot be read: ${e.error}`);
  const mv = moved(m);
  if (mv.error) out.push(mv.error);
  return out;
}

/** The changes, for the unsaved marker: true once anything differs from what was opened. */
export const dirty = (m, opened) => m !== opened && (m.title.trim() !== opened.title || m.artist.trim() !== opened.artist || String(m.tags) !== String(opened.tags)
  || String(m.characters) !== String(opened.characters) || m.entries.length !== opened.entries.length || m.entries.some((e, i) => e !== opened.entries[i]) || m.mode === 'make');

/** What Save would change, one short line each, in the order the screen has them. */
export function changes(m, opened) {
  if (!dirty(m, opened)) return [];
  const out = [], idOf = (e) => e.id ?? e.name, was = new Map(opened.entries.map((e) => [idOf(e), e])), ids = new Set(m.entries.map(idOf));
  if (m.mode === 'make') out.push(`New pack ${m.dest.split(/[\\/]/).pop()}`);
  for (const [key, name] of [['title', 'Title'], ['artist', m.mode === 'stash' ? 'Studio' : 'Artist']]) {
    const to = m[key].trim();
    if (to !== opened[key]) out.push(to ? `${name}: ${to}` : `${name} removed`);
  }
  for (const [key, name] of [['tags', 'Tags'], ['characters', m.mode === 'stash' ? 'Performers' : 'Characters']]) {
    const has = (l, x) => l.includes(x), add = m[key].filter((x) => !has(opened[key], x)), gone = opened[key].filter((x) => !has(m[key], x));
    if (add.length || gone.length) out.push(`${name}: ${[...add.map((x) => `+${x}`), ...gone.map((x) => `\u2212${x}`)].join(', ')}`);
    else if (String(m[key]) !== String(opened[key])) out.push(`${name}: another order`);
  }
  const video = m.entries.find((e) => e.role === 'video');
  if (video?.changed) out.push(video.encoder ? `Video: ${video.picked} as MP4` : `Video: ${video.picked}`);
  const scripts = m.entries.filter((e) => e.kind);
  if (m.map?.apply && !(m.map.same && !m.map.offsetMs)) {
    const n = moved(m).list.reduce((a, x) => a + x.dropped, 0), how = mapText(m.map);
    if (how !== 'as it is' || n) out.push(`${count(scripts.length, 'script')} moved ${how}${n ? `, ${count(n, 'point')} cut off` : ''}`.replace('moved as it is, ', ': '));
  }
  for (const e of m.mode === 'make' ? [] : scripts) {
    const o = was.get(idOf(e));
    if (!o) { out.push(`${e.name} added`); continue; }
    if (o.name !== e.name) out.push(`${o.name} renamed ${e.name}`);
    if (e.picked) out.push(`${e.name} replaced${e.picked === e.name ? '' : ` by ${e.picked}`}`);
    else if (e.bean && e.bean !== o.bean) {
      const what = ['label', 'author'].filter((k) => (e.bean[k] ?? '') !== (o.bean[k] ?? '')).map((k) => (e.bean[k] ? `${k} ${e.bean[k]}` : `no ${k}`));
      if (what.length) out.push(`${e.name}: ${what.join(', ')}`);
    }
  }
  for (const e of opened.entries) if (e.kind && !ids.has(idOf(e))) out.push(`${e.name} removed`);
  const order = (x, y) => x.entries.filter((e) => e.kind && y.has(idOf(e))).map(idOf).join('\n');
  if (order(m, was) !== order(opened, ids)) out.push('Scripts in another order');
  return out;
}

/** The plan for edit_save: the manifest without files, and the entries in pack order (the video, the beans, the
 *  funscripts, then the rest as they were). app: {name, version, commit}. */
export function plan(m, dest = m.dest, { app = { name: 'PawPlayer', version: null, commit: null }, now = new Date().toISOString() } = {}) {
  const mv = new Map(moved(m).list.map((x) => [x.name, x]));
  if (m.shots) for (const e of shotless(m)) if (!mv.has(e.name)) mv.set(e.name, { text: writeBean({ ...e.bean, fingerprint: { ...e.bean.fingerprint, shots: fitShots(m.shots, e.bean.fingerprint.durationMs) } }) });
  const order = ['video', 'bean', 'script'];
  const entries = [...m.entries].sort((a, b) => ((order.indexOf(a.role) + 1 || 9) - (order.indexOf(b.role) + 1 || 9))).map((e) => {
    const out = { name: e.name, role: e.role };
    const text = mv.get(e.name)?.text ?? e.text;
    if (text !== undefined) { out.text = text; if (mv.get(e.name)?.kind === 'bean' || e.videoSha) out.videoSha = true; }
    else if (e.path) out.path = e.path;
    else out.from = e.from;
    return out;
  });
  const v = m.video, linked = m.entries.find((e) => e.role === 'video');
  const video = linked ? { name: linked.name, durationMs: v?.durationMs ?? null, fps: rate(v?.fps), width: v?.width ?? null, height: v?.height ?? null, size: linked.size ?? v?.size ?? null } : null;
  // an edit keeps the pack's manifest (its created time is how the library remembers where you stopped) and its 2.x
  // version, and only writes over what changed; a new pack gets a new one. A title, tags, an artist and characters are 2.1
  // keys, so a 2.0 pack that gets one is written as 2.1
  const t = m.title.trim(), artist = m.artist.trim();
  const more = { ...(m.tags.length ? { tags: m.tags } : {}), ...(artist ? { artist } : {}), ...(m.characters.length ? { characters: m.characters } : {}) };
  const keep = m.manifest && { ...m.manifest, video: linked?.changed ? video : m.manifest.video ?? video };
  let version = keep ? (/^2\.\d{1,6}$/.test(keep.version) ? keep.version : '2.0') : PACK.version;
  if ((t || Object.keys(more).length) && Number(version.split('.')[1]) < 1) version = '2.1';
  const { format, version: was, title, tags, artist: a, characters, ...rest } = keep ?? packManifest({ created: now, app, video });
  const base = { format: 'paw', version, ...(t ? { title: t } : {}), ...more, ...rest };
  checkPackManifest({ ...base, files: entries.map((e) => ({ ...e, size: 0, sha256: VIDEO_SHA })) });
  return { src: m.src, dest, manifest: base, entries };
}
