// device.js -- device playback. The picked script's stroke channel goes through Pawscript's own device code (its
// packages/device, imported by path from the Pawscript checkout beside OpenValence): interp.js cuts it into sub-steps
// at the device's command interval, scheduler.js times each move from the player's one clock (clock.js), and a bridge
// sends it. A device with more axes (tcode.js) has a lane for each: its own scheduler on its own channel, the same clock. This file is the glue, a smaller version of Pawscript's src/features/playback/playback.svelte.js.
//
// While Play on is ticked the clock is read every 5 ms from a worker's timer: a hidden page gets no animation frames, and
// Chromium slows a hidden page's own timers to once a second, a worker's not. Connected with Play off, the same timer runs
// every 100 ms, for a bridge that has to ping its server. Play, pause, seek and rate reach the scheduler as what the clock
// reads at each tick (a jump in media time is a seek). A new source or a new script is a cut instead:
// - The device stops along the script that was playing, at the time that was playing (extrapolated to now), never at the
//   new spot; then the scheduler starts over, so the next play is the usual move from where the device is: at 40 % of
//   the stroke a second or slower, 300 ms or longer (1 s from an unknown position).
// - A new source (another video, another Stash transcode after a strip seek) waits until the player has been seen paused
//   once, since a <video> changing its src keeps playing the old frames for a moment while its time and paused flag change.
// - A new script while playing (B, a control changed) goes straight to that move.
// - Paused, nothing is sent: a seek, a frame step or an open while paused never moves the device ('playback.scrub' off).
//   The one exception is chosen: 'After a pause' (park) moves the stroke to one end or the middle, once, PARK_AFTER ms later.
// - An axis whose script ends or is taken away glides back to its middle. A vibration stops when the video does.
//
// Intensity and the soft start are one number each lane multiplies its motion with, around a center (gainAt). It is read as a
// move is sent, for the moment that move ends (Point), so the size changes with the motion and is no cut. It moves from one
// value to another at a set pace (RISE_MS, FALL_MS, the soft start's own length), whatever the script does meanwhile: that
// bounds the speed it can add. The limits work on what comes out, so an intensity over 100 % passes neither the range nor
// the speed limit. A new intensity starts where the move under way ends; when that is more than TURN_WAIT ms away, it is a cut.
//
// Safety:
// - Nothing is sent until the bridge is connected, a device with a position axis is picked AND playback to it is turned
//   on. Connected and on are never kept between launches.
// - Every position is clamped to 0..1 (scheduler.js toDevice) and to the device's step range (bridge.js toSteps).
// - A change of range, center, direction, speed limit or profile while it plays is a cut too: the usual move to the
//   new spot, at most one every CUT_EVERY ms however fast a line is dragged.
// - After a start, a seek, a resume and a new script the motion grows from SOFT_FROM to all of it over the soft start, on top
//   of that first move. It starts with the first motion, so a quiet part does not use it up. An A-B loop going round is no seek.
// - The test (test()) is three slow moves around the middle of the range, only while playback is off. So is the beat (beat()),
//   a small tap a second to set the offset by, played as a script is; it ends by itself.
// - An intensity over 100 % is not kept: the next launch starts at 100 %.
// - A late page: a tick more than LATE_MS after the one before (the page hung) stops the device, and nothing is sent until the
//   ticks have been on time for LATE_MS. The position is forgotten, so it goes on as from an unknown one, with the soft start.
//   There is no stop move of the lanes' own: what the bridge knows still moves is held by its stop all, and a server that
//   stopped the device meanwhile has it somewhere the lanes do not know of. The test and the beat end.
// - While no tick comes at all, only the other side can stop the device. Every BEAT_EVERY ms a bridge that has a beat() is told
//   the page is alive: the built-in server and tcode.rs stop a device 1.2 s after the last one. A Valence hub only runs moves
//   that end by themselves. Intiface Central stops everything when its ping time is over, if it has one, and TCode over a
//   WebSocket has nothing: there a vibration goes on until the page is back or gone.
// - The video's clock standing still for LATE_MS while it plays is a pause: the device is held where it is.
// - Connecting again by itself (auto) never turns playback on.
// - A device that leaves or refuses a command turns playback off and says so; the position is then unknown, so the next
//   start is a slow first move (>= 1 s).
// - stopAll() (Shift+Esc, Pause) works whatever the state: playback off, the video paused, a stop move, then the bridge's
//   stop all, which holds a stroker where it is. Closing the window stops every device too (paw-buttplug's hook on the
//   window labelled main).
import { createScheduler, toDevice, indexAfter, TRANSITION_MS, SEEK_TOL_MS } from '../../packages/device/scheduler.js';
import { configFor } from '../../packages/device/config.js';
import { tauriBridge, toSteps } from '../../packages/device/bridge.js';
import { BUILTIN_PROFILES, getProfile, effectiveMaxSpeed, limitsMode } from '../../packages/device/profiles.js';
import { feedStepMs, TICK_MS as GATE_MS } from '../../packages/device/feed.js';
import { intifaceBridge, INTIFACE_URL } from './intiface.js';
import { tcodeBridge, AXES } from './tcode.js';
import { valenceBridge } from './valence.js';
import { GAPS, INTERP, OVER, STROKES, reshape, shape, speedOf, underLimit, wander } from './interp.js';
import { desktop, android, stashFetch } from './desktop.js';
import { lineAt } from './dither.js';

export { BUILTIN_PROFILES as PROFILES, INTIFACE_URL };
export const TICK_MS = 5, IDLE_TICK_MS = 100, OFFSET_STEP = 10, OFFSET_MAX = 500, SPEED_MIN = 40, DRAW_MS = 40;
/** What fills an axis the script has nothing for: id: [name, what it does]. */
export const FILLS = { none: ['Still', 'Stays where it is'], follow: ['Follow', 'Moves with the stroke'], wander: ['Drift', 'Drifts slowly around its middle'] };
/** The same for a vibration. */
export const BUZZES = { none: ['Off', 'No vibration'], speed: ['Speed', 'As strong as the stroke is fast'], follow: ['Height', 'As strong as the stroke is high'], wander: ['Drift', 'Rises and falls slowly'] };
/** Where the stroke goes when the video has been paused for PARK_AFTER ms: id: [name, place in the range 0..1 or null]. */
export const PARKS = { stay: ['Stay there', null], top: ['Go to the top', 1], middle: ['Go to the middle', 0.5], bottom: ['Go to the bottom', 0] };
export const PARK_AFTER = 3000, GLIDE_MS = 2000;
/** A profile that plans its own motion takes the script's points as they are. */
export const plans = (id) => limitsMode(getProfile(id)) === 'planner';
/** The test: [ms from its start, place in the range 0..1, ms the move takes]. From an unknown position the first is at
 *  most 60 % of the stroke in 2.5 s. */
export const TEST = [[0, 0.4, 2500], [2600, 0.6, 1200], [3900, 0.4, 1200]], TEST_MS = 5100;
/** The test of a device that only vibrates: two pulses at 30 %. */
export const BUZZ_TEST = [[0, 0.3, 100], [700, 0, 100], [1300, 0.3, 100], [2000, 0, 100]], BUZZ_MS = 2200;
/** Home: one slow move, from an unknown position no faster than the test's first. */
export const HOME_MS = 4500;
/** The intensity's top, %, and what a key changes. */
export const INTENSITY_MAX = 150, INTENSITY_STEP = 5;
/** ms the intensity takes for 100 % up and down, the longest soft start in s and how much of the motion it starts with. */
export const RISE_MS = 1500, FALL_MS = 500, SOFT_MAX = 8, SOFT_FROM = 0.1;
const CUT_EVERY = 100, TURN_WAIT = 1200;
export const LATE_MS = 900, BEAT_EVERY = 200;   // as Pawscript's playback.svelte.js: the watch in its server and in tcode.rs waits longer than both together
/** The beat: a tap of a fifth of the range that arrives at BEAT_AT of every BEAT_MS, [[ms, 0..1000]]. */
export const BEAT_MS = 1000, BEAT_AT = 500, BEAT_FOR = 90000;
const BEAT = Array.from({ length: BEAT_FOR / BEAT_MS }, (_, i) => [[0, 400], [BEAT_AT - 180, 400], [BEAT_AT, 600], [BEAT_AT + 60, 600]].map(([ms, p]) => [i * BEAT_MS + ms, p])).flat();
/** s between tries to connect again. */
export const RETRY = [3, 5, 10, 20, 30, 60, 60, 60];
/** What a preset keeps, and the ones every device starts with. One from before a setting was there leaves that as it is. */
export const PRESET = ['range', 'speed', 'stretch', 'strokes', 'gaps', 'soft'];
export const PRESETS = [{ name: 'Gentle', range: [25, 75], speed: 150, stretch: 0, strokes: 'all', gaps: 'none', soft: 4 }, { name: 'As scripted', range: [0, 100], speed: 0, stretch: 0, strokes: 'all', gaps: 'none' }];
/** What is kept for each device, and what a video can have of its own instead. */
const PER = ['profileId', 'offsetMs', 'range', 'invert', 'speed', 'park', 'stretch', 'strokes', 'gaps', 'axes', 'intensity', 'center', 'soft', 'over'], OWN = ['range', 'intensity'], VIDEOS = 1000;
/** The profile a device's name says it has; the careful generic one otherwise. */
export const profileFor = (name) => [[/handy/i, 'handy'], [/keon/i, 'keon'], [/\bosr|\bsr6|tcode/i, 'osr2'], [/capstan/i, 'nucleus-capstan']].find(([re]) => re.test(name))?.[1] ?? 'generic';
/** The fastest the speed limit goes for a profile, in % of the stroke per second; there it is the profile's own limit. */
export const speedTop = (id) => Math.min(400, effectiveMaxSpeed(getProfile(id)));

const tauri = {
  invoke: (...a) => import('@tauri-apps/api/core').then((m) => m.invoke(...a)),
  listen: (...a) => import('@tauri-apps/api/event').then((m) => m.listen(...a)),
};
/** The ways to reach a device. The Handy's own synced mode would be a row here. fixed: it is its one device, so there is
 *  nothing to scan for. */
export const BRIDGES = [
  { id: 'embedded', name: 'Built in', tip: 'Bluetooth, serial and HID devices, found by the Buttplug server inside PawPlayer', ok: desktop && !android, make: () => tauriBridge(tauri) },
  { id: 'intiface', name: 'Intiface Central', tip: "Devices connected to Intiface Central, over its WebSocket server", ok: true, make: (s) => intifaceBridge({ url: s.url }) },
  { id: 'tcode', name: 'OSR2 / SR6 (TCode)', tip: 'OSR2, SR6 and other TCode devices, with all their axes, over USB or Wi-Fi', ok: true, fixed: true, make: (s) => tcodeBridge({ via: s.via, host: s.host, invoke: tauri.invoke }) },
  { id: 'valence', name: 'Valence hub', tip: 'A Nucleus or another Valence hub on the network. One stroke axis', ok: true, fixed: true, make: (s) => valenceBridge({ host: s.hub, fetch: stashFetch }) },
];
/** The serial ports of this PC, [[name, what it is]]; none outside the desktop app. */
export const serialPorts = () => (desktop && !android ? tauri.invoke('tcode_ports') : Promise.resolve([]));

/** A timer from a worker, which a hidden page does not slow down; a plain interval where there are no workers. */
export function every(ms, fn) {
  if (typeof Worker === 'undefined') { const id = setInterval(fn, ms); return () => clearInterval(id); }
  const w = new Worker(new URL('./tick.worker.js', import.meta.url), { type: 'module' });
  w.onmessage = () => fn();
  w.postMessage(ms);
  return () => w.terminate();
}

const KEY = 'pawplayer.device';
const localStore = () => ({
  get() { try { return JSON.parse(globalThis.localStorage?.getItem(KEY)) || {}; } catch { return {}; } },
  set(v) { try { globalThis.localStorage?.setItem(KEY, JSON.stringify(v)); } catch { /* nowhere to keep it */ } },
});
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const toScript = (K) => K.map(([at, p]) => ({ at, pos: p / 10 }));   // a channel's [ms, 0..1000] to Pawscript's {at, pos 0..100}
/** A number that goes from g0 at media ms a to g1 at b. */
const bendAt = (T, at) => (at <= T.a ? T.g0 : at >= T.b ? T.g1 : T.g0 + ((T.g1 - T.g0) * (at - T.a)) / (T.b - T.a));

/**
 * transport(now) -> {src, playing, rate, mediaMs} from the one clock, src naming what plays (a new src is a new source), or
 * null with nothing playing; channel(name) -> that channel's keyframes [[ms, 0..1000]] or null ('stroke', and an axis of AXES); pause() pauses the video (stop all). onChange(state) after every change.
 * transport may say loop: {t0, t1}, the A-B loop that plays, media ms. first: {soft, over}, what a device starts with that has
 * none kept; gentle: a device that was never played on starts with the first of PRESETS, one that only vibrates at half.
 * bridges, store, ticker, now and later (setTimeout) are for tests.
 */
export function devicePlayer({ transport, channel, pause = () => {}, onChange = () => {}, first = {}, bridges = BRIDGES, store = localStore(), ticker = every, now = () => performance.now(), later = setTimeout }) {
  const kept = store.get();
  /** What is kept for a device by its name: profile, range, direction, speed limit (0: the profile's) and offset. */
  function tuning(name) {
    const k = kept.per ? kept.per[name] ?? kept.per[''] ?? {} : kept;   // '' : set with no device yet; kept itself: from before there was one per device
    return {
      profileId: getProfile(k.profileId ?? profileFor(name ?? '')).id,
      offsetMs: clamp(Math.round(+k.offsetMs || 0), -OFFSET_MAX, OFFSET_MAX),
      range: rangeOf(k.range) ?? [0, 100],
      intensity: Number.isFinite(k.intensity) ? clamp(Math.round(k.intensity), 0, 100) : 100,
      center: Number.isFinite(k.center) ? clamp(Math.round(k.center), 0, 100) : 50,
      soft: clamp(Number.isFinite(k.soft) ? k.soft : first.soft ?? 0, 0, SOFT_MAX),
      over: [k.over, first.over].find((x) => Object.hasOwn(OVER, x ?? '')) ?? 'clip',
      invert: !!k.invert,
      speed: k.speed > 0 ? Math.max(SPEED_MIN, +k.speed) : 0,
      park: Object.hasOwn(PARKS, k.park ?? '') ? k.park : 'stay',
      stretch: clamp(Math.round(+k.stretch || 0), 0, 100),
      strokes: Object.hasOwn(STROKES, k.strokes ?? '') ? k.strokes : 'all',
      gaps: Object.hasOwn(GAPS, k.gaps ?? '') ? k.gaps : 'none',
      axes: Object.fromEntries(AXES.slice(1).map(([, a]) => [a, axisOf(k.axes?.[a])])),
    };
  }
  function rangeOf(r) { if (!Array.isArray(r)) return null; const lo = clamp(Math.round(+r[0]) || 0, 0, 95); return [lo, clamp(Math.round(+r[1]) || 100, lo + 5, 100)]; }
  /** An axis' own settings: amount (% of its travel, around its middle; 0 is off), its direction, what fills it. */
  function axisOf(a = {}) { return { amount: Number.isFinite(a.amount) ? clamp(Math.round(a.amount), 0, 100) : 100, invert: !!a.invert, fill: Object.hasOwn(BUZZES, a.fill ?? '') ? a.fill : 'none' }; }
  const usable = bridges.filter((b) => b.ok);
  const S = {
    kind: usable.some((b) => b.id === kept.kind) ? kept.kind : usable[0]?.id,
    url: typeof kept.url === 'string' && kept.url ? kept.url : INTIFACE_URL,
    via: typeof kept.via === 'string' ? kept.via : desktop && !android ? '' : 'ws',   // how a TCode device is reached: a serial port, 'udp' or 'ws'
    host: typeof kept.host === 'string' && kept.host ? kept.host : 'tcode.local:8000',
    hub: typeof kept.hub === 'string' ? kept.hub : '',   // the Valence hub's address
    ...tuning(kept.device),
    interp: [kept.interp, kept.per?.[kept.device]?.interp].find((v) => Object.hasOwn(INTERP, v ?? '')) ?? 'pchip',   // between points: one choice for all devices; it was one for each before
    auto: !!kept.auto,           // connect when PawPlayer starts; playback stays off
    blurPause: !!kept.blurPause, // pause when the window loses the focus, while the device plays
    presets: Array.isArray(kept.presets) ? kept.presets.filter((p) => typeof p?.name === 'string' && p.name) : PRESETS,
    testing: false,
    status: 'off',   // off | starting | on
    scanning: false,
    devices: [],
    deviceIndex: null,
    enabled: false,
    beat: null,      // when the beat began
    fresh: false,    // the picked device has never been played on
    known: kept.device ?? '',   // the device used last, by its name
    own: false,      // this video has a range and an intensity of its own
    film: '',        // the video's key, '' for one nothing can be kept for
    unwatched: false, // nothing stops a vibration while the page hangs
    retry: 0,        // s until it tries to connect again
    log: [],         // [{at: Date, text, warn}], the last 200
    note: '',        // the last thing that happened, in words
    warn: false,     // the note is a problem: playback went off, a connect failed
  };
  let bridge = null, off = [], stopTicker = null, tickMs = 0, test = null, still = null;   // still: when the pause began, Infinity once parked
  let tickAt = null, beatAt = -Infinity, holdTo = -Infinity, media = null, mediaAt = 0;   // the last tick and beat, nothing is sent before; the video's clock and when it last moved
  let count = null, again = null, tries = 0, calls = 0;   // count: what was sent since playback went on
  /** One axis: last is what it saw at the last tick; waitPause: a new source, not yet seen paused;
   *  home: its script went away while it was off its middle; cut: a setting changed, so it goes to the script anew (cutAt: it
   *  last did), turns: that is for the intensity; center: what it is scaled around, in the script's own places; turn, soft: the
   *  intensity on its way and the soft start, as bendAt() takes them; free: feed without the limit. */
  const lane = (axis) => { const L = { axis, last: null, waitPause: false, home: false, center: 50, sent: '', cut: false, cutAt: -Infinity, turns: false, turn: null, soft: null, feed: { K: null, key: '', out: null }, free: { K: null, key: '', out: null } }; L.sched = createScheduler({ send: (c) => send(axis, c) }); return L; };
  const lanes = AXES.map(([, axis]) => lane(axis)), main = lanes[0];
  const reset = (forget = false) => { for (const L of lanes) { L.sched.reset(forget); L.last = L.turn = L.soft = null; L.cut = L.turns = false; } gains++; still = null; };
  const drawn = { K: null, key: '', out: [] };
  let gains = 0;   // goes up when a turn or a soft start does, for the plan
  const planned = { sc: null, key: '', out: null }, filled = { of: null, how: '', out: null };
  const outputOf = (d, axis) => d?.linear.find((l) => (l.axis ?? 'stroke') === axis);

  const changed = () => { runTicker(); onChange({ ...S, bridges: usable }); };
  /** 5 ms while Play on is ticked, 100 ms while connected (a bridge's ping), none otherwise. */
  function runTicker() {
    const want = S.enabled || S.beat != null ? TICK_MS : S.testing || (S.status === 'on' && bridge?.tick) ? IDLE_TICK_MS : 0;
    if (want === tickMs) return;
    tickAt = null;
    stopTicker?.(); stopTicker = null; tickMs = want;
    if (want) stopTicker = ticker(want, () => tick());
  }
  function keep(k) {
    kept.interp = S.interp;
    const name = device()?.name ?? kept.device ?? '', of = (o, l) => Object.fromEntries(l.map((x) => [x, o[x]]));
    if (S.own && OWN.includes(k)) {   // the newest last, so the oldest go when there are too many
      const { [S.film]: _, ...rest } = kept.videos ?? {};
      kept.videos = Object.fromEntries([...Object.entries(rest), [S.film, of(S, OWN)]].slice(-VIDEOS));
    } else if (k !== 'interp') kept.per = { ...kept.per, [name]: { ...of(S, PER), ...(S.own && of(tuning(name), OWN)) } };
    store.set({ ...of(S, ['kind', 'url', 'via', 'host', 'hub', 'auto', 'blurPause', 'interp', 'presets']), device: kept.device, per: kept.per, videos: kept.videos });
  }
  const log = (text, warn = false) => { S.log = [...S.log.slice(-199), { at: new Date(), text, warn }]; };
  const say = (note, warn = false) => { S.note = note; S.warn = warn; if (note) log(note, warn); };
  const device = () => S.devices.find((d) => d.index === S.deviceIndex) || null;
  const ready = () => S.status === 'on' && !!device()?.linear.length;
  /** The picked device has a stroke; else it only vibrates. */
  const strokes = () => !!outputOf(device(), 'stroke');
  const profile = () => getProfile(S.profileId);
  // paused, nothing follows the playhead: 'playback.scrub' off
  const settings = { get: (k, d) => ({ 'playback.offsetMs': S.offsetMs, 'playback.range': S.range, 'playback.invert': S.invert, 'playback.scrub': false })[k] ?? d };

  /** The profile's limits, and the person's own speed limit under them. An axis besides the stroke has its amount for a range. */
  function config(axis = 'stroke') {
    const d = device(), c = configFor(settings, profile(), d);
    if (d?.plans) { c.maxSpeed = 0; c.minIntervalMs = d.gap_ms || 0; }   // a Valence hub limits what it is sent by itself
    if (S.speed) c.maxSpeed = c.maxSpeed ? Math.min(c.maxSpeed, S.speed) : S.speed;
    if (d?.step_ms) c.minIntervalMs = d.step_ms;   // the connection says how often it takes a move
    c.latencyMs += d?.lead_ms || 0;
    if (axis === 'stroke') return c;
    const { amount, invert } = S.axes[axis];
    return axis === 'vibrate' ? { ...c, lo: 0, hi: amount, invert: false, maxSpeed: 0 } : { ...c, lo: 50 - amount / 2, hi: 50 + amount / 2, invert };
  }

  /** What the scheduler reads: its place is worked out when it is asked for, with what the gain is at its own time. */
  class Point {
    constructor(L, p) { this.L = L; this.at = p.at; this.raw = p.pos; this.sub = p.sub; }
    get pos() {
      const { L, raw } = this, g = gainAt(L, this.at);
      return g === 1 ? raw : clamp(L.center + (raw - L.center) * g, 0, 100);
    }
  }
  const center = (L) => { L.center = L === main ? (S.invert ? 100 - S.center : S.center) : L.axis === 'vibrate' ? 0 : 50; };
  const gainAt = (L, at) => (S.beat != null ? 1 : (L.turn ? bendAt(L.turn, at) : S.intensity / 100) * (L.soft ? bendAt(L.soft, at) : 1));
  /** The media ms ahead of the playhead the device starts a move that is sent now. */
  const lead = (L, rate) => { const c = config(L.axis); return (c.latencyMs - c.offsetMs) * rate; };
  /** A turn or a soft start at u goes on at another playback rate: the same time on the wall. */
  const paced = (T, u, by) => T && (u >= T.b ? T : { a: u + Math.max(0, T.a - u) * by, b: u + (T.b - u) * by, g0: bendAt(T, u), g1: T.g1 });
  /** The motion begins: small, for the move that brings the device to it. */
  function begin(L) {
    const had = L.turn || L.soft;
    L.turn = null;
    L.soft = S.soft && S.beat == null ? { a: Infinity, b: Infinity, g0: SOFT_FROM, g1: 1 } : null;
    return !!(had || L.soft);
  }
  /** That move ends at media ms u: from the first motion after it, it grows. */
  function grow(L, sc, u, rate) {
    if (L.soft) {
      let i = Math.max(1, indexAfter(sc, u));
      while (i < sc.length && Math.abs(sc[i].raw - sc[i - 1].raw) < 1) i++;
      const a = Math.max(u, sc[i - 1].at);
      L.soft = { a, b: a + S.soft * 1000 * rate, g0: SOFT_FROM, g1: 1 };
    }
    gains++; if (L === main) changed();
  }
  /** The intensity was `from`: this lane goes to the new one from where the move under way ends. With more than TURN_WAIT ms
   *  of that left it stays as it is until the next cut, which starts the turn. */
  function turn(L, from) {
    const l = L.last, t = now(), c = L.sched.last;
    if (!(S.enabled && l?.playing && c)) { L.turn = null; return; }
    const u = l.mediaMs + (t - l.t) * l.rate + lead(L, l.rate), left = Math.max(0, c.at + c.durMs - t);
    if (left <= TURN_WAIT) { turnFrom(L, u + left * l.rate, l.rate, from / 100); return; }
    const g = L.turn ? bendAt(L.turn, u) : from / 100;
    L.turn = { a: u, b: u, g0: g, g1: g };
    L.cut = L.turns = true;
  }
  function turnFrom(L, a, rate, from) {
    const g0 = L.turn ? bendAt(L.turn, a) : from, g1 = S.intensity / 100;
    L.turn = { a, b: a + Math.abs(g1 - g0) * (g1 > g0 ? RISE_MS : FALL_MS) * rate, g0, g1 };
  }

  /** What a lane is sent of K. free: before the speed limit makes strokes shorter or fewer. */
  function script(L, K, rate, free = false) {
    const p = profile(), d = device(), step = d?.step_ms ? Math.ceil((d.step_ms + GATE_MS) * Math.max(1, rate)) : feedStepMs(p, d?.gap_ms || 0, rate);
    const c = config(L.axis), buzz = L.axis === 'vibrate', type = buzz ? 'pchip' : plans(p.id) ? 'linear' : S.interp, fast = type === 'step' ? c.maxSpeed : 0, at = free ? 'free' : 'feed', mine = L === main && S.beat == null;
    // the limit in the script's own units; a curve is faster in the middle of a stroke than the stroke is
    const max = free || S.over === 'clip' || S.beat != null ? 0 : Math.round((c.maxSpeed * (type === 'linear' || type === 'step' ? 1 : 0.85) * 1e4) / ((c.hi - c.lo) * Math.max(5, S.intensity) * rate));
    const key = [type, step, fast, max, S.over, ...(mine ? [S.stretch, S.strokes, S.gaps] : [])].join('|');
    if (L[at].K !== K || L[at].key !== key) L[at] = { K, key, out: shape(underLimit(mine ? reshape(toScript(K), S) : toScript(K), max, S.over).concat(buzz && K.length ? { at: K[K.length - 1][0] + 400, pos: 0 } : []), type, step, fast / rate).map((q) => new Point(L, q)) };   // a planner profile gets the points as they are
    return L[at].out;
  }
  /** What an axis plays: its channel, or what fills it when the script has none. */
  function channelOf(axis) {
    if (axis === 'stroke') return channel(axis);
    const { amount, fill } = S.axes[axis], K = amount ? channel(axis) : null;
    if (K?.length || !amount || fill === 'none') return K;
    const stroke = channel('stroke');
    if (fill === 'follow') return stroke;
    if (filled.of !== stroke || filled.how !== fill) Object.assign(filled, { of: stroke, how: fill, out: (fill === 'speed' ? speedOf : wander)(stroke) });
    return filled.out;
  }
  function send(axis, { pos, durMs, endVel, why }) {
    const d = device(), lin = outputOf(d, axis), L = lanes.find((x) => x.axis === axis), last = L.sched.last;
    // a stop, and the first move along the script after one that led there: what is still to go is not made up for in the few
    // ms that can be left to the script's next point. A speed limit does the same by itself
    if ((why === 'stop' || (why === 'span' && L.sent !== 'span')) && last?.lo === last?.hi) last.durMs = durMs = Math.max(durMs, Math.ceil(Math.abs(last.pos - last.lo) * TRANSITION_MS));
    L.sent = why;
    if (!(S.enabled || S.testing || S.beat != null) || !ready() || !lin) return;
    const { position, ms } = axis === 'vibrate' && why === 'stop' ? toSteps(lin, 0, 100) : toSteps(lin, pos, durMs);
    const at = now(), C = count;
    if (C) C.sent++;
    bridge.linear(d.index, lin.feature, position, ms, endVel).then(() => { if (C) { const x = now() - at; C.answered++; C.took += x; C.most = Math.max(C.most, x); } }, (e) => {
      if (S.beat != null && S.deviceIndex === d.index) { endTest(); say(`The beat stopped: ${d.name} refused a move (${e?.message || e}). Check it is on and in range.`, true); changed(); }
      if (S.testing && S.deviceIndex === d.index) { endTest(); say(`The test stopped: ${d.name} refused a move (${e?.message || e}). Check it is on and in range.`, true); changed(); }
      if (S.enabled && S.deviceIndex === d.index) { halt(`Device playback is off: ${d.name} refused a move (${e?.message || e}). Check it is on and in range, then turn playback on again.`); changed(); }
    });
  }
  /** Moves of its own with playback off. The scheduler does not see them, so the next play starts slowly. */
  function slowly(moves, ms) {
    test = { from: null, i: 0, moves, ms };
    S.testing = true;
    reset(true);
    say(''); changed();
  }
  const endTest = () => { if (S.testing && !strokes()) send('vibrate', { pos: 0, durMs: 100 }); S.testing = false; S.beat = test = null; };
  /** What was sent while playback was on, for the log. */
  function counted() {
    const C = count;
    count = null;
    if (!C?.sent) return;
    const s = Math.round((now() - C.from) / 1000), ms = (x) => (x < 1 ? 'under 1 ms' : `${Math.round(x)} ms`);
    log([`Played ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}: ${C.sent.toLocaleString()} moves`, C.answered && `answered in ${ms(C.took / C.answered)}, at most ${ms(C.most)}`, C.late > 50 && `the timer was up to ${ms(C.late)} late`].filter(Boolean).join(', '), C.late > 200 || C.most > 250);
  }
  /** Playback off and the position forgotten, so the next start is a slow first move. What still runs is stopped: the axis
   *  that refused a move may have a vibration beside it. */
  function halt(note) {
    if (S.enabled) { say(note, true); bridge?.stopAll().catch(() => {}); }
    S.enabled = false;
    counted();
    reset(true);
  }
  function setDevices(list) {
    const was = device(), had = new Set(S.devices.map((d) => d.name));
    for (const d of Array.isArray(list) ? list : []) if (!had.has(d.name)) log(`Found ${d.name}.`);
    S.devices = Array.isArray(list) ? list : [];
    if (was && !device()) {
      S.deviceIndex = null;
      const busy = S.enabled || S.testing || S.beat != null;
      if (!S.enabled && busy) { endTest(); say(`${was.name} is gone. It was switched off, went out of range, or another app took it.`, true); }
      if (!busy) { if (S.warn) log(`${was.name} is gone.`); else say(`${was.name} is gone.`); }
      halt(`Device playback is off: ${was.name} is gone. It was switched off, went out of range, or another app took it. ${S.auto ? 'It is looked for again.' : 'Scan to find it again.'}`);
      if (S.auto && !S.scanning) D.scan(true);
    }
    if (S.deviceIndex == null) {   // the device picked last, else the first with a stroke
      const d = S.devices.find((x) => x.linear.length && x.name === kept.device) || S.devices.find((x) => outputOf(x, 'stroke')) || S.devices.find((x) => x.linear.length);
      if (d) {
        use(d);
        if (d.name === kept.device && S.scanning) D.scan(false);   // the one it knows is here: the radio can rest
      }
    }
    changed();
  }

  /** The device to play on, with what is kept for it. */
  function use(d) {
    S.deviceIndex = d.index;
    S.fresh = !kept.per?.[d.name];
    Object.assign(S, tuning(d.name), S.fresh && d.profile && { profileId: d.profile });   // a connection that knows its device says which profile
    if (S.fresh && first.gentle) { if (strokes()) for (const k of PRESET) S[k] = PRESETS[0][k]; else S.intensity = 50; }
    if (S.fresh && !strokes()) S.axes = { ...S.axes, vibrate: { ...S.axes.vibrate, fill: 'speed' } };   // it has nothing else to do
    ofVideo();
    for (const L of lanes) center(L);
    gains++;
  }
  /** The range and intensity of this video, when it has its own. */
  function ofVideo() {
    const v = S.film && Object.hasOwn(kept.videos ?? {}, S.film) ? kept.videos[S.film] : null;
    if (!v && !S.own) return;
    const mine = tuning(device()?.name ?? kept.device), from = S.intensity;
    S.own = !!v;
    S.range = rangeOf(v?.range) ?? mine.range;
    S.intensity = Number.isFinite(v?.intensity) ? clamp(Math.round(v.intensity), 0, 100) : mine.intensity;
    for (const L of lanes) { turn(L, from); L.cut = S.enabled; }
    gains++;
  }

  /** An axis stopped along what was playing, at the time it would have reached by `t`, if it was playing. */
  function stopLast(L, t) {
    const l = L.last;
    if (l?.playing) L.sched.tick(t, { script: l.script, playing: false, rate: l.rate, mediaMs: l.mediaMs + (t - l.t) * l.rate });
  }
  /** One slow move of an axis to `pos` (0..1 of its script), which its scheduler knows of. */
  function glide(L, pos, t, why = 'park') {
    const c = config(L.axis), p = toDevice(pos * 100, c), [lo, hi] = L.sched.span(t), far = Math.max(Math.abs(p - lo), Math.abs(p - hi));
    const durMs = Math.max(GLIDE_MS, c.maxSpeed ? Math.ceil((far * 1e5) / c.maxSpeed) : 0);
    L.sched.last = { pos: p, durMs, why, at: t, lo, hi };
    send(L.axis, { pos: p, durMs, why, endVel: 0 });
  }
  /** The page was late (by ms, null: the bridge says so): see the header. */
  function late(t, ms = null) {
    if (ms === null && t < holdTo) return;   // stopped for the same silence already
    log(`The page stood still${ms === null ? '' : ` for ${(ms / 1000).toFixed(1)} s`}, so the device was stopped.`, true);
    holdTo = t + LATE_MS;
    if (S.testing || S.beat != null) { endTest(); say('The page stood still, so the device was stopped. Start it again.', true); }
    reset(true);
    bridge?.stopAll().catch(() => {});
    changed();
  }
  /** One tick of the clock: what the scheduler sees, and what it sends. */
  function tick(t = now()) {
    const gap = tickAt === null ? 0 : t - tickAt;
    tickAt = t;
    bridge?.tick?.(t);
    if (S.enabled || S.testing || S.beat != null) {
      if (gap > LATE_MS) late(t, gap);
      if (t - beatAt >= BEAT_EVERY) { beatAt = t; const b = bridge; b?.beat?.().then((cut) => { if (cut && b === bridge && (S.enabled || S.testing || S.beat != null)) late(now()); }, () => {}); }
    }
    if (S.testing) {
      test.from ??= t;
      const [lo, hi] = S.range;
      while (test.i < test.moves.length && t - test.from >= test.moves[test.i][0]) { const [, p, ms] = test.moves[test.i++]; if (strokes()) send('stroke', { pos: (lo + p * (hi - lo)) / 100, durMs: ms }); else send('vibrate', { pos: p, durMs: ms }); }
      if (t - test.from >= test.ms) { endTest(); changed(); }
      return;
    }
    if (S.beat != null) {
      if (t - S.beat < BEAT_FOR) follow(main, { src: 'beat', playing: true, rate: 1, mediaMs: t - S.beat }, t, BEAT);
      else D.beat(false);
      return;
    }
    if (!S.enabled || !ready()) return;
    if (count) { count.late = Math.max(count.late, t - (count.at ?? t) - TICK_MS); count.at = t; }
    if (t < holdTo) return;
    let tr = transport(t);
    if (!tr?.playing || tr.mediaMs !== media) { media = tr?.playing ? tr.mediaMs : null; mediaAt = t; }
    else if (t - mediaAt > LATE_MS) {   // held where it is: the line at the time that stands still is behind the device
      if (main.last?.playing) log('The video stood still, so the device waits.');
      for (const L of lanes) if (L.last?.playing && L.sched.last) L.sched.last.why = 'frozen';
      tr = { ...tr, playing: false };
    }
    const d = device();
    for (const L of lanes) if (outputOf(d, L.axis)) follow(L, tr, t);
    if (!tr || tr.playing || !main.last) still = null;
    else if (S.park !== 'stay' && main.sched.last && t - (still ??= t) >= PARK_AFTER) { still = Infinity; glide(main, PARKS[S.park][1], t); }
  }
  /** One axis at one tick. */
  function follow(L, tr, t, K = tr ? channelOf(L.axis) : null) {
    const { sched, last } = L, src = tr && K?.length ? tr.src ?? '' : null;
    // a setting changed: until the cut, and for the stop of a pause, the lane stays on the line it is on
    const pausing = !!last?.playing && !tr?.playing, waits = L.cut && !!last && (pausing || t - L.cutAt < CUT_EVERY);
    if (!waits) { sched.configure(config(L.axis)); center(L); }
    if (last && (src === null || src !== last.src || K !== last.K)) {   // a cut: see the header
      if (src !== last.src) L.waitPause = true;
      if (src === null || L.waitPause || !tr.playing) stopLast(L, t);
      sched.reset(); sched.configure(config(L.axis)); center(L);
      if (L.turns) L.turn = null;
      L.last = null;
      L.cut = L.turns = false;
      L.home = src === null && L !== main;
    } else if (L.cut && !waits) {
      if (last?.playing) { L.cutAt = t; sched.reset(); }
      if (L.turns) { if (last?.playing) turnFrom(L, tr.mediaMs + lead(L, tr.rate || 1), tr.rate || 1); else L.turn = null; }
      L.cut = L.turns = false;
      gains++; if (L === main) changed();
    }
    if (src === null) {
      if (L.home && tr?.playing) { L.home = L.waitPause = false; glide(L, L.axis === 'vibrate' ? 0 : 0.5, t, 'home'); }   // the video plays on without it
      return;
    }
    L.home = false;
    if (L.waitPause) { if (tr.playing) return; L.waitPause = false; }
    const rate = tr.rate || 1, l = L.last, sc = waits && l ? l.script : script(L, K, rate);
    if (l?.playing && l.rate !== rate) {
      const u = tr.mediaMs + lead(L, l.rate), by = rate / l.rate;
      L.turn = paced(L.turn, u, by); L.soft = paced(L.soft, u, by);
      if (L.sent !== 'span') L.cut = true;   // the way to the script was timed for the old one
    }
    let begins = false;
    if (tr.playing) {
      const by = l?.playing ? tr.mediaMs - (l.mediaMs + (t - l.t) * l.rate) : Infinity;
      if (Math.abs(by) > SEEK_TOL_MS) {   // a start or a jump
        if (l?.playing && tr.loop && Math.abs(tr.mediaMs - tr.loop.t0) < 1000) { for (const T of [L.turn, L.soft]) if (T) { T.a += by; T.b += by; } gains++; }   // the loop goes round: the same motion goes on
        else begins = begin(L);
      }
    }
    sched.tick(t, { script: sc, playing: tr.playing, rate, mediaMs: tr.mediaMs, loop: tr.loop });
    if (begins) grow(L, sc, tr.mediaMs + lead(L, rate) + sched.last.durMs * rate, rate);
    L.last = { src, K, script: sc, playing: tr.playing, rate, mediaMs: tr.mediaMs, t };
  }

  const D = {
    tick,
    get state() { return { ...S, bridges: usable }; },
    /** What the device will do with the channel K at `rate`: {pts, want: [[video ms, 0..1 of its stroke]], strokes, cut}. pts
     *  is each command as the scheduler sends it, inside the range and as far as the speed limit lets it get in its time;
     *  want is the same without the speed limit, and `cut` of the `strokes` fall short of it. Null with no device or script. */
    plan(K, rate = 1) {
      if (!K?.length || !device()) return null;
      const L = strokes() ? main : lanes.at(-1);
      if (L !== main && !(K = channelOf('vibrate'))?.length) return null;   // a device that only vibrates: its strength
      const c = config(L.axis), sc = script(L, K, rate), free = script(L, K, rate, true), key = [L.axis, c.lo, c.hi, c.invert, c.maxSpeed, S.intensity, S.center, gains].join();
      if (planned.sc === sc && planned.key === key) return planned.out;
      const out = { pts: [], want: [], strokes: -1, cut: 0 }; // n points, n - 1 strokes
      let was = null;
      for (const { at, pos } of sc) {
        const w = toDevice(pos, c), reach = was && c.maxSpeed > 0 ? ((c.maxSpeed / 1e5) * (at - was[0])) / rate : 1;
        const p = was ? Math.min(was[1] + reach, Math.max(was[1] - reach, w)) : w;
        out.pts.push((was = [at, p]));
      }
      let k = 0;
      for (const { at, pos, sub } of free) {
        const w = toDevice(pos, c);
        out.want.push([at, w]);
        if (sub) continue;
        while (k < out.pts.length - 1 && out.pts[k][0] < at) k++;
        out.strokes++; if (Math.abs(lineAt(out.pts, at, Math.max(0, out.pts[k][0] > at ? k - 1 : k)) - w) > 0.02) out.cut++;
      }
      Object.assign(planned, { sc, key, out });
      return out;
    },
    /** The channel K along the chosen curve, as it is drawn with no device playing: [[ms, 0..1]]. */
    curve(K, rate = 1) {
      const type = D.own() ? 'linear' : S.interp, fast = type === 'step' ? config().maxSpeed / rate : 0, key = `${type}|${fast}`;
      if (drawn.K !== K || drawn.key !== key) Object.assign(drawn, { K, key, out: K?.length ? shape(toScript(K), type, DRAW_MS, fast).map(({ at, pos }) => [at, pos / 100]) : [] });
      return drawn.out;
    },
    /** The picked device plans its own motion between points (the Capstan, a Valence hub), so it gets the points alone. */
    own: () => !!device() && plans(S.profileId),
    /** The intensity at video time t, %, on its way to another or growing in the soft start. */
    strength: (t) => gainAt(strokes() ? main : lanes.at(-1), t) * 100,
    /** Where an axis besides the stroke is told to be at video time t: 0..1 of its travel, null with nothing to play. */
    axisAt(axis, t) {
      const K = channelOf(axis), c = config(axis);
      if (!K?.length || !S.axes[axis].amount) return null;
      let a = 0, b = K.length;
      while (a < b) { const m = (a + b) >> 1; if (K[m][0] <= t) a = m + 1; else b = m; }
      const p = K[Math.max(0, a - 1)], q = K[Math.min(a, K.length - 1)];
      return toDevice(new Point(lanes.find((l) => l.axis === axis), { at: t, pos: (q[0] > p[0] ? p[1] + ((q[1] - p[1]) * (t - p[0])) / (q[0] - p[0]) : p[1]) / 10 }).pos, c);
    },
    /** retrying: by itself, after a connection that ended or did not start; what went wrong stays on screen meanwhile. */
    async connect(retrying = false) {
      if (S.status !== 'off') return;
      const B = usable.find((b) => b.id === S.kind);
      if (!B) return;
      if (!retrying) tries = 0;
      calm();
      S.status = 'starting'; if (!retrying) say(B.id === 'embedded' ? 'Starting the device server…' : `Connecting to ${B.id === 'intiface' ? `Intiface Central at ${S.url}` : B.id === 'valence' ? S.hub || 'the hub' : ['udp', 'ws'].includes(S.via) ? S.host : S.via || 'the device'}…`); changed();
      const b = B.make(S), me = ++calls;
      try {
        await b.start();
        if (me !== calls) { await b.shutdown?.().catch(() => {}); return; }   // disconnected meanwhile
        bridge = b;
        off = [b.onDevices(setDevices), b.onScanning((on) => { S.scanning = !!on; changed(); })];
        if (b.onClosed) off.push(b.onClosed((why) => { if (bridge !== b) return; halt(`Device playback is off: ${why}`); say(`${why} Connect again once it runs.`, true); drop(); retry(); changed(); }));
        S.status = 'on'; tries = 0; S.unwatched = !!b.unwatched?.();
        log(`Connected through ${B.name ?? B.id}.`);
        setDevices(await b.devices());
        say(S.devices[0]?.answered === false ? `${S.devices[0].name} did not say what it is. Test it before you play.` : '', S.devices[0]?.answered === false);
        if (!B.fixed) await D.scan(true);
      } catch (e) {
        if (me !== calls) return;
        drop();
        if (!retrying) say(e?.message || String(e), true);
        retry();
        await b.shutdown?.().catch(() => {});
      }
      changed();
    },
    async disconnect() {
      calm();
      if (S.status === 'off') { changed(); return; }
      calls++;
      log('Disconnected.');
      await D.stopAll(false, '');
      const b = bridge;
      drop();
      changed();
      await b?.shutdown().catch(() => {});
    },
    async scan(on = !S.scanning) {
      if (!bridge) return;
      try { await bridge.scan(on); S.scanning = on; } catch (e) { say(e?.message || String(e), true); }
      changed();
    },
    select(index) {
      const d = S.devices.find((x) => x.index === index);
      if (!d?.linear.length || index === S.deviceIndex) return;
      if (S.enabled || S.testing || S.beat != null) { D.stopAll(false, ''); }
      reset(true);
      use(d);
      kept.device = d.name; keep(); changed();
    },
    setEnabled(on) {
      if (on && !ready()) { say(S.status === 'on' ? 'Pick a device first.' : 'Connect first.', true); changed(); return; }
      if (!on) { D.stopAll(false, ''); return; }
      if (S.testing || S.beat != null) { endTest(); reset(true); }
      reset();
      for (const L of lanes) L.waitPause = false;
      kept.device = device().name; keep();   // the one to look for next time
      S.enabled = true; S.fresh = false; S.known = kept.device;
      count = { from: now(), sent: 0, answered: 0, took: 0, most: 0, late: 0, at: null };
      say(''); log(`Playback on: ${kept.device}, range ${S.range[0]} to ${S.range[1]}%, intensity ${S.intensity}%.`); changed();
    },
    /** Three slow moves around the middle of the range, to see that it is the right device and that it answers. */
    test() {
      if (S.enabled || S.testing || S.beat != null || !ready()) return;
      if (strokes()) slowly(TEST, TEST_MS); else slowly(BUZZ_TEST, BUZZ_MS);
    },
    /** A tap a second to set the offset by, the video paused; again, or off, ends it. */
    beat(on = S.beat == null) {
      if (!on) { if (S.beat == null) return; stopLast(main, now()); endTest(); reset(); changed(); return; }
      if (S.enabled || S.testing || S.beat != null || !ready() || !strokes()) return;
      pause();
      reset();
      S.beat = now(); say(''); changed();
    },
    /** The video that plays, by the key it is kept with: one with a range and an intensity of its own gets them. */
    video(key) { if ((key ?? '') === S.film) return; S.film = key ?? ''; ofVideo(); changed(); },
    /** This video gets a range and an intensity of its own, the ones set now; or goes back to the device's. */
    setOwn(on) {
      if (!S.film || !!on === S.own) return;
      if (on) { S.own = true; keep('range'); } else { const { [S.film]: _, ...rest } = kept.videos ?? {}; kept.videos = rest; ofVideo(); keep('auto'); }
      changed();
    },
    /** One slow move to an end or the middle of the range (a key of PARKS), while the video is not playing. */
    home(id) {
      const p = PARKS[id]?.[1];
      if (p == null || S.testing || S.beat != null || !ready() || !strokes() || (S.enabled && transport(now())?.playing)) return;
      if (S.enabled) { still = Infinity; glide(main, p, now()); } else slowly([[0, p, HOME_MS]], HOME_MS + 100);
    },
    /** Presets: what PRESET names, by a name of its own. One saved under a name that is there replaces it. */
    savePreset(name) {
      name = String(name).trim().slice(0, 40);
      if (!name) return;
      const p = { name, ...Object.fromEntries(PRESET.map((k) => [k, S[k]])) }, i = S.presets.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
      S.presets = i < 0 ? [...S.presets, p] : S.presets.with(i, p);
      keep(); changed();
    },
    usePreset(name) { const p = S.presets.find((x) => x.name === name); if (p) for (const k of PRESET) if (p[k] !== undefined) D.set(k, p[k]); },
    dropPreset(name) { S.presets = S.presets.filter((x) => x.name !== name); keep(); changed(); },
    /** The window lost the focus: pause, when that is chosen. */
    blurred() { if (S.enabled && S.blurPause) pause();
    },
    /** Stop every device, from anywhere: playback off, the video paused (pausePlayer), a stop move, then stop all. */
    async stopAll(pausePlayer = true, note = 'Stopped. Device playback is off.') {
      if (pausePlayer) pause();
      if ((S.enabled || S.beat != null) && ready() && !(tickAt !== null && now() - tickAt > LATE_MS)) for (const L of lanes) stopLast(L, now());   // late: see the header
      endTest();
      reset();
      S.enabled = false;
      counted();
      if (note) say(note);
      changed();
      await bridge?.stopAll().catch(() => {});
    },
    set(k, v) {
      const was = S.intensity;
      if (['kind', 'url', 'via', 'host', 'hub'].includes(k)) { if (S.status !== 'off') return; calm(); const x = String(v).trim(); S[k] = !x ? { url: INTIFACE_URL, host: 'tcode.local:8000' }[k] ?? '' : k === 'url' ? (/^\w+:\/\//.test(x) ? x : `ws://${x}`) : k === 'host' || k === 'hub' ? x.replace(/^\w+:\/\//, '') : x; }
      else if (k === 'profileId') S.profileId = getProfile(v).id;
      else if (k === 'offsetMs') { if (!Number.isFinite(+v)) return; S.offsetMs = clamp(Math.round(+v), -OFFSET_MAX, OFFSET_MAX); }
      else if (k === 'range') { if (!Array.isArray(v) || !v.every((x) => Number.isFinite(+x))) return; const lo = clamp(Math.round(+v[0]), 0, 95); S.range = [lo, clamp(Math.round(+v[1]), lo + 5, 100)]; }
      else if (k === 'stretch' || k === 'center') { if (!Number.isFinite(+v)) return; S[k] = clamp(Math.round(+v), 0, 100); }
      else if (k === 'intensity') { if (!Number.isFinite(+v)) return; S.intensity = clamp(Math.round(+v), 0, INTENSITY_MAX); if (S.intensity === was) return; for (const L of lanes) turn(L, was); gains++; }
      else if (k === 'soft') { if (!Number.isFinite(+v)) return; S.soft = clamp(Math.round(+v * 2) / 2, 0, SOFT_MAX); }
      else if (k === 'over' && Object.hasOwn(OVER, v)) S.over = v;
      else if ((k === 'strokes' && Object.hasOwn(STROKES, v)) || (k === 'gaps' && Object.hasOwn(GAPS, v))) S[k] = v;
      else if (k === 'speed') { if (!Number.isFinite(+v)) return; S.speed = !+v || +v >= speedTop(S.profileId) ? 0 : Math.max(SPEED_MIN, Math.round(+v)); }
      else if ((k === 'interp' && Object.hasOwn(INTERP, v)) || (k === 'park' && Object.hasOwn(PARKS, v))) S[k] = v;
      else if (Object.hasOwn(S.axes, k)) S.axes = { ...S.axes, [k]: axisOf({ ...S.axes[k], ...v }) };   // {amount, invert, fill}, any of them
      else if (k === 'invert' || k === 'auto' || k === 'blurPause') { S[k] = !!v; if (k === 'auto') calm(); }
      else return;
      if (S.enabled && ['profileId', 'range', 'center', 'invert', 'speed', 'interp', 'stretch', 'strokes', 'gaps', 'over'].includes(k)) { still = null; for (const L of lanes) L.cut = true; }   // a cut: see the header
      const L = S.enabled && lanes.find((x) => x !== main && x.axis === k);
      if (L && S.axes[k].amount) L.cut = true;   // at 0 the next tick glides it home
      for (const x of lanes) if (!x.last?.playing) center(x);
      keep(k); changed();
    },
    /** [ and ]: the device 10 ms earlier (-1) or later (+1). */
    nudge(dir) {
      D.set('offsetMs', S.offsetMs + dir * OFFSET_STEP);
      if (!S.warn) { say(`Device offset ${S.offsetMs > 0 ? '+' : ''}${S.offsetMs} ms`); changed(); }   // a warning stays until it is dealt with
    },
    /** The intensity a step up (1) or down (-1). */
    harder(dir) { D.set('intensity', S.intensity + dir * INTENSITY_STEP); },
    /** The page is going (a dev reload): every device stopped, the bridge closed, the timer gone. */
    destroy() {
      const b = bridge;
      calm();
      D.stopAll(false, '');
      drop();
      b?.shutdown().catch(() => {});
    },
  };
  /** Tries to connect again, when that is chosen. */
  function retry() {
    if (!S.auto || tries >= RETRY.length) return;
    S.retry = RETRY[tries++];
    again = later(() => { again = null; S.retry = 0; D.connect(true); }, S.retry * 1000);
  }
  function calm() { clearTimeout(again); again = null; S.retry = 0; }
  function drop() {
    for (const f of off) f();
    off = [];
    bridge = null;
    S.status = 'off'; S.scanning = false; S.devices = []; S.deviceIndex = null; S.enabled = S.fresh = false; endTest(); counted();
    reset(true);
    for (const L of lanes) L.waitPause = false;
    runTicker();
  }
  return D;
}
