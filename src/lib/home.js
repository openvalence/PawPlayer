// home.js -- how a person arranged the library, kept between launches and with no DOM: what is shown (search, filters, sort,
// wall or shelves, card size), the views saved of it, and the rows above the grid, for the wall and the shelves each.
import { KINDS, ROW, SORTS, WATCHED, continuing, recent, sift } from './library.js';

/** size: the narrowest a card gets, css px; the columns fill the width. */
export const SIZE = { min: 180, max: 560 };
/** What narrows the grid, at rest. */
export const NONE = { q: '', kind: '', axis: '', fav: false, watched: '', stars: 0, list: '', tags: [], artist: '', character: '' };
const LAYOUT = { view: 'wall', size: 300, sort: 'added', rev: false, seed: 1 };

const names = (l) => (Array.isArray(l) ? l.filter((x) => typeof x === 'string' && x) : []);
/** What is shown, {...NONE, ...LAYOUT} with the default for anything unusable, always in the same order of keys. */
export function cleanShown(v) {
  const text = (k) => (typeof v?.[k] === 'string' ? v[k] : ''), key = (k, of, other = '') => (Object.hasOwn(of, text(k)) ? v[k] : other);
  return {
    q: text('q').trim(), kind: key('kind', KINDS), axis: text('axis'), fav: v?.fav === true, watched: key('watched', WATCHED),
    stars: [1, 2, 3, 4, 5].includes(v?.stars) ? v.stars : 0, list: text('list'), tags: names(v?.tags), artist: text('artist'), character: text('character'),
    view: v?.view === 'shelves' ? 'shelves' : 'wall', size: v?.size >= SIZE.min && v.size <= SIZE.max ? v.size : LAYOUT.size,
    sort: key('sort', SORTS, LAYOUT.sort), rev: v?.rev === true, seed: Number.isInteger(v?.seed) ? v.seed : LAYOUT.seed,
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
/** The home of the wall and of the shelves before anyone arranges them. hero: the big picture at the top. */
export const HOME = { wall: { hero: false, rows: ['continue'] }, shelves: { hero: true, rows: ['continue', 'new'] } };
export const rowName = (id) => (Object.hasOwn(ROWS, id) ? ROWS[id][0] : id.slice(5));
const saved = (id, views) => views.find((v) => `view:${v.name}` === id);
/** A row's items, ROW at most, each once and never `but`. ctx: {items, state, deck, views, seed}, seed for the random pick. */
export function rowItems(id, { items, state, deck, views, seed }, but = null) {
  const hits = id === 'continue' ? continuing(items, state, ROW + 1) : id === 'lately' ? recent(items, state)
    : sift(deck, saved(id, views) ?? (id.startsWith('list:') ? { sort: 'added', list: id.slice(5) } : { sort: 'added', seed, ...ROWS[id]?.[1] })).map((r) => r.item);
  const out = [], seen = new Set([but?.key]);
  for (const i of hits) if (!seen.has(i.key) && seen.add(i.key) && out.push(i) === ROW) break;
  return out;
}
/** The filters that show all of a row, or null when a row is only an order. */
export const rowFilter = (id) => (id.startsWith('list:') ? { list: id.slice(5) } : id === 'continue' ? { watched: 'going' } : id === 'fav' ? { fav: true } : id === 'top' ? { stars: 1 } : id === 'new' || id === 'unplayed' ? { watched: 'new' } : null);

const cleanViews = (l) => {
  const seen = new Set();
  return (Array.isArray(l) ? l : []).filter((v) => typeof v?.name === 'string' && v.name.trim() && !seen.has(v.name) && seen.add(v.name)).map((v) => ({ name: v.name, ...cleanShown(v) }));
};
const cleanHome = (h, views) => Object.fromEntries(Object.entries(HOME).map(([k, was]) => [k, {
  hero: typeof h?.[k]?.hero === 'boolean' ? h[k].hero : was.hero,
  rows: Array.isArray(h?.[k]?.rows) ? [...new Set(names(h[k].rows))].filter((id) => Object.hasOwn(ROWS, id) || saved(id, views) || /^list:./.test(id)) : [...was.rows],
}]));

const KEY = 'pawplayer.view';
/** As kept: the layout, {views: [{name, ...what is shown}], home}. Anything unusable is the default. */
export function loadView(store = globalThis.localStorage) {
  let v = null;
  try { v = JSON.parse(store.getItem(KEY)); } catch { /* none kept */ }
  const views = cleanViews(v?.views);
  return { ...layoutOf(cleanShown(v)), views, home: cleanHome(v?.home, views) };
}
export function saveView(v, store = globalThis.localStorage) {
  try { store.setItem(KEY, JSON.stringify(v)); } catch { /* nowhere to keep it */ }
}
