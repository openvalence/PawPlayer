// search.js -- what a person types into the library's search, no DOM. Plain words are looked for (library.js haystack).
// A word such as tag:loop is one of the filters: it is offered while it is typed, and becomes a chip once it is picked.
import { KINDS, WATCHED, axesOf, matching, namesOf } from './library.js';

const NUMBERS = [5, 4, 3, 2, 1];
/** What can be typed before a colon: the names it offers, [[name, the filter it sets]]. */
export const TOKENS = {
  tag: ({ items, f }) => namesOf(items, 'tags').filter((t) => !f.tags.includes(t)).map((t) => [t, { tags: [...f.tags, t] }]),
  artist: ({ items }) => namesOf(items, 'artist').map((n) => [n, { artist: n }]),
  character: ({ items }) => namesOf(items, 'characters').map((n) => [n, { character: n }]),
  axis: ({ items }) => axesOf(items).map((n) => [n, { axis: n }]),
  stars: () => NUMBERS.map((n) => [n === 5 ? '5' : `${n} or more`, { stars: n }]),
  list: ({ lists }) => lists.map((n) => [n, { list: n }]),
  is: () => [['Favourite', { fav: true }], ...Object.entries(WATCHED).map(([k, name]) => [name, { watched: k }])],
  kind: () => Object.entries(KINDS).map(([k, name]) => [name, { kind: k }]),
};

/** The token at the end of what is typed: {before, key, part}, or null. "loop tag:an" is {before: 'loop ', key: 'tag', part: 'an'}. */
export function tokenOf(q) {
  const m = /^(|.*\s)(\w+):([^:]*)$/s.exec(q);
  return m && Object.hasOwn(TOKENS, m[2].toLowerCase()) ? { before: m[1], key: m[2].toLowerCase(), part: m[3] } : null;
}
/** The words that are looked for: what is typed without the token being typed. */
export const wordsOf = (q) => (tokenOf(q)?.before ?? q).trim();

/** The names a token offers, those that start with what is typed first, each with how many items it would leave:
 *  [{name, set, n}]. ctx: {items, deck, lists, f (the filters now)}. Names that leave nothing are not offered. */
export function offers(token, ctx, most = 8) {
  const part = token.part.trim().toLowerCase(), at = (n) => { const i = n.toLowerCase().indexOf(part); return i === 0 ? 0 : i > 0 ? 1 : 2; };
  const names = TOKENS[token.key](ctx).map(([name, set]) => ({ name, set, at: at(name) })).filter((x) => x.at < 2).sort((a, b) => a.at - b.at);
  const deck = matching(ctx.deck, { ...ctx.f, q: wordsOf(token.before) }), out = [];
  for (const { name, set } of names) { const n = matching(deck, set).length; if (n && out.push({ name, set, n }) === most) break; }
  return out;
}
/** The tags, artists, characters and lists that have what is typed in their name: [{key, name, set, n}], for one press to
 *  narrow to. Nothing for fewer than 2 letters. */
export function named(q, ctx, most = 4) {
  const w = wordsOf(q).toLowerCase();
  if (w.length < 2) return [];
  return ['tag', 'artist', 'character', 'list'].flatMap((key) => TOKENS[key](ctx).filter(([name]) => name.toLowerCase().includes(w)).slice(0, most)
    .map(([name, set]) => ({ key, name, set, n: matching(ctx.deck, { ...ctx.f, ...set }).length }))).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, most);
}

/** text in parts, [[string, whether a word was found there]], to mark what matched. */
export function parts(text, q) {
  const words = q.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return words.length ? text.split(new RegExp(`(${words.join('|')})`, 'i')).map((s, i) => [s, i % 2 === 1]).filter(([s]) => s) : [[text, false]];
}
