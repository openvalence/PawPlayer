// home.js -- how a person arranged the library, kept between launches and with no DOM: what is shown (search, filters, sort,
// groups, wall, shelves or list, card size), the views saved of it, the rows above the grid, for each layout its own, and the
// lists: their names and the order of what is in them. What is in a list is said by the items (library.js, st.lists).
import { GROUPS, KINDS, ROW, SORTS, WATCHED, continuing, listsIn, recent, sift } from './library.js';

/** size: the narrowest a card gets, css px; the columns fill the width. */
export const SIZE = { min: 180, max: 560 };
/** What narrows the grid, at rest. */
export const NONE = { q: '', kind: '', axis: '', fav: false, watched: '', stars: 0, list: '', tags: [], artist: '', character: '' };
/** The layouts, by name. */
export const LAYOUTS = { wall: 'Wall', shelves: 'Shelves', list: 'List' };
const LAYOUT = { view: 'wall', size: 300, sort: 'added', rev: false, seed: 1, group: '' };

const names = (l) => (Array.isArray(l) ? l.filter((x) => typeof x === 'string' && x) : []);
/** What is shown, {...NONE, ...LAYOUT} with the default for anything unusable, always in the same order of keys. */
export function cleanShown(v) {
  const text = (k) => (typeof v?.[k] === 'string' ? v[k] : ''), key = (k, of, other = '') => (Object.hasOwn(of, text(k)) ? text(k) : other);
  return {
    q: text('q').trim(), kind: key('kind', KINDS), axis: text('axis'), fav: v?.fav === true, watched: key('watched', WATCHED),
    stars: [1, 2, 3, 4, 5].includes(v?.stars) ? v.stars : 0, list: text('list'), tags: names(v?.tags), artist: text('artist'), character: text('character'),
    view: key('view', LAYOUTS, LAYOUT.view), size: v?.size >= SIZE.min && v.size <= SIZE.max ? v.size : LAYOUT.size,
    sort: key('sort', SORTS, LAYOUT.sort), rev: v?.rev === true, seed: Number.isInteger(v?.seed) ? v.seed : LAYOUT.seed, group: key('group', GROUPS),
  };
}
export const sameShown = (a, b) => JSON.stringify(cleanShown(a)) === JSON.stringify(cleanShown(b));
export const layoutOf = (shown) => Object.fromEntries(Object.keys(LAYOUT).map((k) => [k, shown[k]]));

/** The rows a home can have: name, then what of the library is in it (library.js sift). Others are view:NAME and list:NAME. */
export const ROWS = {
  continue: ['Continue'],
  new: ['New', { watched: 'new' }],
  fav: ['Favourites', { fav: true }],
  lately: ['Watched lately'],
  unplayed: ['Not played', { watched: 'new', sort: 'random' }],
  fast: ['Fastest', { sort: 'speed' }],
  long: ['Longest', { sort: 'length' }],
  top: ['Top rated', { stars: 1, sort: 'stars' }],
};
/** The home of each layout before anyone arranges it. hero: the big picture at the top. */
export const HOME = { wall: { hero: true, rows: ['continue'] }, shelves: { hero: true, rows: ['continue', 'new'] }, list: { hero: false, rows: [] } };
export const rowName = (id) => (Object.hasOwn(ROWS, id) ? ROWS[id][0] : id.slice(5));
const saved = (id, views) => views.find((v) => `view:${v.name}` === id);
/** A row's items, ROW at most, each once and never `but`. ctx: {items, state, deck, views, seed, lists}, seed for the random pick. */
export function rowItems(id, { items, state, deck, views, seed, lists = [] }, but = null) {
  const hits = id === 'continue' ? continuing(items, state, ROW + 1) : id === 'lately' ? recent(items, state)
    : sift(deck, saved(id, views) ?? (id.startsWith('list:') ? { sort: 'hand', list: id.slice(5), order: orderOf(lists, id.slice(5)) } : { sort: 'added', seed, ...ROWS[id]?.[1] })).map((r) => r.item);
  const out = [], seen = new Set([but?.key]);
  for (const i of hits) if (!seen.has(i.key) && seen.add(i.key) && out.push(i) === ROW) break;
  return out;
}
/** The filters that show all of a row, or null when a row is only an order. */
export const rowFilter = (id) => (id.startsWith('list:') ? { list: id.slice(5) } : id === 'continue' ? { watched: 'going' } : id === 'fav' ? { fav: true } : id === 'top' ? { stars: 1 } : id === 'new' || id === 'unplayed' ? { watched: 'new' } : null);

// ---- the lists: [{name, keys}], keys in the order they play. An item that says it is in a list and has no place here is last ----
const alike = (a, b) => a.toLowerCase() === b.toLowerCase();
/** The names of all lists, with or without items in them, A to Z. */
export const listNames = (lists, state) => [...lists.map((l) => l.name), ...listsIn(state).filter((n) => !lists.some((l) => alike(l.name, n)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
/** A list's place for each key, for sift's order. */
export const orderOf = (lists, name) => new Map(lists.find((l) => alike(l.name, name))?.keys.map((k, i) => [k, i]));
/** The lists with `keys` as the order of one of them, which is made when there is none. */
export const setOrder = (lists, name, keys) => (lists.some((l) => alike(l.name, name)) ? lists.map((l) => (alike(l.name, name) ? { ...l, keys } : l)) : [...lists, { name, keys }]);
/** `keys` with those of `moved` taken out and put, in the order they had, where place `at` is now. */
export function moveKeys(keys, moved, at) {
  const go = new Set(moved), rest = keys.slice(0, at).filter((k) => !go.has(k));
  return [...rest, ...keys.filter((k) => go.has(k)), ...keys.slice(at).filter((k) => !go.has(k))];
}
function cleanLists(l) {
  const seen = new Set();
  return (Array.isArray(l) ? l : []).filter((x) => typeof x?.name === 'string' && x.name.trim() && !seen.has(x.name.toLowerCase()) && seen.add(x.name.toLowerCase())).map((x) => ({ name: x.name, keys: [...new Set(names(x.keys))] }));
}

const cleanViews = (l) => {
  const seen = new Set();
  return (Array.isArray(l) ? l : []).filter((v) => typeof v?.name === 'string' && v.name.trim() && !seen.has(v.name) && seen.add(v.name)).map((v) => ({ name: v.name, ...cleanShown(v) }));
};
const cleanHome = (h, views) => Object.fromEntries(Object.entries(HOME).map(([k, was]) => [k, {
  hero: typeof h?.[k]?.hero === 'boolean' ? h[k].hero : was.hero,
  rows: Array.isArray(h?.[k]?.rows) ? [...new Set(names(h[k].rows))].filter((id) => Object.hasOwn(ROWS, id) || saved(id, views) || /^list:./.test(id)) : [...was.rows],
}]));

const KEY = 'pawplayer.view';
/** As kept: the layout, {views: [{name, ...what is shown}], home, lists}. Anything unusable is the default. */
export function loadView(store = globalThis.localStorage) {
  let v = null;
  try { v = JSON.parse(store.getItem(KEY)); } catch { /* none kept */ }
  const views = cleanViews(v?.views);
  return { ...layoutOf(cleanShown(v)), views, home: cleanHome(v?.home, views), lists: cleanLists(v?.lists) };
}
export function saveView(v, store = globalThis.localStorage) {
  try { store.setItem(KEY, JSON.stringify(v)); } catch { /* nowhere to keep it */ }
}
