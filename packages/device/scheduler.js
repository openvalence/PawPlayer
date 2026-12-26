// scheduler.js -- the active script to timed device commands, following the video transport. Pure: no Svelte,
// no app, no I/O; test/playback-scheduler.test.mjs drives it with a fake clock.
//
// Ported from Phosphor's funscript player (plugins/factory/funscript-player/scheduler.js), re-cut for buttplug's
// LinearCmd, which executes on arrival (no timestamped queue on the device side):
// - Span k (knot k-1 -> k) is ONE command: position pos[k], duration the span's wall time. It goes out when the
//   device should start it, `lead` ms early: lead = profile latency - user offset (offset: + = machine later,
//   Phosphor's T.offsetMs sign). In script time the device starts what we send now at u = media + lead * rate.
// - A command sent late (timer jitter, a rate limit) still arrives on time: its duration is what is left until
//   its knot. A knot already behind u is skipped, never sent.
// - Sub-steps (paw-fdryc, points tagged sub: true: a hard device's PCHIP curve cut at its command interval) give way to
//   knots: a knot behind u next to sub-steps is still sent (late, so short), and when sending the next sub-step now would
//   hold the knot after it back past its time (minIntervalMs), the knot goes instead. A script without sub-steps (the
//   raw points, the Capstan) is scheduled exactly as before.
// - Play start and seek (paw-wjpsx): one transition segment that meets the script at the first moment EASE_SPEED (or the
//   cap, when lower) can reach it, TRANSITION_MS at least; then the next span joins at its end, so no jump. A loop going
//   round is no seek: its transition is TRANSITION_MS, under the cap, as part of the motion.
// - Unknown position (nothing sent yet, reset(true)): the device may be anywhere, [0, 1], until a command runs to its
//   end; inside that first move it is somewhere along it (span()). Every command sent blind is limited against the
//   worst case in that range: stretched to SLOW_MS at least from fully unknown, and to the time EASE_SPEED needs from the
//   far end; a span keeps its timing and has its target pulled in when that is enough.
// - Pause, or no script any more: one stop segment along the span that runs (never the script's line, which may be another by
//   then) for min(STOP_MS, what is left of it), ending at rest (Phosphor's stop()); outside a span (inside a transition) it stops where it is, or crawls when that is unknown. Paused seeks (scrub) follow the playhead at most
//   every scrubMs, at a limited speed: EASE_SPEED for the first one, a jump or another script, until that move has run to
//   its end; for SETTLE_MS after the stop the clock snapping back to the frame on screen is not a seek.
// - Edits: the script is read every tick; a new script re-finds the next knot by time, so the next command is
//   the edited one; a line more than SWAP_TOL away where the device is going (also by a change of Range or Invert) is met as after a seek. Rate changes need nothing: every duration is computed at the rate in force.
// - Mapping (Phosphor's applyT): device = lo + (invert ? 1 - n : n) * (hi - lo), n = pos / 100. pos 0 = deepest
//   = device 0, as Phosphor and buttplug strokers. Everything leaves through out(): clamped to [0, 1], never NaN.
// - Limits: each command's travel is clamped to maxSpeed (units/s = % of the device's stroke per s; the target is
//   pulled in, the timing kept) and commands are spaced minIntervalMs apart. A Valence hub plans and limits by itself:
//   maxSpeed 0 = no clamp; the caller passes it so.
// - endVel (device units/s, for a planner sink such as Valence segments; buttplug ignores it): a span ends on the
//   script's PCHIP tangent at its knot (knotVel, SPEC §9.6's Fritsch-Butland angle), 0 at a reversal, a hold edge,
//   the last knot; a knot before a long span keeps its tangent (Nucleus val-t1y8). Every other command (transition,
//   stop, scrub, a clamped span) ends at 0.

import { posAt } from './script.js';

export const TRANSITION_MS = 300, SLOW_MS = 1000, STOP_MS = 200, SEEK_TOL_MS = 250, MIN_DUR_MS = 10;
export const SCRUB_MS = 100, SCRUB_SPEED = 150;   // paused follow: one command per 100 ms, 150 units/s at most
export const EASE_SPEED = 40;   // units/s of a move that starts motion (switched on, play, a seek): a full stroke takes 2.5 s
const EASE_STEP_MS = 50;
const SWAP_TOL = 1 / 3;   // of the stroke: a script that changes by more where the device goes is met with an eased move
const CREEP_MS = 60000;   // a stop with the position unknown, as the embedded server's (buttplug/src/lib.rs CREEP_MS)
export const SETTLE_MS = 300;   // after a pause the player's clock settles on the presented frame: not a scrub

export const DEFAULT_CONFIG = Object.freeze({ offsetMs: 0, latencyMs: 0, lo: 0, hi: 100, invert: false, maxSpeed: 0, minIntervalMs: 0, scrub: true });

const GATE_MARGIN_MS = 10;   // two playback timer ticks
/** A real knot among sub-steps (paw-fdryc): never skipped. */
const fedKnot = (sc, k) => !sc[k].sub && (!!sc[k - 1]?.sub || !!sc[k + 1]?.sub);
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** Script pos 0..100 -> device 0..1 under {lo, hi (percent), invert}. */
export function toDevice(pos, c = DEFAULT_CONFIG) {
  const n = clamp01(pos / 100), lo = clamp01(c.lo / 100), hi = clamp01(c.hi / 100);
  return clamp01(lo + (c.invert ? 1 - n : n) * (hi - lo));
}

/** End velocity at knot k (device units per wall second, see the header); 0 = rest. */
export function knotVel(sc, k, rate = 1, c = DEFAULT_CONFIG) {
  if (!(k > 0 && k < sc.length - 1)) return 0;
  const h1 = sc[k].at - sc[k - 1].at, h2 = sc[k + 1].at - sc[k].at;
  if (!(h1 > 0 && h2 > 0)) return 0;
  const d1 = (sc[k].pos - sc[k - 1].pos) / h1, d2 = (sc[k + 1].pos - sc[k].pos) / h2;   // pos per script ms
  if (d1 * d2 <= 0) return 0;
  const w1 = 2 * h2 + h1, w2 = h2 + 2 * h1;
  const s = (w1 + w2) / (w1 / d1 + w2 / d2);
  const span = (clamp01(c.hi / 100) - clamp01(c.lo / 100)) * (c.invert ? -1 : 1);
  return (s * 1000 * rate / 100) * span;
}

/** First index with at > t (binary search); script.length when none. */
export function indexAfter(script, t) {
  let a = 0, b = script.length;
  while (a < b) { const m = (a + b) >> 1; if (script[m].at <= t) a = m + 1; else b = m; }
  return a;
}

/**
 * send({pos: 0..1, durMs, why: 'span'|'transition'|'stop'|'scrub', endVel}) does the I/O.
 * tick(now, {script, playing, rate, mediaMs, loop, back}) once per timer fire; mediaMs is the media time at `now`, loop the
 * {t0, t1} that plays round and round, if any; back (with playing false): the video plays backward, followed as a scrub, and
 * its end is a pause.
 */
export function createScheduler({ send }) {
  let c = { ...DEFAULT_CONFIG };
  let prev = null;          // last observation {now, mediaMs, rate, playing, back}
  let script = null;        // the script the cursor indexes
  let cursor = 0;           // next knot to command
  let nextAt = null;        // media ms where the next command starts (a transition's end, else the last knot)
  let lastSendAt = -Infinity, scrubAt = null, scrubOf = null, gentle = true, stoppedAt = -Infinity;
  let mapped = null;        // the config of the last command, once Range or Invert has changed after it
  let stay = false;         // paused: the playhead's next place is where it is already, not a scrub
  const s = { last: null, count: 0 };   // last: {pos, durMs, why, at (now)}

  function emit(now, pos, durMs, why, endVel = 0) {
    let p = clamp01(pos);
    let d = Math.max(MIN_DUR_MS, Math.round(durMs));
    const [lo, hi] = s.span(now), v = c.maxSpeed > 0 ? c.maxSpeed : 0;
    if (hi > lo) {   // blind (unknown, or inside the first move after): limit against the worst case in [lo, hi]
      const r = (v / 100) * (d / 1000);
      if (why === 'span' && s.last && (!v || hi - lo <= 2 * r)) { if (v) p = Math.min(lo + r, Math.max(hi - r, p)); }   // timing kept
      else d = Math.max(d, s.last ? 0 : SLOW_MS, msFor(p, lo, hi, easeSpeed()));
    } else if (v) {   // hard limit: pull the target in, keep the timing
      const reach = (v / 100) * (d / 1000);
      p = clamp01(Math.min(lo + reach, Math.max(lo - reach, p)));
    }
    if (p !== clamp01(pos)) endVel = 0;
    s.last = { pos: p, durMs: d, why, at: now, lo, hi };
    s.count++;
    mapped = null;
    lastSendAt = now;
    send({ pos: p, durMs: d, why, endVel });
  }
  const dev = (sc, t) => toDevice(posAt(sc, t), c);
  /** Stop where the device is; no telling where (inside a move from an unknown place): on to where it was going, at a crawl. */
  function hold(now) {
    const [lo, hi] = s.span(now);
    if (!s.last) return;
    if (hi - lo > 0.01) emit(now, s.last.pos, CREEP_MS, 'stop');
    else emit(now, (lo + hi) / 2, STOP_MS, 'stop');
  }
  /** Come to rest along the span that runs, whatever the script is by now (another one, an edited one, none); else hold. */
  function rest(now) {
    const L = s.last, left = L?.why === 'span' ? Math.min(STOP_MS, L.at + L.durMs - now) : 0;
    const [lo, hi] = s.span(now + left);
    if (left > 0 && hi - lo <= 0.01) emit(now, (lo + hi) / 2, left, 'stop');
    else hold(now);
  }

  const easeSpeed = () => (c.maxSpeed > 0 ? Math.min(EASE_SPEED, c.maxSpeed) : EASE_SPEED);
  /** ms a move to p takes at `speed` (units/s) from the far end of [lo, hi]. */
  const msFor = (p, lo, hi, speed) => Math.ceil((Math.max(Math.abs(p - lo), Math.abs(p - hi)) * 100 * 1000) / speed);

  function start(now, sc, u, rate, wrap) {
    const [lo, hi] = s.span(now);
    let tr = s.last ? TRANSITION_MS : SLOW_MS;
    if (!wrap || hi > lo) while (msFor(dev(sc, u + tr * rate), lo, hi, easeSpeed()) > tr) tr += EASE_STEP_MS;   // ends: a full stroke's time is enough for any target
    const end = u + tr * rate;
    emit(now, dev(sc, end), tr, 'transition');
    script = sc; cursor = indexAfter(sc, end); nextAt = end;
  }

  s.configure = (cfg) => {
    const old = c;
    c = { ...c, ...cfg };
    if (c.lo !== old.lo || c.hi !== old.hi || c.invert !== old.invert) mapped ??= old;
  };
  s.tick = (now, st) => {
    const sc = st.script, rate = st.rate > 0 ? st.rate : 1, m = st.mediaMs, here = sc?.length > 0 && Number.isFinite(m);
    const was = prev;
    prev = { now, mediaMs: m, rate, playing: !!st.playing, back: !!st.back && here };
    if (!st.playing || !here) {   // no script any more (the project closed, every point deleted) stops it as a pause does
      const L = s.last, ends = was?.back && !prev.back && L && now < L.at + L.durMs;   // reverse play stops in the middle of a move
      if ((was?.playing && script) || ends) {   // pause
        rest(now);
        scrubAt = m; scrubOf = sc; stoppedAt = now;
      } else if (here && stay) { scrubAt = m; scrubOf = null; }
      else if (now - stoppedAt < SETTLE_MS) scrubAt = m;
      else if (!here) { /* nothing to follow */ }
      else if (c.scrub && m !== scrubAt && now - lastSendAt >= SCRUB_MS) {
        const target = dev(sc, m), [lo, hi] = s.span(now);
        if (scrubAt == null || sc !== scrubOf || mapped || Math.abs(m - scrubAt) > SEEK_TOL_MS) gentle = true;
        else if (L && now >= L.at + L.durMs) gentle = false;
        const speed = gentle ? easeSpeed() : c.maxSpeed > 0 ? Math.min(SCRUB_SPEED, c.maxSpeed) : SCRUB_SPEED;
        emit(now, target, Math.max(SCRUB_MS, msFor(target, lo, hi, speed)), 'scrub');
        scrubAt = m; scrubOf = sc;
      }
      script = null; stay = !here;   // a script that appears later is no scrub
      return;
    }
    const u = m + (c.latencyMs - c.offsetMs) * rate;
    const jumped = !was?.playing || Math.abs(m - (was.mediaMs + (now - was.now) * was.rate)) > SEEK_TOL_MS;
    if (jumped || !script) {
      const l = st.loop, near = (a, b) => Math.abs(a - b) <= SEEK_TOL_MS;
      start(now, sc, u, rate, !!(l && script && was?.playing && near(m, l.t0) && near(was.mediaMs, l.t1)));
      return;
    }
    // Range or Invert changed under it: the same line may lie a stroke away now
    if (mapped && Math.abs(dev(script, nextAt) - toDevice(posAt(script, nextAt), mapped)) > SWAP_TOL) { start(now, sc, u, rate); return; }
    if (sc !== script) {
      // another script (a new track, a version): its line may be a stroke away from where the last command ends
      if (Math.abs(dev(sc, nextAt) - dev(script, nextAt)) > SWAP_TOL) { start(now, sc, u, rate); return; }
      script = sc; cursor = indexAfter(sc, Math.max(nextAt, u));   // an edit: next knot by time
    }
    // knots behind the device are never sent; a knot next to sub-steps is held (sent late) only up to one gate behind: after a
    // stall the device goes to the present, it does not replay the peaks the video has passed
    while (cursor < sc.length && sc[cursor].at <= u && !(fedKnot(sc, cursor) && u - sc[cursor].at <= (c.minIntervalMs + GATE_MARGIN_MS) * rate)) cursor++;
    if (cursor >= sc.length || nextAt > u) return;
    if (now - lastSendAt < c.minIntervalMs) return;
    let k = cursor;
    if (sc[k].sub) {   // a sub-step: skip to the knot after it when this one would hold that knot back past its time
      let r = k;
      while (r < sc.length && sc[r].sub) r++;
      if (r < sc.length && (sc[r].at - u) / rate < c.minIntervalMs + GATE_MARGIN_MS) k = r;
    }
    cursor = k + 1;
    emit(now, toDevice(sc[k].pos, c), (sc[k].at - u) / rate, 'span', knotVel(sc, k, rate, c));
    nextAt = sc[k].at;
  };
  /** Stop now, whatever runs: along the line when it was playing, else where it is. For an output with no stop of its own (a
   *  Valence hub); a toy gets the server's. */
  s.stop = (now, st) => {
    const n = s.count, scrub = c.scrub;
    c.scrub = false;
    s.tick(now, { ...st, playing: false });
    c.scrub = scrub;
    if (s.count === n && s.last && now < s.last.at + s.last.durMs + STOP_MS) hold(now);
  };
  /** Where the device can be at `now`, [lo, hi] (0..1): the last command's start range moved along it. [0, 1] before any
   *  command (or after reset(true)); one point once a command from a known position runs, or any command runs to its end. */
  s.span = (now) => {
    const L = s.last;
    if (!L) return [0, 1];
    const f = (now - L.at) / L.durMs;
    if (f >= 1) return [L.pos, L.pos];
    const g = Math.max(0, f);
    return [L.lo + (L.pos - L.lo) * g, L.hi + (L.pos - L.hi) * g];
  };
  /** The commanded position at `now` (0..1), interpolated along the last command: the live readout. null while the
   *  position is unknown (more than 1% of the stroke wide), as during the first move after it was forgotten. */
  s.posAt = (now) => {
    if (!s.last) return null;
    const [lo, hi] = s.span(now);
    return hi - lo > 0.01 ? null : (lo + hi) / 2;
  };
  /** Forget the transport (device lost, re-enabled): the next playing tick starts with a transition. Paused, the next tick goes
   *  to the playhead; still: only once the playhead moves. */
  s.reset = (forgetPos = false, still = false) => { stay = still; prev = null; script = null; nextAt = null; scrubAt = null; lastSendAt = -Infinity; stoppedAt = -Infinity; if (forgetPos) s.last = null; };
  return s;
}
