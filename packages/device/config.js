// config.js -- settings + device profile + device -> the scheduler's config (pure; test/playback-config.test.mjs).
// Every profile's own limits hold what is sent: the speed clamped, the commands spaced by minIntervalMs, a 'planner'
// profile's (Nucleus Capstan) too: a toy is driven directly, its planner is only behind a Valence hub, whose caller lifts
// both (paw-wjpsx: a toy on that profile had no speed limit at all). The device's own message gap always applies. The
// user's range sits inside the profile's range.
import { DEFAULT_CONFIG } from './scheduler.js';
import { effectiveMaxSpeed } from './profiles.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** The settings-derived config the scheduler runs with (pure; exported for tests). */
export function configFor(settings, profile, dev) {
  const [ulo, uhi] = rangeOf(settings), [plo, phi] = profile.range || [0, 100];
  return {
    ...DEFAULT_CONFIG,
    offsetMs: clamp(+settings.get('playback.offsetMs', 0) || 0, -500, 500),
    latencyMs: profile.latencyMs || 0,
    lo: plo + (ulo / 100) * (phi - plo), hi: plo + (uhi / 100) * (phi - plo),
    invert: !!settings.get('playback.invert', false),
    scrub: settings.get('playback.scrub', true) !== false,
    maxSpeed: effectiveMaxSpeed(profile),
    minIntervalMs: Math.max(profile.minIntervalMs || 0, dev?.gap_ms || 0),
  };
}
export function rangeOf(settings) {
  const r = settings.get('playback.range', [0, 100]);
  const lo = clamp(Array.isArray(r) ? +r[0] || 0 : 0, 0, 95), hi = clamp(Array.isArray(r) ? +r[1] || 100 : 100, lo + 5, 100);
  return [lo, hi];
}
