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
//   new spot; then the scheduler starts over, so the next play is the usual move from where the device is, 300 ms (1 s
//   from an unknown position).
// - A new source (another video, another Stash transcode after a strip seek) waits until the player has been seen paused
//   once, since a <video> changing its src keeps playing the old frames for a moment while its time and paused flag change.
// - A new script while playing (B, a control changed) goes straight to that 300 ms move.
// - Paused, nothing is sent: a seek, a frame step or an open while paused never moves the device ('playback.scrub' off).
//   The one exception is chosen: 'After a pause' (park) moves the stroke to one end or the middle, once, PARK_AFTER ms later.
// - An axis whose script ends or is taken away glides back to its middle. A vibration stops when the video does.
//
// Safety:
// - Nothing is sent until the bridge is connected, a device with a position axis is picked AND playback to it is turned
//   on. Connected and on are never kept between launches.
// - Every position is clamped to 0..1 (scheduler.js toDevice) and to the device's step range (bridge.js toSteps).
// - A change of range, direction, speed limit or profile while it plays is a cut too: the usual 300 ms move to the new spot.
// - The test (test()) is three slow moves around the middle of the range, only while playback is off.
// - A device that leaves or refuses a command turns playback off and says so; the position is then unknown, so the next
//   start is a slow first move (>= 1 s).
// - stopAll() (Shift+Esc, Pause) works whatever the state: playback off, the video paused, a stop move, then the bridge's
//   stop all, which holds a stroker where it is. Closing the window stops every device too (paw-buttplug's hook on the
//   window labelled main).
import { createScheduler, toDevice } from '../../packages/device/scheduler.js';
import { configFor } from '../../packages/device/config.js';
import { tauriBridge, toSteps } from '../../packages/device/bridge.js';
import { BUILTIN_PROFILES, getProfile, effectiveMaxSpeed, limitsMode } from '../../packages/device/profiles.js';
import { feedStepMs, TICK_MS as GATE_MS } from '../../packages/device/feed.js';
import { intifaceBridge, INTIFACE_URL } from './intiface.js';
import { tcodeBridge, AXES } from './tcode.js';
import { valenceBridge } from './valence.js';
import { GAPS, INTERP, STROKES, reshape, shape, wander } from './interp.js';
import { desktop, android, stashFetch } from './desktop.js';

export { BUILTIN_PROFILES as PROFILES, INTIFACE_URL };
export const TICK_MS = 5, IDLE_TICK_MS = 100, OFFSET_STEP = 10, OFFSET_MAX = 500, SPEED_MIN = 40, DRAW_MS = 40;
/** What fills an axis the script has nothing for: id: [name, what it does]. */
export const FILLS = { none: ['Still', 'Stays where it is'], follow: ['Follow', 'Moves with the stroke'], wander: ['Drift', 'Drifts slowly around its middle'] };
/** Where the stroke goes when the video has been paused for PARK_AFTER ms: id: [name, place in the range 0..1 or null]. */
export const PARKS = { stay: ['Stay there', null], top: ['Go to the top', 1], middle: ['Go to the middle', 0.5], bottom: ['Go to the bottom', 0] };
export const PARK_AFTER = 3000, GLIDE_MS = 2000;
/** A profile that plans its own motion takes the script's points as they are. */
export const plans = (id) => limitsMode(getProfile(id)) === 'planner';
/** The test: [ms from its start, place in the range 0..1, ms the move takes]. From an unknown position the first is at
 *  most 60 % of the stroke in 2.5 s. */
export const TEST = [[0, 0.4, 2500], [2600, 0.6, 1200], [3900, 0.4, 1200]], TEST_MS = 5100;
/** Home: one slow move, from an unknown position no faster than the test's first. */
export const HOME_MS = 4500;
/** What a preset keeps, and the ones every device starts with. */
export const PRESET = ['range', 'speed', 'stretch', 'strokes', 'gaps'];
export const PRESETS = [{ name: 'Gentle', range: [25, 75], speed: 150, stretch: 0, strokes: 'all', gaps: 'none' }, { name: 'As scripted', range: [0, 100], speed: 0, stretch: 0, strokes: 'all', gaps: 'none' }];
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

/**
 * transport(now) -> {src, playing, rate, mediaMs} from the one clock, src naming what plays (a new src is a new source), or
 * null with nothing playing; channel(name) -> that channel's keyframes [[ms, 0..1000]] or null ('stroke', and an axis of AXES); pause() pauses the video (stop all). onChange(state) after every change.
 * bridges, store, ticker and now are for tests.
 */
export function devicePlayer({ transport, channel, pause = () => {}, onChange = () => {}, bridges = BRIDGES, store = localStore(), ticker = every, now = () => performance.now() }) {
  const kept = store.get();
  /** What is kept for a device by its name: profile, range, direction, speed limit (0: the profile's) and offset. */
  function tuning(name) {
    const k = kept.per ? kept.per[name] ?? kept.per[''] ?? {} : kept;   // '' : set with no device yet; kept itself: from before there was one per device
    return {
      profileId: getProfile(k.profileId ?? profileFor(name ?? '')).id,
      offsetMs: clamp(Math.round(+k.offsetMs || 0), -OFFSET_MAX, OFFSET_MAX),
      range: Array.isArray(k.range) ? [clamp(+k.range[0] || 0, 0, 95), clamp(+k.range[1] || 100, 5, 100)] : [0, 100],
      invert: !!k.invert,
      speed: k.speed > 0 ? Math.max(SPEED_MIN, +k.speed) : 0,
      park: Object.hasOwn(PARKS, k.park ?? '') ? k.park : 'stay',
      stretch: clamp(Math.round(+k.stretch || 0), 0, 100),
      strokes: Object.hasOwn(STROKES, k.strokes ?? '') ? k.strokes : 'all',
      gaps: Object.hasOwn(GAPS, k.gaps ?? '') ? k.gaps : 'none',
      axes: Object.fromEntries(AXES.slice(1).map(([, a]) => [a, axisOf(k.axes?.[a])])),
    };
  }
  /** An axis' own settings: amount (% of its travel, around its middle; 0 is off), its direction, what fills it. */
  function axisOf(a = {}) { return { amount: Number.isFinite(a.amount) ? clamp(Math.round(a.amount), 0, 100) : 100, invert: !!a.invert, fill: Object.hasOwn(FILLS, a.fill ?? '') ? a.fill : 'none' }; }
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
    note: '',        // the last thing that happened, in words
    warn: false,     // the note is a problem: playback went off, a connect failed
  };
  let bridge = null, off = [], stopTicker = null, tickMs = 0, test = null, still = null;   // still: when the pause began, Infinity once parked
  /** One axis: last is what it saw at the last tick; waitPause: a new source, not yet seen paused;
   *  home: its script went away while it was off its middle. */
  const lane = (axis) => { const L = { axis, last: null, waitPause: false, home: false, feed: { K: null, key: '', out: null } }; L.sched = createScheduler({ send: (c) => send(axis, c) }); return L; };
  const lanes = AXES.map(([, axis]) => lane(axis)), main = lanes[0];
  const reset = (forget = false) => { for (const L of lanes) { L.sched.reset(forget); L.last = null; } still = null; };
  const drawn = { K: null, key: '', out: [] };
  const planned = { sc: null, key: '', out: null }, filled = { of: null, out: null };
  const outputOf = (d, axis) => d?.linear.find((l) => (l.axis ?? 'stroke') === axis);

  const changed = () => { runTicker(); onChange({ ...S, bridges: usable }); };
  /** 5 ms while Play on is ticked, 100 ms while connected (a bridge's ping), none otherwise. */
  function runTicker() {
    const want = S.enabled ? TICK_MS : S.testing || (S.status === 'on' && bridge?.tick) ? IDLE_TICK_MS : 0;
    if (want === tickMs) return;
    stopTicker?.(); stopTicker = null; tickMs = want;
    if (want) stopTicker = ticker(want, () => tick());
  }
  function keep(k) {
    kept.interp = S.interp;
    const name = device()?.name ?? kept.device ?? '';
    if (k !== 'interp') kept.per = { ...kept.per, [name]: { profileId: S.profileId, offsetMs: S.offsetMs, range: S.range, invert: S.invert, speed: S.speed, park: S.park, stretch: S.stretch, strokes: S.strokes, gaps: S.gaps, axes: S.axes } };
    store.set({ kind: S.kind, url: S.url, via: S.via, host: S.host, hub: S.hub, auto: S.auto, blurPause: S.blurPause, interp: S.interp, presets: S.presets, device: kept.device, per: kept.per });
  }
  const say = (note, warn = false) => { S.note = note; S.warn = warn; };
  const device = () => S.devices.find((d) => d.index === S.deviceIndex) || null;
  const ready = () => S.status === 'on' && !!device()?.linear.length;
  const profile = () => getProfile(S.profileId);
  // paused, nothing follows the playhead: 'playback.scrub' off
  const settings = { get: (k, d) => ({ 'playback.offsetMs': S.offsetMs, 'playback.range': S.range, 'playback.invert': S.invert, 'playback.scrub': false })[k] ?? d };

  /** The profile's limits, and the person's own speed limit under them. An axis besides the stroke has its amount for a range. */
  function config(axis = 'stroke') {
    const d = device(), c = configFor(settings, profile(), d);   // a planner profile (the Capstan) gets no speed clamp of its own
    if (S.speed) c.maxSpeed = c.maxSpeed ? Math.min(c.maxSpeed, S.speed) : S.speed;
    if (d?.step_ms) c.minIntervalMs = d.step_ms;   // the connection says how often it takes a move
    c.latencyMs += d?.lead_ms || 0;
    if (axis === 'stroke') return c;
    const { amount, invert } = S.axes[axis];
    return axis === 'vibrate' ? { ...c, lo: 0, hi: amount, invert: false, maxSpeed: 0 } : { ...c, lo: 50 - amount / 2, hi: 50 + amount / 2, invert };
  }

  function script(L, K, rate) {
    const p = profile(), d = device(), step = d?.step_ms ? Math.ceil((d.step_ms + GATE_MS) * Math.max(1, rate)) : feedStepMs(p, d?.gap_ms || 0, rate);
    const type = plans(p.id) ? 'linear' : S.interp, fast = type === 'step' ? config(L.axis).maxSpeed : 0, key = [type, step, fast, ...(L === main ? [S.stretch, S.strokes, S.gaps] : [])].join('|');
    if (L.feed.K !== K || L.feed.key !== key) L.feed = { K, key, out: shape(L === main ? reshape(toScript(K), S) : toScript(K), type, step, fast / rate) };   // a planner profile gets the points as they are
    return L.feed.out;
  }
  /** What an axis plays: its channel, or what fills it when the script has none. */
  function channelOf(axis) {
    if (axis === 'stroke') return channel(axis);
    const { amount, fill } = S.axes[axis], K = amount ? channel(axis) : null;
    if (K?.length || !amount || fill === 'none') return K;
    const stroke = channel('stroke');
    if (fill === 'follow') return stroke;
    if (filled.of !== stroke) { filled.of = stroke; filled.out = wander(stroke); }
    return filled.out;
  }
  function send(axis, { pos, durMs, endVel, why }) {
    const d = device(), lin = outputOf(d, axis);
    if (!(S.enabled || S.testing) || !ready() || !lin) return;
    const { position, ms } = axis === 'vibrate' && why === 'stop' ? toSteps(lin, 0, 100) : toSteps(lin, pos, durMs);
    bridge.linear(d.index, lin.feature, position, ms, endVel).catch((e) => {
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
  const endTest = () => { S.testing = false; test = null; };
  /** Playback off and the position forgotten, so the next start is a slow first move. */
  function halt(note) {
    if (S.enabled) say(note, true);
    S.enabled = false;
    reset(true);
  }
  function setDevices(list) {
    const was = device();
    S.devices = Array.isArray(list) ? list : [];
    if (was && !device()) {
      S.deviceIndex = null;
      if (S.testing) { endTest(); say(`${was.name} is gone. It was switched off, went out of range, or another app took it.`, true); }
      halt(`Device playback is off: ${was.name} is gone. It was switched off, went out of range, or another app took it. Scan to find it again.`);
    }
    if (S.deviceIndex == null) {   // the device picked last, else the first with a position axis
      const d = S.devices.find((x) => x.linear.length && x.name === kept.device) || S.devices.find((x) => x.linear.length);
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
    Object.assign(S, tuning(d.name), !kept.per?.[d.name] && d.profile && { profileId: d.profile });   // a connection that knows its device says which profile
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
  /** One tick of the clock: what the scheduler sees, and what it sends. */
  function tick(t = now()) {
    bridge?.tick?.(t);
    if (S.testing) {
      test.from ??= t;
      const [lo, hi] = S.range;
      while (test.i < test.moves.length && t - test.from >= test.moves[test.i][0]) { const [, p, ms] = test.moves[test.i++]; send('stroke', { pos: (lo + p * (hi - lo)) / 100, durMs: ms }); }
      if (t - test.from >= test.ms) { endTest(); changed(); }
      return;
    }
    if (!S.enabled || !ready()) return;
    const tr = transport(t), d = device();
    for (const L of lanes) if (outputOf(d, L.axis)) follow(L, tr, t);
    if (!tr || tr.playing || !main.last) still = null;
    else if (S.park !== 'stay' && main.sched.last && t - (still ??= t) >= PARK_AFTER) { still = Infinity; glide(main, PARKS[S.park][1], t); }
  }
  /** One axis at one tick. */
  function follow(L, tr, t) {
    const { sched, last } = L, K = tr ? channelOf(L.axis) : null, src = tr && K?.length ? tr.src ?? '' : null;
    sched.configure(config(L.axis));
    if (last && (src === null || src !== last.src || K !== last.K)) {   // a cut: see the header
      if (src !== last.src) L.waitPause = true;
      if (src === null || L.waitPause || !tr.playing) stopLast(L, t);
      sched.reset();
      L.last = null;
      L.home = src === null && L !== main;
    }
    if (src === null) {
      if (L.home && tr?.playing) { L.home = L.waitPause = false; glide(L, L.axis === 'vibrate' ? 0 : 0.5, t, 'home'); }   // the video plays on without it
      return;
    }
    L.home = false;
    if (L.waitPause) { if (tr.playing) return; L.waitPause = false; }
    const rate = tr.rate || 1, sc = script(L, K, rate);
    sched.tick(t, { script: sc, playing: tr.playing, rate, mediaMs: tr.mediaMs });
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
      const c = config(), sc = script(main, K, rate), key = [c.lo, c.hi, c.invert, c.maxSpeed].join();
      if (planned.sc === sc && planned.key === key) return planned.out;
      const out = { pts: [], want: [], strokes: -1, cut: 0 }; // n points, n - 1 strokes
      let was = null;
      for (const { at, pos, sub } of sc) {
        const w = toDevice(pos, c), reach = was && c.maxSpeed > 0 ? ((c.maxSpeed / 1e5) * (at - was[0])) / rate : 1;
        const p = was ? Math.min(was[1] + reach, Math.max(was[1] - reach, w)) : w;
        out.pts.push((was = [at, p])); out.want.push([at, w]);
        if (!sub) { out.strokes++; if (Math.abs(p - w) > 0.02) out.cut++; }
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
    /** Where an axis besides the stroke is told to be at video time t: 0..1 of its travel, null with nothing to play. */
    axisAt(axis, t) {
      const K = channelOf(axis), c = config(axis);
      if (!K?.length || !S.axes[axis].amount) return null;
      let a = 0, b = K.length;
      while (a < b) { const m = (a + b) >> 1; if (K[m][0] <= t) a = m + 1; else b = m; }
      const p = K[Math.max(0, a - 1)], q = K[Math.min(a, K.length - 1)];
      return toDevice((q[0] > p[0] ? p[1] + ((q[1] - p[1]) * (t - p[0])) / (q[0] - p[0]) : p[1]) / 10, c);
    },
    async connect() {
      if (S.status !== 'off') return;
      const B = usable.find((b) => b.id === S.kind);
      if (!B) return;
      S.status = 'starting'; say(B.id === 'embedded' ? 'Starting the device server…' : `Connecting to ${B.id === 'intiface' ? `Intiface Central at ${S.url}` : B.id === 'valence' ? S.hub || 'the hub' : ['udp', 'ws'].includes(S.via) ? S.host : S.via || 'the device'}…`); changed();
      const b = B.make(S);
      try {
        await b.start();
        bridge = b;
        off = [b.onDevices(setDevices), b.onScanning((on) => { S.scanning = !!on; changed(); })];
        if (b.onClosed) off.push(b.onClosed((why) => { if (bridge !== b) return; halt(`Device playback is off: ${why}`); say(`${why} Connect again once it runs.`, true); drop(); changed(); }));
        S.status = 'on';
        setDevices(await b.devices());
        say(S.devices[0]?.answered === false ? `${S.devices[0].name} did not say what it is. Test it before you play.` : '', S.devices[0]?.answered === false);
        if (!B.fixed) await D.scan(true);
      } catch (e) {
        drop();
        say(e?.message || String(e), true);
        await b.shutdown?.().catch(() => {});
      }
      changed();
    },
    async disconnect() {
      if (S.status === 'off') return;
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
      if (S.enabled || S.testing) { D.stopAll(false, ''); }
      reset(true);
      use(d);
      kept.device = d.name; keep(); changed();
    },
    setEnabled(on) {
      if (on && !ready()) { say(S.status === 'on' ? 'Pick a device with a position axis first.' : 'Connect first.', true); changed(); return; }
      if (!on) { D.stopAll(false, ''); return; }
      if (S.testing) { endTest(); reset(true); }
      reset();
      for (const L of lanes) L.waitPause = false;
      kept.device = device().name; keep();   // the one to look for next time
      S.enabled = true; say(''); changed();
    },
    /** Three slow moves around the middle of the range, to see that it is the right device and that it answers. */
    test() {
      if (S.enabled || S.testing || !ready()) return;
      slowly(TEST, TEST_MS);
    },
    /** One slow move to an end or the middle of the range (a key of PARKS), while the video is not playing. */
    home(id) {
      const p = PARKS[id]?.[1];
      if (p == null || S.testing || !ready() || (S.enabled && transport(now())?.playing)) return;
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
      if (S.enabled && ready()) for (const L of lanes) stopLast(L, now());
      reset();
      endTest();
      S.enabled = false;
      if (note) say(note);
      changed();
      await bridge?.stopAll().catch(() => {});
    },
    set(k, v) {
      if (['kind', 'url', 'via', 'host', 'hub'].includes(k)) { if (S.status !== 'off') return; S[k] = String(v).trim() || { url: INTIFACE_URL, host: 'tcode.local:8000' }[k] || ''; }
      else if (k === 'profileId') S.profileId = getProfile(v).id;
      else if (k === 'offsetMs') { if (!Number.isFinite(+v)) return; S.offsetMs = clamp(Math.round(+v), -OFFSET_MAX, OFFSET_MAX); }
      else if (k === 'range') { if (!Array.isArray(v) || !v.every((x) => Number.isFinite(+x))) return; const lo = clamp(Math.round(+v[0]), 0, 95); S.range = [lo, clamp(Math.round(+v[1]), lo + 5, 100)]; }
      else if (k === 'stretch') { if (!Number.isFinite(+v)) return; S.stretch = clamp(Math.round(+v), 0, 100); }
      else if ((k === 'strokes' && Object.hasOwn(STROKES, v)) || (k === 'gaps' && Object.hasOwn(GAPS, v))) S[k] = v;
      else if (k === 'speed') { if (!Number.isFinite(+v)) return; S.speed = !+v || +v >= speedTop(S.profileId) ? 0 : Math.max(SPEED_MIN, Math.round(+v)); }
      else if ((k === 'interp' && Object.hasOwn(INTERP, v)) || (k === 'park' && Object.hasOwn(PARKS, v))) S[k] = v;
      else if (Object.hasOwn(S.axes, k)) S.axes = { ...S.axes, [k]: axisOf({ ...S.axes[k], ...v }) };   // {amount, invert, fill}, any of them
      else if (k === 'invert' || k === 'auto' || k === 'blurPause') S[k] = !!v;
      else return;
      if (S.enabled && ['profileId', 'range', 'invert', 'speed', 'interp', 'stretch', 'strokes', 'gaps'].includes(k)) reset();   // a cut: see the header
      const L = S.enabled && lanes.find((x) => x !== main && x.axis === k);
      if (L && S.axes[k].amount) { L.sched.reset(); L.last = null; }   // at 0 the next tick glides it home
      keep(k); changed();
    },
    /** [ and ]: the device 10 ms earlier (-1) or later (+1). */
    nudge(dir) {
      D.set('offsetMs', S.offsetMs + dir * OFFSET_STEP);
      if (!S.warn) { say(`Device offset ${S.offsetMs > 0 ? '+' : ''}${S.offsetMs} ms`); changed(); }   // a warning stays until it is dealt with
    },
    /** The page is going (a dev reload): every device stopped, the bridge closed, the timer gone. */
    destroy() {
      const b = bridge;
      D.stopAll(false, '');
      drop();
      b?.shutdown().catch(() => {});
    },
  };
  function drop() {
    for (const f of off) f();
    off = [];
    bridge = null;
    S.status = 'off'; S.scanning = false; S.devices = []; S.deviceIndex = null; S.enabled = false; endTest();
    reset(true);
    for (const L of lanes) L.waitPause = false;
    runTicker();
  }
  return D;
}
