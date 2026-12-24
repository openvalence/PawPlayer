// load.js -- the non-UI logic: what a dropped file is, a .paw pack read and checked, a bean matched against a video, a
// source (a bean or a funscript) evaluated. Everything that touches the paw formats goes through the vendored paw.js.
import { isSubs, subsText } from './tracks.js';
import { PawError, parseBean, fromFunscript, evaluate, evaluateBean, matchBean, fpsRational, sniffPack, checkPackManifest, validate, roundHalfEven, MATCH } from '../vendor/paw.js';
import { readZip, crc32 } from './zip.js';
import { probeMp4 } from './mp4.js';

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv)$/i, HASH_MAX = 256 * 1024 * 1024, MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' };
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const videoType = (name) => MIME[name.split('.').pop().toLowerCase()] || '';

/** SHA-256 of a Blob or LocalFile as 64 hex digits; null above 256 MiB (a Blob's digest needs it whole in memory). */
export async function sha256(blob) {
  return blob.size > HASH_MAX ? null : blob.sha256 ? blob.sha256() : hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
}

/** "pack", "bean", "funscript", "video" or null for a file {name, blob}. A pack is told by its first bytes, not its name. */
export async function classify({ name, blob }) {
  if (sniffPack(await blob.slice(0, 42).arrayBuffer())) return 'pack';
  if (/\.bean$/i.test(name)) return 'bean';
  if (/\.funscript$/i.test(name)) return 'funscript';
  if (isSubs(name)) return 'subs';
  if (VIDEO_EXT.test(name) || blob.type.startsWith('video/')) return 'video';
  return null;
}

/** A .paw / .pawpack read: its manifest checked by checkPackManifest, every listed entry present with its size and SHA-256.
 *  -> {manifest, format, major, files: [{name, role, size, state}], entries: Map(name -> Blob)}. Throws Error with a plain message. */
export async function readPack(blob) {
  const zip = await readZip(blob), first = zip[0];
  if (!first || (first.name !== 'paw.json' && first.name !== 'pawpack.json')) throw new Error('The first entry is not paw.json or pawpack.json.');
  if (first.size > 64 * 1024 * 1024) throw new Error('The manifest is larger than 64 MiB.');
  const raw = new Uint8Array(await first.blob.arrayBuffer());
  if (crc32(raw) !== first.crc) throw new Error('The manifest fails its CRC check.');
  let manifest;
  try { manifest = JSON.parse(new TextDecoder().decode(raw)); } catch { throw new Error('The manifest is not JSON.'); }
  let check;
  try { check = checkPackManifest(manifest); } catch (e) { throw new Error(`The manifest is refused: ${e.message}`); }
  if (first.name !== check.manifest) throw new Error(`The manifest is named ${first.name}, but its format is ${manifest.format}.`);
  const byName = new Map(zip.map((z) => [z.name, z])), entries = new Map(), files = [];
  for (const f of manifest.files) {
    const z = byName.get(f.name);
    if (!z) throw new Error(`${f.name} is listed in the manifest but not in the pack.`);
    if (z.size !== f.size) throw new Error(`${f.name} is ${z.size} bytes, the manifest says ${f.size}.`);
    const sum = await sha256(z.blob);
    if (sum !== null && sum !== f.sha256.toLowerCase()) throw new Error(`${f.name} fails its SHA-256 check.`);
    entries.set(f.name, z.blob);
    files.push({ name: f.name, role: f.role, size: f.size, state: sum === null ? 'too large to hash' : 'checked', sha256: sum ?? f.sha256.toLowerCase() });
  }
  return { manifest, format: check.format, major: check.major, files, entries };
}

/** The video as a bean describes it: {sha256?, durationMs, fps: [n, d], frames?, size}. durationMs is the player's (the
 *  video element); fps and frames come from the file's MP4 index, else the pack manifest. Null parts are left out. A Stash
 *  scene's video carries its own facts (stash.js). */
export function videoFacts(video, durationMs) {
  if (video?.stash) return video.stash; // a Stash scene: the file as Stash describes it, not the stream the player got
  const p = video?.probe, m = video?.manifest;
  const fps = p?.fps ?? (m?.fps ? fpsRational(m.fps) : null);
  const out = { durationMs: durationMs ?? p?.durationMs ?? m?.durationMs ?? null, fps, size: video?.blob.size };
  if (p?.frames) out.frames = p.frames;
  if (video?.sha256) out.sha256 = video.sha256;
  return out;
}

const rate = (f) => (f[1] === 1 ? `${f[0]}` : `${+(f[0] / f[1]).toFixed(3)}`);
/** matchBean plus a plain sentence for the result: -> {match, confidence, text}. */
export function matchReport(bean, facts) {
  const fp = bean.fingerprint, r = matchBean(bean, facts);
  if (r.match === 'exact') return { ...r, text: 'The video is this bean\'s video: the SHA-256 is the same.' };
  if (r.match === 'coarse') {
    const sha = facts.stash ? 'Stash keeps no SHA-256 of a file.' : !fp.sha256 ? 'The bean has no SHA-256 to compare.'
      : !facts.sha256 ? 'The video\'s SHA-256 was not computed.' : 'The video\'s SHA-256 is not the bean\'s.';
    return { ...r, text: `The video matches by length and frame rate (confidence ${r.confidence}). ${sha}` };
  }
  if (r.match === 'perceptual') return { ...r, text: `The video matches by its shots (confidence ${r.confidence}): the motion plays ${mapText(r)}.` };
  let why;
  if (!facts?.durationMs) why = 'the video has no length yet';
  else if (!facts.fps) why = 'the frame rate of this video cannot be read (only MP4 and MOV carry it a page can read), so it cannot be compared';
  else if (fp.fps[0] * facts.fps[1] !== facts.fps[0] * fp.fps[1]) why = `the bean is ${rate(fp.fps)} fps and the video is ${rate(facts.fps)} fps`;
  else if (Math.abs(fp.durationMs - facts.durationMs) > MATCH.durationMs) why = `the bean is ${fp.durationMs} ms long and the video ${facts.durationMs} ms (${MATCH.durationMs} ms apart at most)`;
  else if (fp.frames && facts.frames) why = `the bean has ${fp.frames} frames and the video ${facts.frames} (${MATCH.frames} apart at most)`;
  else why = 'the fingerprint differs';
  return { ...r, text: `The video does not match this bean: ${why}. It still plays, but the motion may be for another video.` };
}

/** A mapping in words: "as it is", "3.2 s later", "1.00% slower and 3.2 s later". */
export function mapText({ offsetMs = 0, scale = 1 }) {
  const sp = scale === 1 ? '' : `${Math.abs((scale - 1) * 100).toFixed(2)}% ${scale > 1 ? 'slower' : 'faster'}`;
  const off = offsetMs ? `${(Math.abs(offsetMs) / 1000).toFixed(1)} s ${offsetMs > 0 ? 'later' : 'earlier'}` : '';
  return [sp, off].filter(Boolean).join(' and ') || 'as it is';
}

// ---- mapping times (spec/bean.md: video ms = bean ms x scale + offsetMs) ----

/** A match's mapping {offsetMs, scale} as a function of a bean time, rounded half to even. A number is an offset alone. */
export const mapper = (m) => (typeof m === 'function' ? m : typeof m === 'number' ? (t) => t + m : (t) => roundHalfEven(t * (m?.scale ?? 1) + (m?.offsetMs ?? 0)));

/** Points mapped by at(t) and kept inside 0..dur. Where the motion crosses an edge (0 or dur) between a dropped point and
 *  the next one, a point is added at the edge, its value interpolated, so the motion up to the edge is kept.
 *  get(p) -> {t, v} (v null for no value); make(p, t, v) -> a new point. -> [kept, dropped count] */
export function movePoints(P, at, dur, get, make) {
  const moved = P.map((p) => make(p, at(get(p).t), get(p).v));
  const kept = [];
  moved.forEach((p, i) => {
    const prev = moved[i - 1];
    for (const edge of [0, dur]) {
      if (!prev) continue;
      const a = get(prev), b = get(p);
      if (a.t < edge && b.t > edge && a.v != null && b.v != null) kept.push(make(p, edge, Math.round(a.v + ((b.v - a.v) * (edge - a.t)) / (b.t - a.t))));
    }
    if (get(p).t >= 0 && get(p).t <= dur) kept.push(p);
  });
  kept.sort((a, b) => get(a).t - get(b).t);
  return [kept, P.length - moved.filter((p) => get(p).t >= 0 && get(p).t <= dur).length];
}
const keyPoint = (k) => ({ t: k[0], v: typeof k[1] === 'number' ? k[1] : null });
const moveKeys = (K, at, dur) => movePoints(K, at, dur, keyPoint, (k, t, v) => [t, v, ...k.slice(2)]);

/** A paw document mapped onto a video dur ms long (map: {offsetMs, scale}, an offset, or a function of time): keys outside
 *  it are dropped and counted (channel keys are the points), spans clipped, sections outside it dropped. A shift's ms is
 *  a delay and is not mapped. -> {doc, dropped} */
export function moveDoc(doc, map, dur) {
  const at = mapper(map);
  let dropped = 0;
  const d = structuredClone(doc);
  for (const c of Object.keys(d.channels)) { const [k, n] = moveKeys(d.channels[c], at, dur); d.channels[c] = k; dropped += n; }
  if ('durationMs' in d) d.durationMs = dur;
  const clip = (o) => { o.t0 = Math.max(0, at(o.t0)); o.t1 = Math.min(dur, at(o.t1)); return o.t0 < o.t1; };
  if (d.sections) d.sections = d.sections.filter(clip);
  for (const L of d.layers ?? []) {
    if (Array.isArray(L.keys)) {
      let [k] = moveKeys(L.keys, at, dur);
      // a keyed layer keeps at least one key, and an offset layer's first and last are not null (paw-document)
      if (!k.length) k = [[Math.min(dur, Math.max(0, at(L.keys[0][0]))), ...L.keys[0].slice(1).map((v) => v ?? 0)]];
      if (k[0][1] === null) k[0] = [k[0][0], 0];
      if (k.at(-1)[1] === null) k[k.length - 1] = [k.at(-1)[0], 0];
      L.keys = k;
    }
    // ponytail: a shift or hold span that falls wholly outside the video is switched off at 0..1 ms, not removed, since a
    // control may bind it; drop it when paw-document says how a bind to a missing layer reads
    if ('t0' in L && !clip(L)) { L.t0 = 0; L.t1 = 1; L.enabled = false; }
  }
  validate(d);
  return { doc: d, dropped };
}

/** A source as the player plays it against a video dur ms long: a bean matched through a mapping other than scale 1 and
 *  offset 0 has every time in its documents mapped first (spec/bean.md). Anything else is returned as it is. */
export function mapSource(src, m, dur) {
  if (src?.kind !== 'bean' || !m?.match || !(dur > 0) || ((m.scale ?? 1) === 1 && !m.offsetMs)) return src;
  return { ...src, bean: { ...src.bean, documents: src.bean.documents.map((d) => ({ ...d, paw: moveDoc(d.paw, m, Math.round(dur)).doc })) } };
}

/** The session: what has been opened. {pack, video, beans, funscripts, notes}. Files add to it; a pack replaces it. */
export const emptySession = () => ({ pack: null, video: null, beans: [], funscripts: [], subs: [], notes: [] });

const flat = (list) => list.flatMap((x) => x.of ?? [x]);
const swap = (list, item) => [...list.filter((x) => x.name !== item.name), item];
const fail = (e) => (e instanceof PawError || e instanceof Error ? e.message : String(e));
// The axis names a multi-axis funscript pack uses in "scene.axis.funscript" (the Paw spec's: stroke, surge, sway, twist, roll,
// pitch, ...; the TCode ids L0..V1 map onto them). Any other suffix ("scene.final.funscript") is part of the title.
const AXES = new Map([...'stroke surge sway twist roll pitch vibrate pump'.split(' ').map((a) => [a, a]),
  ['vib', 'vibrate'], ['l0', 'stroke'], ['l1', 'surge'], ['l2', 'sway'], ['r0', 'twist'], ['r1', 'roll'], ['r2', 'pitch'], ['v0', 'vibrate'], ['v1', 'pump']]);
export const channelOf = (name) => { const m = /\.([a-z][a-z0-9_]{0,31})\.funscript$/i.exec(name); return (m && AXES.get(m[1].toLowerCase())) || 'stroke'; };

async function addVideo(s, name, blob, manifest) {
  const probe = await probeMp4(blob).catch(() => null);
  const typed = blob.type || !videoType(name) ? blob : blob.slice(0, blob.size, videoType(name));
  // ponytail: hashed up to 256 MiB; a bigger video matches by length and frame rate
  return { ...s, video: { name, blob: typed, probe, manifest: manifest ?? null, sha256: manifest?.sha256 ?? (await sha256(blob)) } };
}

/** Add files [{name, blob}] to a session. -> a new session; what went wrong is in notes, one plain line per file. */
export async function addFiles(session, files) {
  let s = { ...session, notes: [] }, subs = [];
  for (const f of files) {
    try {
      const kind = await classify(f);
      if (kind === 'pack') {
        const { entries, ...pack } = await readPack(f.blob);
        s = { ...emptySession(), pack: { name: f.name, ...pack }, notes: s.notes };
        for (const e of pack.files) {
          const blob = entries.get(e.name);
          if (e.role === 'video') s = await addVideo(s, e.name, blob, { ...pack.manifest.video, sha256: e.sha256 });
          else if (e.role === 'bean') s.beans = swap(s.beans, loadBean(e.name, await blob.text()));
          else if (e.role === 'script') s.funscripts = swap(flat(s.funscripts), loadFunscript(e.name, await blob.text()));
        }
        // a pack plays its first bean; the funscripts are there for players that know nothing newer
      } else if (kind === 'bean') s = { ...s, beans: swap(s.beans, loadBean(f.name, await f.blob.text())) };
      else if (kind === 'funscript') s = { ...s, funscripts: swap(flat(s.funscripts), loadFunscript(f.name, await f.blob.text())) };
      else if (kind === 'video') s = await addVideo(s, f.name, f.blob);
      else if (kind === 'subs') subs = swap(subs, { name: f.name, text: subsText(await f.blob.arrayBuffer()) });
      else s.notes.push(`${f.name}: not a .paw, .bean, .funscript, video, .srt or .vtt file.`);
    } catch (e) { s.notes.push(`${f.name}: ${fail(e)}`); }
  }
  for (const x of [...s.beans, ...s.funscripts]) if (x.error) s.notes.push(`${x.name}: ${x.error}`);
  if (s.funscripts !== session.funscripts) s.funscripts = joinAxes(flat(s.funscripts), session.funscripts);
  s.notes = [...new Set(s.notes)];
  s.subs = s.video === session.video ? subs.reduce(swap, session.subs ?? []) : subs; // they belong to the video
  return s;
}

function loadBean(name, text) {
  try { return { kind: 'bean', name, bean: parseBean(text) }; } catch (e) { return { kind: 'bean', name, error: fail(e) }; }
}
export function loadFunscript(name, text) {
  try {
    const doc = fromFunscript(text, { channel: channelOf(name) }), f = JSON.parse(text);
    // one file with every axis: "axes": [{id: "R0", actions}] (version 1.1) or "channels": {twist: {actions}} (2.0)
    const more = [...(Array.isArray(f.axes) ? f.axes.map((a) => [a?.id, a]) : []), ...Object.entries(f.channels ?? {})];
    for (const [id, a] of more) {
      const channel = AXES.get(String(id).toLowerCase());
      if (channel && !doc.channels[channel] && Array.isArray(a?.actions)) Object.assign(doc.channels, fromFunscript({ inverted: f.inverted, ...a }, { channel }).channels);
    }
    return { kind: 'funscript', name, doc };
  } catch (e) { return { kind: 'funscript', name, error: fail(e) }; }
}
/** scene.funscript with scene.roll.funscript and the rest beside it is one script with their channels. A file with no such
 *  scene.funscript stays a script of its own. of: the files a joined one was made from. before: the
 *  scripts as they were, so one made of the same files stays the same source. */
export function joinAxes(all, before = []) {
  const base = (n) => n.toLowerCase().replace(/(\.[a-z][a-z0-9_]{0,31})?\.funscript$/, (_, a) => (a && AXES.has(a.slice(1)) ? '' : a ?? ''));
  const main = (x) => !x.error && !!x.doc.channels.stroke, side = (x) => !x.error && channelOf(x.name) !== 'stroke';
  return all.flatMap((x) => {
    if (side(x) && all.some((m) => main(m) && base(m.name) === base(x.name))) return [];
    const own = main(x) ? all.filter((s) => side(s) && base(s.name) === base(x.name)) : [];
    if (!own.length) return [x];
    const of = [x, ...own], was = before.find((l) => l.of?.length === of.length && l.of.every((o, i) => o === of[i]));
    return [was ?? { ...x, of, doc: { ...x.doc, channels: Object.assign({ stroke: null }, ...own.map((s) => s.doc.channels), x.doc.channels) } }];
  });
}

/** The sources a player can pick from, valid ones only: beans first, then funscripts. */
export const sourcesOf = (s) => [...s.beans, ...s.funscripts].filter((x) => !x.error);

/** The paw documents of a source: a bean's, or the one a funscript became. */
export const docsOf = (src) => (src.kind === 'bean' ? src.bean.documents.map((d) => d.paw) : [src.doc]);

/** A source evaluated. opts[i] is {preset, controls} for document i. -> {channels, skipped, dropped}. Throws on a refused option. */
export function evaluateSource(src, opts = []) {
  if (src.kind === 'bean') return evaluateBean(src.bean, { options: opts });
  const r = evaluate(src.doc, opts[0] || {});
  return { ...r, skipped: r.skipped.map((x) => ({ document: 0, ...x })), dropped: [] };
}

/** The script list: per source {name, label, author, axes, match}. label is the bean's, else the file name; axes are the
 *  channel names of its documents; match is 'exact', 'coarse' or null (no match) for a bean against `facts`, and
 *  undefined for a funscript or with no video. */
export const scriptRows = (sources, facts) => sources.map((s) => ({
  name: s.name,
  label: s.bean?.label ?? s.name,
  author: s.bean?.author ?? null,
  axes: [...new Set(docsOf(s).flatMap((d) => Object.keys(d.channels)))],
  match: s.kind === 'bean' && facts ? matchBean(s.bean, facts).match : undefined,
}));

/** What an item's pick and position are remembered under: the Stash scene, the pack, the video by name and size, or for
 *  scripts with no video the first script's name (the library's scan makes the same keys, src-tauri/src/library.rs).
 *  Null with nothing open. */
export function itemKey(s) {
  if (s.preview) return null; // a script being made: nothing about it is kept
  if (s.stash) return `stash:${s.stash.base}/${s.stash.id}`;
  if (s.pack) return `paw:${s.pack.name}:${s.pack.manifest.created ?? ''}`;
  if (s.video) return `video:${s.video.name}:${s.video.blob?.size ?? ''}`;
  const names = [...s.beans, ...flat(s.funscripts)].map((x) => x.name).sort();
  return names.length ? `script:${names[0]}` : null;
}

/** Which source to play after files were added: the last dropped file that became a new source, "" (the first) for a pack or
 *  when nothing new arrived, else `prev`. before/after are sessions, files are the dropped {name}s in order. */
export function pickAfter(before, after, files, prev) {
  if (after.pack && after.pack !== before.pack) return '';
  const old = new Set(sourcesOf(before)), fresh = new Set(sourcesOf(after).filter((x) => !old.has(x)).map((x) => x.name));
  return [...files].reverse().find((f) => fresh.has(f.name))?.name ?? prev;
}
