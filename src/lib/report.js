// report.js -- what the library's Statistics and Problems pages say, no DOM. The time played is counted while a video runs
// (App.svelte) and kept by day and by item since the first time it was, so the page can say since when.
import { count } from './play.js';
import { scriptsOf } from './library.js';

const KEY = 'pawplayer.watched', WEEKS = 26;
const two = (n) => String(n).padStart(2, '0');
/** A day's name here: "2026-12-24", in the PC's time zone. */
export const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const good = (o, ok) => Object.fromEntries(Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).filter(([k, v]) => ok(k) && Number.isFinite(v) && v > 0));

/** The time played as it is kept: {since (ms, null before the first), days: {day: ms}, items: {key: ms}}. */
export function loadWatched(store = globalThis.localStorage) {
  let v = null;
  try { v = JSON.parse(store.getItem(KEY)); } catch { /* none kept */ }
  return { since: Number.isFinite(v?.since) ? v.since : null, days: good(v?.days, (k) => /^\d{4}-\d\d-\d\d$/.test(k)), items: good(v?.items, () => true) };
}
/** Counts `ms` played of an item, now. */
export function addWatched(key, ms, store = globalThis.localStorage, now = Date.now()) {
  if (!key || !(ms > 0)) return;
  const w = loadWatched(store), day = dayOf(now), put = (o, k) => ({ ...o, [k]: Math.round((o[k] ?? 0) + ms) });
  try { store.setItem(KEY, JSON.stringify({ since: w.since ?? now, days: put(w.days, day), items: put(w.items, key) })); } catch { /* nowhere to keep it */ }
}
export const clearWatched = (store = globalThis.localStorage) => { try { store.removeItem(KEY); } catch { /* none kept */ } };
/** The last WEEKS weeks, the current one last: [{from (ms, its Monday), ms, before: over before anything was counted}]. */
export function weeksOf(watched, now = Date.now(), n = WEEKS) {
  const d = new Date(now), monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return Array.from({ length: n }, (_, i) => {
    const at = (k) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (n - 1 - i) + k).getTime();
    let ms = 0;
    for (let k = 0; k < 7; k++) ms += watched.days[dayOf(at(k))] ?? 0;
    return { from: at(0), ms, before: watched.since === null || at(7) <= watched.since };
  });
}
/** A time as a person says it: "3 h 05 min", "12 min", "40 s". */
export function spell(ms) {
  if (ms < 59500) return `${Math.round(ms / 1000)} s`;
  const m = Math.round(ms / 60000), h = Math.floor(m / 60);
  return h ? `${h.toLocaleString()} h ${two(m % 60)} min` : `${m} min`;
}
/** The first `n` rows of a deck by a number, the most first, each item once and none without one: [{...row, v}]. */
export function topBy(deck, value, n = 5) {
  const seen = new Set();
  return deck.map((r) => ({ ...r, v: value(r) })).filter((r) => r.v > 0 && !seen.has(r.item.key) && seen.add(r.item.key)).sort((a, b) => b.v - a.v).slice(0, n);
}

/** What the Problems page lists, in the order of what is worst: [{id, name, what, rows: [{item?, name, note}]}], only those with
 *  rows. offline: folders; bare: paths of videos with no script. The same video in a pack or folder and in Stash is meant to be. */
export function problemsOf(deck, { offline = [], bare = [] } = {}) {
  const mine = deck.filter((r) => r.item.kind !== 'stash'), row = (note) => (r) => ({ item: r.item, strip: r.card.strip, name: r.card.title, note: note(r) });
  const twins = new Map();
  for (const r of mine) if (r.item.video?.size && !r.item.error) { const k = r.item.video.size; twins.set(k, [...(twins.get(k) ?? []), r]); }
  const twice = [...twins.values()].flatMap((all) => {
    const [a] = all, as = all.filter((r) => { const x = r.item.video, y = a.item.video; return (!x.sha256 || !y.sha256 || x.sha256 === y.sha256) && (!x.durationMs || !y.durationMs || Math.abs(x.durationMs - y.durationMs) <= 1000); });
    return as.length > 1 ? as.map((r) => row(() => r.item.path)(r)) : [];
  });
  const wrong = (r) => scriptsOf(r.item).filter((s) => s.match === null).map((s) => s.name);
  return [
    ['offline', 'Folders that cannot be read', 'The drive or the share is off. Their items are listed as last scanned and play again once it is back.', offline.map((f) => ({ name: f, note: count(mine.filter((r) => r.item.folder === f).length, 'item') }))],
    ['error', 'Files that cannot be read', 'The file is damaged or not what its name says. Copy or export it again.', mine.filter((r) => r.card.error).map(row((r) => [r.card.error, ...(r.item.scripts ?? []).filter((s) => s.error).map((s) => `${s.name}: ${s.error}`)].join(' ')))],
    ['match', 'Beans made for another video', 'The length or the frame rate differs, so the motion runs beside the picture. Open the video the bean was made for, or move the bean in the editor.', mine.filter((r) => wrong(r).length).map(row((r) => wrong(r).join(', ')))],
    ['alone', 'Scripts with no video', 'They play without a picture. Put the video beside them under the same name, or add its folder.', mine.filter((r) => r.item.kind === 'script' && !r.card.error).map(row((r) => r.item.path))],
    ['twice', 'The same video more than once', 'The files are the same size and length. Remove the ones that are not needed in Explorer.', twice],
    ['bare', 'Videos with no script', 'They are not in the library. Put a bean or funscript with the name of the video beside it.', bare.map((p) => ({ name: p.replace(/^.*[\\/]/, ''), note: p }))],
  ].filter(([, , , rows]) => rows.length).map(([id, name, what, rows]) => ({ id, name, what, rows }));
}
