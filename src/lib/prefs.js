// prefs.js -- Settings' choices, kept between launches (Settings.svelte). What the library's own page changes is in home.js.
import { COMMANDS } from './keys.js';
import { LOOK, cleanLook } from './look.js';
import { BUTTONS } from './pad.js';

export const ENDS = { stop: 'Stop', next: 'Next', repeat: 'Repeat' };
export const FITS = { contain: 'Fit', cover: 'Fill' };
export const STEPS = [2, 5, 10, 30];
/** s without a movement or a key until the player's controls hide; 0 is never. */
export const HIDES = [1, 2.5, 5, 10, 0];
/** The strokes ahead, over the timeline (Ahead.svelte): when they show, and how many seconds. */
export const AHEAD = { always: 'Always', controls: 'With the controls', off: 'Off' };
/** The lane's height, css px. */
export const TALL = { 60: 'Low', 88: 'Medium', 132: 'High' };
/** What the wheel does over the video. */
export const WHEEL = { volume: 'Volume', seek: 'Seek', speed: 'Speed', off: 'Nothing' };
/** What the player's bar can hold beside play, the time, Options and full screen, in its order. */
export const BAR = { seek: 'Seek buttons', volume: 'Volume slider', loop: 'A-B loop', mark: 'Moments', subs: 'Subtitles', shot: 'Copy frame', top: 'Keep on top', speed: 'Speed', script: 'Script', motion: 'Motion' };
/** What leaving the player for the library does to the video. */
export const LEAVE = { close: 'Close', mini: 'Mini player' };
/** How subtitles look: a choice of each (Subs.svelte). */
export const CUE = { size: { s: 'Small', m: 'Medium', l: 'Large', xl: 'Huge' }, at: { bottom: 'Bottom', top: 'Top' }, ink: { plain: 'Plain', warm: 'Warm', theme: 'Theme' }, back: { box: 'Box', edge: 'Outline', none: 'Nothing' } };
export const SPANS = [3, 5, 8, 12, 20, 30];
/** What a library card can show besides its frame and title: a choice each (Card.svelte). */
export const CARD = { length: 'Length', progress: 'Progress', strip: 'Speed strip', artist: 'Artist', scripts: 'Scripts', axes: 'Axes', tags: 'Tags', preview: 'Preview on hover' };
export const DEFAULTS = {
  count: true,          // the time played is counted, for the library's Statistics
  openFirst: 'library', // what opens first: 'library' or 'last' (the item played last, paused where it stopped)
  end: 'stop',          // what happens when a video ends: a key of ENDS
  step: 5,              // s the arrows seek
  hide: 2.5,            // s until the controls hide: one of HIDES
  details: false,       // Details is open when the player opens
  skip: false,          // parts of 15 s or more with no motion are skipped by themselves
  ahead: 'always',      // when the strokes ahead show: a key of AHEAD
  lens: true,           // they are a part of the timeline, which zooms in around the playhead; false: a lane over it
  span: 8,              // s of motion they show
  tall: 88,             // how high the lane is: a key of TALL
  cells: true,          // cells under its line
  bar: ['volume', 'script', 'motion'], // keys of BAR
  wheel: 'volume',      // over the video: a key of WHEEL
  sim: false,           // the stroke as a tube over the picture (Sim.svelte)
  simAt: { x: 0.04, y: 0.35, h: 220 },
  left: false,          // the time shows what is left
  glow: true,           // the picture's colors in the black beside it
  subs: true,           // subtitles show when there are any
  cue: { size: 'm', at: 'bottom', ink: 'plain', back: 'box' }, // how: a key of each of CUE
  leave: 'close',       // the video, when the library is gone to: a key of LEAVE
  mini: { at: 'br', w: 384 }, // the small video: its corner (t or b, l or r) and its width, css px
  deck: 0,              // the width of Details and Device, css px; 0 is as wide as they are at first
  fit: 'contain',       // the picture in the window: a key of FITS
  look: LOOK,           // theme, ground, cells and size (look.js)
  card: Object.keys(CARD),
  keys: {},             // {command: key}, those that differ from COMMANDS'
  pad: {},              // {gamepad button: command}, those that differ from BUTTONS'
};
/** The least and the most of the small video's width and of the side panel's, css px. */
export const MINI = [240, 720], DECK = [320, 760];
const PREFS = 'pawplayer.prefs';
/** The choices as kept. Anything unusable is the default. */
export function loadPrefs(store = globalThis.localStorage) {
  let p = {};
  try { p = JSON.parse(store.getItem(PREFS)) || {}; } catch { /* none kept */ }
  return cleanPrefs(p);
}
export function cleanPrefs(p) {
  const one = (k, of) => (of.includes(p[k]) ? p[k] : DEFAULTS[k]);
  return {
    count: one('count', [true, false]), openFirst: one('openFirst', ['library', 'last']), end: one('end', Object.keys(ENDS)), step: one('step', STEPS), hide: one('hide', HIDES),
    details: one('details', [true, false]), skip: one('skip', [true, false]), ahead: one('ahead', Object.keys(AHEAD)), lens: one('lens', [true, false]), span: one('span', SPANS), subs: one('subs', [true, false]), tall: one('tall', Object.keys(TALL).map(Number)), cells: one('cells', [true, false]),
    bar: Array.isArray(p.bar) ? Object.keys(BAR).filter((k) => p.bar.includes(k)) : DEFAULTS.bar, wheel: one('wheel', Object.keys(WHEEL)), left: one('left', [true, false]), glow: one('glow', [true, false]), sim: one('sim', [true, false]),
    simAt: ['x', 'y', 'h'].every((k) => Number.isFinite(p.simAt?.[k])) ? { x: Math.min(1, Math.max(0, p.simAt.x)), y: Math.min(1, Math.max(0, p.simAt.y)), h: Math.min(420, Math.max(100, p.simAt.h)) } : DEFAULTS.simAt, fit: one('fit', Object.keys(FITS)), look: cleanLook({ dither: p.dither, ...p.look }), // dither was a choice of its own before 0.3
   
    card: Array.isArray(p.card) ? DEFAULTS.card.filter((k) => p.card.includes(k)) : DEFAULTS.card,
    cue: Object.fromEntries(Object.entries(CUE).map(([k, of]) => [k, typeof p.cue?.[k] === 'string' && Object.hasOwn(of, p.cue[k]) ? p.cue[k] : DEFAULTS.cue[k]])), leave: one('leave', Object.keys(LEAVE)),
    mini: { at: ['tl', 'tr', 'bl', 'br'].includes(p.mini?.at) ? p.mini.at : 'br', w: Number.isFinite(p.mini?.w) ? Math.min(MINI[1], Math.max(MINI[0], p.mini.w)) : DEFAULTS.mini.w }, deck: Number.isFinite(p.deck) && p.deck > 0 ? Math.min(DECK[1], Math.max(DECK[0], p.deck)) : 0,
    pad: Object.fromEntries(Object.entries(p.pad ?? {}).filter(([b, id]) => Object.hasOwn(BUTTONS, b) && (id === '' || Object.hasOwn(COMMANDS, id)))),
    keys: Object.fromEntries(Object.entries(p.keys ?? {}).filter(([id, k]) => Object.hasOwn(COMMANDS, id) && typeof k === 'string')),
  };
}
export function savePrefs(p, store = globalThis.localStorage) {
  try { store.setItem(PREFS, JSON.stringify(p)); } catch { /* nowhere to keep it */ }
}

/** All of it as a file, for another PC or to keep: what Settings changes, and nothing of the library, a device or Stash. */
export const prefsText = (p) => JSON.stringify({ format: 'pawplayer-settings', version: 1, prefs: p }, null, 2);
/** The choices in such a file; throws when it is none. */
export function prefsFrom(text) {
  let f = null;
  try { f = JSON.parse(text); } catch { /* said below */ }
  if (f?.format !== 'pawplayer-settings' || typeof f.prefs !== 'object' || !f.prefs) throw new Error('It is not a file of PawPlayer settings.');
  return cleanPrefs(f.prefs);
}
