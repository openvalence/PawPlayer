// look.js -- how the app looks: a theme's three colors, the ground they lie on, the colors a speed is drawn in, the size of
// the cells and of the interface. applyLook() puts it on the page as custom properties; what draws on a canvas asks heat(),
// cell() and dithered(), and a derived or an effect that did runs again when the look changes. No DOM until applyLook().
import { createSubscriber } from 'svelte/reactivity';

/** name, then the colors: slow and calm, in between, fast and on. */
export const THEMES = {
  phosphor: ['Phosphor', '#4DA6FF', '#A78BFA', '#FF5CB3'],
  orchid: ['Orchid', '#818CF8', '#C084FC', '#F472D0'],
  ember: ['Ember', '#FFC65C', '#FF9A4A', '#FF6B3D'],
  reef: ['Reef', '#38BDF8', '#2DD4BF', '#A3E635'],
  terminal: ['Terminal', '#2F9E5B', '#4ADE80', '#B6FF8A'],
  amber: ['Amber', '#B8862F', '#E0A63A', '#FFCF5C'],
  mono: ['Mono', '#7C8594', '#B4BBC8', '#ECEFF4'],
  custom: ['Custom'],
};
const NAMES = ['--bg', '--bg-raised', '--bg-card', '--bg-sunken', '--line-1', '--line-2', '--line-3', '--line-4', '--tx-mut', '--tx-ghost'];
const INK = ['#08090B', '#0D0F13', '#111318', '#040507', '#1D2026', '#272B31', '#33373E', '#5C626C', '#8A909C', '#5C626C'];
/** name, then the values of NAMES. Tinted is Ink with some of the theme in it. */
export const GROUNDS = {
  ink: ['Ink', INK],
  black: ['Black', ['#000000', '#08090B', '#0C0E11', '#000000', '#17191E', '#212429', '#2E3238', '#575D67', '#868C98', '#575D67']],
  slate: ['Slate', ['#14171C', '#1A1E25', '#1F242C', '#0E1014', '#2A2F38', '#353B46', '#434A57', '#6C7482', '#9BA2AF', '#6C7482']],
  tinted: ['Tinted', null],
};
/** name, the colors of a speed from none up (null: the theme's), and the speed the last one is reached at, units a second.
 *  Classic is the scale the funscript tools share. */
export const HEATS = {
  theme: ['Theme', null, 400],
  classic: ['Classic', ['#1E90FF', '#228B22', '#FFD700', '#DC143C', '#9370DB'], 540],
  fire: ['Fire', ['#5B2A86', '#C2347A', '#FF7A3D', '#FFE08A'], 400],
  ice: ['Ice', ['#1F4E8C', '#3E9BD6', '#8FDCF0', '#F2FBFF'], 400],
};
export const CELLS = { 2: 'Fine', 3: 'Medium', 4: 'Coarse' };
export const SCALES = [90, 100, 110, 125];
export const LOOK = { theme: 'phosphor', low: '#4DA6FF', high: '#FF5CB3', ground: 'ink', heat: 'theme', cell: 3, scale: 100, motion: true, dither: true };

const HEX = /^#[0-9a-f]{6}$/i;
/** The look as kept, with the default for anything unusable. */
export function cleanLook(l = {}) {
  const one = (k, ok) => (ok(l?.[k]) ? l[k] : LOOK[k]), key = (of) => (v) => typeof v === 'string' && Object.hasOwn(of, v), yes = (v) => typeof v === 'boolean', hex = (v) => typeof v === 'string' && HEX.test(v);
  return { theme: one('theme', key(THEMES)), low: one('low', hex), high: one('high', hex), ground: one('ground', key(GROUNDS)), heat: one('heat', key(HEATS)),
    cell: one('cell', (v) => Number.isInteger(v) && !!CELLS[v]), scale: one('scale', (v) => SCALES.includes(v)), motion: one('motion', yes), dither: one('dither', yes) };
}

const mix = (a, b, u) => (u <= 0 ? a : u >= 1 ? b : `color-mix(in oklab, ${b} ${Math.round(u * 1000) / 10}%, ${a})`);
/** [slow, between, fast] of a look. */
export const colorsOf = (l) => (l.theme === 'custom' ? [l.low, mix(l.low, l.high, 0.5), l.high] : THEMES[l.theme].slice(1));
/** The stops a speed goes through in a look. */
export const stopsOf = (l) => { const [a, , c] = colorsOf(l); return HEATS[l.heat][1] ?? [a, c]; };

let look = LOOK, stops = stopsOf(LOOK), most = 400, changed = () => {};
const watch = createSubscriber((update) => { changed = update; return () => { changed = () => {}; }; });
/** Read in an effect that draws later than itself, so it runs again on a change. heat() is asked for every column of a drawing, so it does not
 *  watch by itself: what calls it reads this once. */
export const dithered = () => { watch(); return look.dither; };
/** The size of a cell, css px. */
export const cell = () => { watch(); return look.cell; };
/** The color of a speed, units a second: 16 steps, so equal neighbors draw as one. */
export function heat(ups) {
  const u = (Math.round(Math.min(1, Math.max(0, ups / most)) * 16) / 16) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(u));
  return mix(stops[i], stops[i + 1], u - i);
}

/** Puts a look on the page. vars(): the masks drawn in it (dither.js ditherVars), after the change. */
export function applyLook(l, vars, root = document.documentElement) {
  look = cleanLook(l);
  stops = stopsOf(look);
  most = HEATS[look.heat][2];
  const [a, b, c] = colorsOf(look), put = (k, v) => root.style.setProperty(k, v);
  put('--reality', a); put('--intent', b); put('--highlight', c);
  const ground = GROUNDS[look.ground][1];
  NAMES.forEach((n, i) => put(n, ground ? ground[i] : mix(INK[i], b, i < 4 ? 0.09 : 0.16)));
  root.style.fontSize = `${look.scale}%`;
  root.classList.toggle('still', !look.motion);
  for (const [k, v] of Object.entries(vars())) put(k, v);
  changed();
}
