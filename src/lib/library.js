// library.js -- the library's data, no DOM: an item as a card, search, sort and filter, the recent row, and the store for
// the page's own part of the index (per item: the script picked last, the position, when and how often it was played, its
// rating and lists, whether it is a favourite). Items come from the desktop app's folder scan (src-tauri/src/library.rs)
// and from Stash (stash.js libraryScenes).
import { matchBean, fpsRational } from '../vendor/paw.js';
import { desktop, android } from './desktop.js';
import { heatBuckets } from './play.js';
import { channelOf } from './load.js';

/** How many items a row above the grid holds. */
export const ROW = 12;
/** The folder scan is the desktop app's; Android and a browser have Stash and the files opened. */
export const scans = desktop && !android;
const invoke = (...a) => import('@tauri-apps/api/core').then((m) => m.invoke(...a));

const AXIS_ORDER = ['stroke', 'surge', 'sway', 'twist', 'roll', 'pitch', 'vibrate', 'vib', 'pump'];
const byAxis = (a, b) => ((AXIS_ORDER.indexOf(a) + 1 || 99) - (AXIS_ORDER.indexOf(b) + 1 || 99)) || a.localeCompare(b);
const usable = (item) => (item.scripts ?? []).filter((s) => !s.error);

/** The script a card shows: the one picked last, else the first bean, else the first script. */
export function pickedScript(item, st) {
  const ok = usable(item);
  return ok.find((s) => s.name === st?.pick) ?? ok.find((s) => s.kind === 'bean') ?? ok[0] ?? null;
}

/** The scripts as the player lists them: beans first, then funscripts, where scene.roll.funscript is an axis of
 *  scene.funscript (load.js joinAxes). Each has `peak`, its fastest bucket, and `match` as a card has it. */
export function scriptsOf(item) {
  const all = usable(item), facts = factsOf(item.video), stem = (s) => s.name.toLowerCase().replace(/(\.(stroke|l0))?\.funscript$/, '');
  const side = (s) => s.kind === 'funscript' && channelOf(s.name) !== 'stroke', of = (s) => s.name.toLowerCase().replace(/\.[^.]+\.funscript$/, '');
  const main = all.filter((s) => s.kind === 'funscript' && !side(s)).map(stem);
  return all.filter((s) => !side(s) || !main.includes(of(s))).sort((a, b) => (a.kind === 'bean' ? 0 : 1) - (b.kind === 'bean' ? 0 : 1)).map((s) => ({
    ...s,
    axes: [...new Set([...(s.axes ?? []), ...(s.kind === 'funscript' && !side(s) ? all.filter((x) => side(x) && of(x) === stem(s)).flatMap((x) => x.axes ?? []) : [])])].sort(byAxis),
    peak: s.strip ? Math.max(...s.strip) : null,
    match: s.kind === 'bean' && facts?.durationMs ? matchBean(s.fingerprint, facts).match : undefined,
  }));
}
/** What a card's match is called. */
export const MATCH = { exact: 'exact match', coarse: 'coarse match', null: 'no match' };

/** An item's video as matchBean reads it; a pack's manifest gives fps as a number. */
const factsOf = (v) => v && { durationMs: v.durationMs ?? null, fps: Array.isArray(v.fps) ? v.fps : v.fps ? fpsRational(v.fps) : null, frames: v.frames, size: v.size, sha256: v.sha256 };

/** What a card shows for an item, given its state {pick, pos, played}: {title, length (ms or null), beans, funscripts
 *  (null when not known), axes, match ('exact', 'coarse', null for no match, undefined when it cannot be told), progress
 *  (0..1 or null), strip ({buckets, width} in % of the card, or null), speed, error, artist, tags}. */
export function cardOf(item, st) {
  const scripts = usable(item), pick = pickedScript(item, st);
  const bean = pick?.kind === 'bean' ? pick : scripts.find((s) => s.kind === 'bean');
  const length = item.video?.durationMs || bean?.fingerprint?.durationMs || Math.max(0, ...scripts.map((s) => s.dur || 0)) || null;
  const facts = factsOf(item.video), seen = isSeen(st, length);
  return {
    title: item.title,
    length,
    beans: 'beans' in item ? item.beans : scripts.filter((s) => s.kind === 'bean').length,
    funscripts: 'funscripts' in item ? item.funscripts : scripts.filter((s) => s.kind === 'funscript').length,
    axes: [...new Set(scripts.flatMap((s) => s.axes ?? []))].sort(byAxis),
    match: bean && facts?.durationMs ? matchBean(bean.fingerprint, facts).match : undefined,
    // part way: how far; watched: all of it
    progress: seen && !resumeAt(st, length) ? 1 : st?.pos && length ? Math.min(1, st.pos / length) : null,
    seen,
    strip: pick?.strip ? { buckets: pick.strip, width: length && pick.dur ? Math.min(100, (pick.dur / length) * 100) : 100 } : null,
    speed: pick?.speed ?? null,
    error: item.error ?? (scripts.length || item.kind === 'stash' ? null : 'No script in it can be read.'),
    offline: !!item.offline,
    fav: !!st?.fav,
    stars: st?.stars ?? 0,
    artist: item.artist ?? null,
    // every Stash scene here is tagged Paw, so that tag says nothing on its card
    tags: (item.tags ?? []).filter((t) => item.kind !== 'stash' || t !== 'Paw'),
  };
}

export const KINDS = { pack: 'Packs', video: 'Videos with scripts', script: 'Scripts with no video', stash: 'Stash scenes' };
export const hasVideo = (item) => !!item.video;
const source = (item) => (item.kind === 'stash' ? 'stash' : 'folder');
const hay = new WeakMap();
/** Everything search looks in: the title, the file names, bean labels and authors, the tags, artist and characters (a
 *  pack's own, or a Stash scene's tags, studio and performers), the folder. */
export function haystack(item) {
  if (!hay.has(item)) {
    hay.set(item, [item.title, ...(item.names ?? []), ...(item.scripts ?? []).flatMap((s) => [s.label, s.author]), ...(item.tags ?? []), item.artist, ...(item.characters ?? []), item.folder ?? source(item)]
      .filter((x) => typeof x === 'string').join('\n').toLowerCase());
  }
  return hay.get(item);
}

const abc = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a, b) => abc.compare(a.card.title, b.card.title);
/** An order for `seed`, the same until the seed changes: 0..1 for a key. */
function draw(key, seed) {
  let h = seed | 0;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
/** The sorts as the page lists them. Names go A to Z; the rest newest, longest, best or fastest first. hand is a list's own order. */
export const SORTS = { hand: 'List order', added: 'Date added', name: 'Name', artist: 'Artist', length: 'Length', played: 'Last played', plays: 'Times played', stars: 'Rating', speed: 'Average speed', random: 'Random' };
const BY = {
  added: (r) => r.item.added, length: (r) => r.card.length, played: (r) => r.st?.played, plays: (r) => r.st?.plays,
  stars: (r) => r.st?.stars, speed: (r) => r.card.speed, random: (r, seed) => draw(r.item.key, seed),
};

/** Sorted from A or from the first on, so its arrow points up at rest. */
export const upward = (sort) => sort === 'name' || sort === 'artist' || sort === 'hand';

// ---- groups: what the grid can be parted by ----
export const GROUPS = { '': 'No groups', artist: 'By artist', tag: 'By tag', folder: 'By folder', stars: 'By rating', length: 'By length', month: 'By month added' };
const LENGTHS = [[5, 'Under 5 minutes'], [15, '5 to 15 minutes'], [30, '15 to 30 minutes'], [60, '30 to 60 minutes'], [Infinity, 'An hour or longer']];
/** The folder an item is in, from the library's folder on: "Library/Loops" for C:/Library/Loops/a.paw. */
export function folderOf(item) {
  if (item.kind === 'stash') return 'Stash';
  if (!item.path || !item.folder) return '';
  const sep = item.path.includes('\\') ? '\\' : '/', root = item.folder.replace(/[\\/]+$/, ''), up = root.lastIndexOf(sep);
  return item.path.slice(up + 1, Math.max(item.path.lastIndexOf(sep), root.length)) || root;
}
const month = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
// for each: the groups a row is in, [[order, name]]; order null is the group of those with none, last
const IN = {
  artist: ({ card }) => [card.artist ? [card.artist.toLowerCase(), card.artist] : [null, 'No artist']],
  tag: ({ card }) => (card.tags.length ? card.tags.map((t) => [t.toLowerCase(), t]) : [[null, 'No tag']]),
  folder: ({ item }) => { const f = folderOf(item); return [f ? [f.toLowerCase(), f] : [null, 'No folder']]; },
  stars: ({ card }) => [card.stars ? [-card.stars, `Rated ${card.stars}`] : [null, 'Not rated']],
  length: ({ card }) => { const i = LENGTHS.findIndex(([m]) => card.length < m * 60000); return [card.length ? [i, LENGTHS[i][1]] : [null, 'Length not known']]; },
  month: ({ item }) => { if (!item.added) return [[null, 'Date not known']]; const d = new Date(item.added); return [[-(d.getFullYear() * 12 + d.getMonth()), month.format(d)]]; },
};
/** Sorted rows parted by a key of GROUPS, each group in their order: [{name, rows}]. A row with several tags is in each one's
 *  group. '' is one group with no name. */
export function groupsOf(rows, by) {
  if (!IN[by]) return [{ name: '', rows }];
  const all = new Map();
  for (const r of rows) for (const [at, name] of IN[by](r)) { let g = all.get(at); if (!g) all.set(at, g = { at, name, rows: [] }); g.rows.push(r); }
  return [...all.values()].sort((a, b) => (a.at === b.at ? 0 : a.at === null ? 1 : b.at === null ? -1 : typeof a.at === 'number' ? a.at - b.at : abc.compare(a.at, b.at)));
}

/** The items as {item, st, card}. A card is made again only when its item or what is kept of it is another object. */
const made = new WeakMap();
export const deckOf = (items, state) => items.map((item) => {
  const st = state[item.key];
  let r = made.get(item);
  if (!r || r.st !== st) made.set(item, r = { item, st, card: cardOf(item, st) });
  return r;
});

const has = (list, x) => (list ?? []).some((y) => y.toLowerCase() === x.toLowerCase());
/** What of a deck (deckOf) matches. q matches every word anywhere in haystack(item); source is 'folder' or 'stash', kind a
 *  key of KINDS, axis an axis name, video 'with' or 'without', tags a list the item has every one of, artist and character
 *  a name it has, all ignoring case; '' and [] are any. fav: only favourites; watched: a key of WATCHED; stars: rated that
 *  or more; list: in the list of that name. */
export function matching(deck, { q = '', source: src = '', kind = '', axis = '', video = '', tags = [], artist = '', character = '', fav = false, watched = '', stars = 0, list = '' } = {}) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return deck.filter(({ item, st, card }) => words.every((w) => haystack(item).includes(w))
    && (!src || source(item) === src) && (!kind || item.kind === kind) && (!axis || card.axes.includes(axis))
    && (!fav || st?.fav) && (!watched || watchedOf(st, card.length).includes(watched)) && card.stars >= stars && (!list || st?.lists?.includes(list))
    && (!video || (hasVideo(item) ? 'with' : 'without') === video)
    && tags.every((t) => has(item.tags, t)) && (!artist || has([item.artist ?? ''], artist)) && (!character || has(item.characters, character)));
}
/** What matches (above), sorted. sort: a key of SORTS, rev: the other way round, seed: which random order, order: a Map of key
 *  to place for sort 'hand'. What has no value to sort by is last either way. */
export function sift(deck, { sort = 'name', rev = false, seed = 1, order = null, ...o } = {}) {
  const hits = matching(deck, o), by = BY[sort], way = rev ? -1 : 1;
  if (sort === 'hand' && order) { const at = (r) => order.get(r.item.key) ?? Infinity; return hits.sort((a, b) => way * ((at(a) === at(b) ? 0 : at(a) - at(b)) || (b.item.added ?? 0) - (a.item.added ?? 0) || byName(a, b))); }
  if (sort === 'artist') return hits.sort((a, b) => (!a.card.artist || !b.card.artist ? !a.card.artist - !b.card.artist : way * abc.compare(a.card.artist, b.card.artist)) || byName(a, b));
  if (!by) return hits.sort((a, b) => way * byName(a, b));
  const v = new Map(hits.map((r) => [r, by(r, seed) || null]));
  return hits.sort((a, b) => { const x = v.get(a), y = v.get(b); return x === y ? byName(a, b) : x === null ? 1 : y === null ? -1 : way * (y - x); });
}
export const query = (items, state, o) => sift(deckOf(items, state), o);

/** The items played last, newest first. */
export const recent = (items, state, n = ROW) => {
  const seen = new Set(); // the same pack in two folders is one item played
  return items.filter((i) => state[i.key]?.played && !seen.has(i.key) && seen.add(i.key)).sort((a, b) => state[b.key].played - state[a.key].played).slice(0, n);
};
/** The Continue row: the items played last that were left part way. */
export const continuing = (items, state, n = ROW) => recent(items, state, Infinity).filter((i) => resumeAt(state[i.key], cardOf(i, state[i.key]).length)).slice(0, n);
/** What keys an item in a list: its path, else (Stash) its key. Two copies of one pack share a key, not a path. */
export const listKey = (item) => item.path ?? item.key;

/** The axes the items have, for the filter. */
export const axesOf = (items) => [...new Set(items.flatMap((i) => usable(i).flatMap((s) => s.axes ?? [])))].sort(byAxis);

/** The names a filter offers for key 'tags', 'artist' or 'characters': each once ignoring case (its first spelling), A to Z. */
export function namesOf(items, key) {
  const seen = new Map();
  for (const i of items) for (const n of [i[key] ?? []].flat()) if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** The lists the items are in, A to Z. */
export const listsIn = (state) => [...new Set(Object.values(state).flatMap((s) => s?.lists ?? []))].sort(abc.compare);

/** The Stash scene a pack is the same video as: the scene whose file is the size of the pack's video, byte for byte,
 *  and as long to within 1 s. null when none, or when more than one is. */
export function stashTwin(item, items) {
  const v = item.video;
  if (item.kind !== 'pack' || !v?.size) return null;
  const hits = items.filter((s) => s.kind === 'stash' && s.video?.size === v.size && (!v.durationMs || !s.video.durationMs || Math.abs(s.video.durationMs - v.durationMs) <= 1000));
  return hits.length === 1 ? hits[0] : null;
}

/** Where a resumed item starts: its position, unless that is in the last 5% of it (5 s at most), which starts over. */
export const resumeAt = (st, length) => (st?.pos > 0 && !atEnd(st.pos, length) ? st.pos : 0);
export const atEnd = (pos, length) => !!length && pos >= length - Math.min(5000, length / 20);
/** Watched: it was played to its end once, or marked so by hand (st.seen, which also takes it back). */
export const isSeen = (st, length) => st?.seen ?? atEnd(st?.pos ?? 0, length);
/** What the filter offers. An item watched once and now part way again is both. */
export const WATCHED = { new: 'Not played yet', going: 'Part way', seen: 'Watched' };
export const watchedOf = (st, length) => {
  const is = [isSeen(st, length) && 'seen', resumeAt(st, length) && 'going'].filter(Boolean);
  return is.length || st?.played ? is : ['new'];
};
/** What each choice in a card's menu changes. Favourite, rating, lists, moments, picture and script stay. */
export const MARK = { seen: { seen: true, pos: 0 }, unseen: { seen: false, pos: 0, played: 0, plays: 0 }, stop: { pos: 0, played: 0 } };

// ---- the store ----

const LOCAL = 'pawplayer.library', OLD_PICKS = 'pawplayer.picks';
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };

/** The folders and items as they are now: {folders, offline, items, bare: the videos with no script}. On the desktop the scan
 *  runs (in Rust, off the UI thread). */
export const loadLibrary = async () => (scans ? invoke('library_scan') : { folders: [], items: [] });
/** How far the scan that runs is: {found, read, of}, files found, and packs and scripts read of those that have to be. */
export const scanProgress = async () => (scans ? (await invoke('library_index')).scan ?? null : null);

const same = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const k = Object.keys(a);
  return k.length === Object.keys(b).length && k.every((x) => same(a[x], b[x]));
};
/** The items of a new scan, each the old object when nothing about it changed, and the old array when nothing did: a rescan of
 *  an unchanged library then makes no card again. */
export function merged(old, next) {
  const by = new Map(old.map((i) => [listKey(i), i])), out = next.map((i) => { const o = by.get(listKey(i)); return o && same(o, i) ? o : i; });
  return out.length === old.length && out.every((x, i) => x === old[i]) ? old : out;
}

/** The kept state without what cannot be read: an entry is an object, its rating 1 to 5, its plays a count, its lists
 *  names and its moments numbers. */
export function cleanState(kept) {
  const out = {};
  for (const [key, v] of Object.entries(kept ?? {})) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const { stars, plays, lists, marks, ...st } = v, names = Array.isArray(lists) ? [...new Set(lists.filter((n) => typeof n === 'string' && n.trim()))] : [];
    if (Number.isInteger(stars) && stars > 0 && stars < 6) st.stars = stars;
    if (Number.isInteger(plays) && plays >= 0) st.plays = plays;
    if (names.length) st.lists = names;
    if (Array.isArray(marks)) st.marks = marks.filter(Number.isFinite);
    out[key] = st;
  }
  return out;
}

/** The state as it was kept, with no scan: the index on the desktop, localStorage elsewhere. The picks the player kept
 *  before the library (pawplayer.picks) are taken in. */
export async function loadState() {
  const kept = scans ? (await invoke('library_index')).state : read(LOCAL);
  const old = Object.fromEntries(Object.entries(read(OLD_PICKS)).map(([k, pick]) => [k, { pick }]));
  return cleanState({ ...old, ...kept });
}

let saving = Promise.resolve();
/** Keeps the state at once: the index on the desktop, one write after the other so the last one wins; localStorage
 *  elsewhere. The player calls it on a pick, an open, a pause and every 10 s of playing. */
export function saveState(state) {
  // the old picks go once the state that took them in is kept
  if (scans) saving = saving.then(() => invoke('library_state', { state })).then(() => localStorage.removeItem(OLD_PICKS), () => {});
  else { localStorage.setItem(LOCAL, JSON.stringify(state)); localStorage.removeItem(OLD_PICKS); }
}

/** What a script says about itself, as the Rust scan says it (library.rs script_info): {kind, name, label, author,
 *  fingerprint, axes, dur, strip (64 speed buckets), speed} or {kind, name, error}. doc: the file's text or its JSON. */
export function scriptInfo(name, doc) {
  const kind = /\.bean$/i.test(name) ? 'bean' : 'funscript';
  let j;
  try { j = typeof doc === 'string' ? JSON.parse(doc) : doc; } catch { return { kind, name, error: 'not JSON' }; }
  const motion = (K, dur) => {
    let dist = 0;
    for (let i = 1; i < K.length; i++) dist += Math.abs(K[i][1] - K[i - 1][1]);
    return { dur, strip: heatBuckets(K, dur, 64).map(Math.round), speed: dur > 0 ? Math.round((dist * 100) / dur) : 0 };
  };
  if (kind === 'bean') {
    const docs = j?.documents ?? [], fp = j?.fingerprint;
    if (j?.format !== 'bean' || !fp || !docs.length) return { kind, name, error: 'not a bean' };
    const ch = docs[0].paw?.channels ?? {}, K = ch.stroke ?? Object.values(ch)[0] ?? [];
    const axes = [...new Set(docs.flatMap((d) => Object.keys(d.paw?.channels ?? {})))];
    return { kind, name, label: j.label ?? null, author: j.author ?? null, fingerprint: fp, axes, ...motion(K, fp.durationMs ?? K.at(-1)?.[0] ?? 0) };
  }
  if (!Array.isArray(j?.actions)) return { kind, name, error: 'no actions' };
  const K = j.actions.map((a) => [a.at, a.pos * 10]);
  return { kind, name, label: j.metadata?.title || null, axes: ['stroke'], ...motion(K, K.at(-1)?.[0] ?? 0) };
}

// A Stash scene's scripts, read once for its card's strip, axes and match: the plugin's beans, else Stash's funscript. One
// scene at a time, the newest request first (the cards on screen), kept in localStorage by scene and bean count.
// ponytail: a bean changed in place with the same count keeps its old strip until the cache is cleared
const STASH_INFO = 'pawplayer.stashinfo';
const infoKey = (item) => `${item.key}|${item.beans}|${item.funscripts}`;
let infoCache = null;
const infoQueue = [], infoAsked = new Set();
let infoRunning = false;
/** The scripts kept for a Stash item, or undefined when they are not read yet. */
export const stashScripts = (item) => (infoCache ??= read(STASH_INFO))[infoKey(item)];
/** Reads a Stash item's scripts unless they are kept or asked for; done(item) is called once they are kept. */
export function askStashScripts(item, done) {
  const k = infoKey(item);
  if (item.kind !== 'stash' || item.beans === null || !(item.beans || item.funscripts) || stashScripts(item) || infoAsked.has(k)) return;
  infoAsked.add(k);
  infoQueue.push({ item, done });
  if (!infoRunning) pumpInfo();
}
async function pumpInfo() {
  infoRunning = true;
  while (infoQueue.length) {
    const { item, done } = infoQueue.pop();
    let scripts = [];
    try {
      if (item.beans) scripts = ((await item.client.beans(item.scene.id)).files ?? []).filter((f) => f.doc != null).map((f) => scriptInfo(f.name ?? '', f.doc));
      if (!scripts.some((s) => !s.error) && item.funscripts) {
        const text = await item.client.funscript(item.scene.id);
        if (text) scripts = [scriptInfo(`${item.title}.funscript`, text)];
      }
    } catch { continue; } // Stash or the plugin did not answer: asked again next session
    infoCache[infoKey(item)] = scripts;
    try { localStorage.setItem(STASH_INFO, JSON.stringify(infoCache)); } catch { /* full: kept for this session */ }
    done(item);
  }
  infoRunning = false;
}

/** A Stash scene (stash.js libraryScenes) as a library item. counts: scene id -> number of beans, when the plugin said. */
export const stashItem = (client, scene, counts = {}) => withKnownScripts({
  key: `stash:${client.base}/${scene.id}`,
  kind: 'stash',
  title: scene.title,
  names: scene.file ? [scene.file.basename] : [],
  // Stash's fields as a pack's 2.1 details: its studio is the artist, its performers the characters
  tags: scene.tags ?? [],
  artist: scene.studio ?? null,
  characters: scene.performers ?? [],
  added: Date.parse(scene.created) || 0,
  video: scene.file ? { durationMs: scene.file.durationMs, fps: scene.file.fps, size: scene.file.size, ...(scene.file.width && { width: scene.file.width, height: scene.file.height }) } : null,
  beans: Number.isInteger(counts[scene.id]) ? counts[scene.id] : null,
  funscripts: scene.interactive ? 1 : 0,
  scripts: [],
  image: client.media(`/scene/${scene.id}/screenshot`),
  preview: client.media(`/scene/${scene.id}/preview`),
  scene,
  client,
});
/** The item with the scripts kept for it, once they are read. */
export const withKnownScripts = (item) => ({ ...item, scripts: stashScripts(item) ?? [] });
