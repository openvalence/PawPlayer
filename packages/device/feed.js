// feed.js -- what a device is sent between a script's points: PCHIP by default, cut into sub-steps at the device's
// command interval (paw-fdryc). Split from Pawscript's src/lib/analyze/device-model.js, whose drawing half (deviceLimits,
// windowSlice, planSlice, modelKey) stays there and re-exports this file.
//
// How the established players do it (checked 2026-12-17):
// - MultiFunPlayer: interpolation per script, default PCHIP (ScriptViewModel.InterpolationType = Pchip), also Makima,
//   Linear, Step. Its PCHIP slope is the weighted harmonic mean of Fritsch-Carlson / Brodlie (Matlab pchip):
//   w1 = 2 h2 + h1, w2 = h2 + 2 h1, slope = (w1 + w2) / (w1 / d1 + w2 / d2), 0 at a reversal or a hold, 0 at the ends.
//   Streams interpolated values at a fixed rate: TCode serial / UDP every 10 ms (100 Hz); Buttplug every 50 ms
//   (16 .. 200 ms), each as a LinearCmd lasting the update interval. A "polled" mode sends one command per point.
//   https://github.com/Yoooi0/MultiFunPlayer (Common/Utils/MathUtils.cs PchipSlopes, OutputTarget/IUpdateContext.cs,
//   OutputTarget/ViewModels/ButtplugOutputTarget.cs)
// - XTPlayer / XTEngine (OSR2 / SR6): one TCode move per point with its interval (L0xxxIyyy); the firmware moves to
//   it over the interval. https://github.com/jcfain/XTEngine (src/lib/handler/funscripthandler.cpp)
// - OpenFunscripter: straight lines; an optional spline view uses uniform Catmull-Rom (glm::catmullRom), which can
//   overshoot. https://github.com/OpenFunscripter/OFS (OFS-lib/Funscript/FunscriptSpline.h)
// - ScriptPlayer: one command per point, linear (no interpolation option found in its source).
//   https://github.com/FredTungsten/ScriptPlayer
// - Buttplug / Intiface: LinearCmd (now HwPositionWithDuration) = "move to position over duration", run by the
//   device's own hardware; nothing in between is interpolated by Buttplug. https://buttplug.io/docs/spec/output
// - The Handy: HSSP uploads the script and the firmware plays it with its own latency compensation; HDSP is one
//   position + duration. ohdoki.notion.site, page "Handy Synced Stream Protocol (HSSP)"
// So: PCHIP (that Fritsch-Carlson harmonic-mean flavor, the one scheduler.js knotVel already uses) is the common
// smooth default; position + duration devices get the curve as sub-steps, one LinearCmd per step, at the device's
// command interval (its min interval, else MultiFunPlayer's Buttplug default of 50 ms, never under its 16 ms floor) plus a
// timer tick, times the rate over 1x. Linear = one command per point. The knots are always sent (scheduler.js).
// The Nucleus Capstan is not interpolated here: its Kinetic2 planner takes the raw points (limits 'planner').
import { limitsMode } from './profiles.js';
import { lowerBound } from './script.js';

export const MIN_STEP_MS = 16, DEFAULT_STEP_MS = 50;   // MultiFunPlayer's Buttplug floor and default update interval
export const TICK_MS = 5;   // the playback timer (playback.svelte.js): a step is cut at least one tick longer than the device's interval

/** 'kinetic' (a planner profile: raw points to its planner), else the profile's interpolation, 'pchip' by default. */
export const interpolationOf = (p) => (limitsMode(p) === 'planner' ? 'kinetic' : p?.interpolation === 'linear' ? 'linear' : 'pchip');
/** How often the device takes a command (ms): the profile's min interval (none: DEFAULT_STEP_MS) and the device's own gap, at least MIN_STEP_MS. */
export const commandStepMs = (p, gapMs = 0) => Math.max(MIN_STEP_MS, +p?.minIntervalMs || DEFAULT_STEP_MS, +gapMs || 0);
/** The script ms between two sub-steps at playback rate `rate`: the device's interval plus a timer tick in wall time, so the
 *  scheduler's minIntervalMs gate never holds a step back (a step held back lets the knot after it pass behind the device). */
export const feedStepMs = (p, gapMs = 0, rate = 1) => Math.ceil((commandStepMs(p, gapMs) + TICK_MS) * Math.max(1, rate));

/** PCHIP slopes (pos per ms) at every point (Fritsch-Carlson weighted harmonic mean; 0 at the ends, reversals, holds). */
export function pchipSlopes(s) {
  const n = s.length, m = new Float64Array(n);
  for (let k = 1; k < n - 1; k++) {
    const h1 = s[k].at - s[k - 1].at, h2 = s[k + 1].at - s[k].at;
    if (!(h1 > 0 && h2 > 0)) continue;
    const d1 = (s[k].pos - s[k - 1].pos) / h1, d2 = (s[k + 1].pos - s[k].pos) / h2;
    if (d1 * d2 <= 0) continue;
    const w1 = 2 * h2 + h1, w2 = h2 + 2 * h1;
    m[k] = (w1 + w2) / (w1 / d1 + w2 / d2);
  }
  return m;
}
const hermite = (p0, p1, m0, m1, h, u) => {
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * h * m1;
};
/** The PCHIP curve at media ms t (held past either end). */
export function pchipAt(s, t, m = pchipSlopes(s)) {
  const n = s.length;
  if (!n) return NaN;
  const i = lowerBound(s, t);
  if (i === 0) return s[0].pos;
  if (i === n) return s[n - 1].pos;
  const a = s[i - 1], b = s[i], h = b.at - a.at;
  return h > 0 ? hermite(a.pos, b.pos, m[i - 1], m[i], h, (t - a.at) / h) : b.pos;
}

/**
 * The points the device is sent: linear -> the script itself; pchip -> every span cut into pieces of at least stepMs
 * on the PCHIP curve (the knots kept, so peaks are exact; whole ms; a sub-step is tagged sub: true, which the scheduler may
 * drop, never a knot). PCHIP never leaves the range of its two knots.
 */
export function commandScript(s, interp, stepMs) {
  if (interp !== 'pchip' || s.length < 3) return s;
  const m = pchipSlopes(s), out = [s[0]];
  for (let k = 1; k < s.length; k++) {
    const a = s[k - 1], b = s[k], h = b.at - a.at, n = Math.floor(h / stepMs);
    if (n >= 2 && a.pos !== b.pos) {
      for (let q = 1; q < n; q++) {
        const at = Math.round(a.at + (h * q) / n);
        if (at > out[out.length - 1].at && at < b.at) out.push({ at, pos: hermite(a.pos, b.pos, m[k - 1], m[k], h, (at - a.at) / h), sub: true });
      }
    }
    out.push(b);
  }
  return out;
}

/** What playback sends for a profile at `rate`: the command script (a planner profile and Linear: the script as it is). */
export const playScript = (s, p, gapMs = 0, rate = 1) => commandScript(s, interpolationOf(p), feedStepMs(p, gapMs, rate));
