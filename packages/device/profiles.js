// Device profiles: plain data, user-editable. A profile never changes a script; it only tells the problem
// finder (and the export presets) what a device can follow.
//
//   maxSpeed       pos units per second the device can follow (1 unit = 1% of stroke)
//   minIntervalMs  shortest time between two consecutive points a device can honor
//   range          [lo, hi] usable position window (0 = deepest, 100 = out)
//   latencyMs      typical command-to-motion delay (informational; the shell's sync offset is separate)
//   verified       false = number is from memory / a conservative guess, NOT checked against a datasheet
//
// Optional kinematics (additive): kinematics = { strokeMm, vMax (mm/s), aMax (mm/s^2), jMax (mm/s^3), strokeRange? }.
// Position units map to mm through the stroke length: units/s = mm/s / strokeMm * 100 (same factor for a and j).
// When kinematics is present and maxSpeed is not set explicitly, maxSpeed is DERIVED (maxSpeedDerived: true) from vMax.
// strokeMm is a WORKING parameter (the rail window the user runs, e.g. 100-300 mm); `kinematics.strokeRange: [lo, hi]` hints a slider.
// `limits: 'hard' | 'planner'` (default 'hard'): 'planner' = the device runs a planner that reshapes illegal input predictably, so
// over-limit findings are informational (kind planner-reshaped; speed-limit/too-close flagged `planner: true`), never errors or fixes.
//
// UNVERIFIED (verified: false): every named device figure below comes from public specs and community measurements,
// sources next to each; nobody has measured them on a device for Pawscript. Acceleration is never published for these
// devices: those numbers are estimates. Users are expected to tune them.
//
// interpolation (paw-fdryc): 'pchip' (default) | 'linear': how the device is fed between points (feed.js).
// The Capstan has none: its Kinetic2 planner takes the raw points.

export const GENERIC = Object.freeze({
  id: 'generic', name: 'Generic stroker (conservative)', maxSpeed: 250, minIntervalMs: 80, range: Object.freeze([0, 100]),
  latencyMs: 0, verified: false, interpolation: 'pchip', note: 'Deliberately conservative default; fits most strokers.',
});

export const BUILTIN_PROFILES = Object.freeze([
  GENERIC,
  { id: 'generic-fast', name: 'Generic stroker (fast)', maxSpeed: 400, minIntervalMs: 50, range: [0, 100], latencyMs: 0, verified: false, interpolation: 'pchip', note: 'Optimistic ceiling; most hardware cannot keep up.' },
  // The Handy. strokeMm 110: "Travel movement: 110mm" (ohdoki.notion.site, page "Handy specifications").
  // vMax 400 mm/s: the firmware's output cap, community consensus ~400 mm/s practical (same page; FunScript Forge device limits,
  // liquid-releasing.github.io/funscriptforge/reference/device-limits/). aMax / jMax: ESTIMATE (400 mm/s in 80 ms), no published figure.
  // maxSpeed / minIntervalMs / latencyMs: the earlier guesses, kept so limits and exports do not move on estimated figures;
  // the kinematics only shape the drawing and the machine preview (deviceLimits).
  { id: 'handy', name: 'The Handy', maxSpeed: 360, minIntervalMs: 60, range: [0, 100], latencyMs: 100, verified: false, interpolation: 'pchip',
    kinematics: { strokeMm: 110, vMax: 400, aMax: 5000, jMax: 250000 }, note: '110 mm, 400 mm/s from published figures; acceleration estimated.' },
  // Kiiroo Keon. strokeMm 75: "Max stroke length: 75mm" (dapperandgroomed.com Keon review); the manual's top speed is
  // 230 strokes per minute (Keon user manual V2, cdn.shopify.com/s/files/1/2331/0997/files/Keon_user_manual_V2.pdf) over
  // its longest manual stroke of 5.9 cm (galaxus.ch Keon listing): read as one-way strokes, 59 mm x 230 / 60 s = 226 mm/s,
  // so vMax 230 mm/s (the conservative reading). aMax / jMax: ESTIMATE. maxSpeed / minIntervalMs / latencyMs: earlier guesses, kept.
  { id: 'keon', name: 'Kiiroo Keon', maxSpeed: 300, minIntervalMs: 80, range: [0, 100], latencyMs: 150, verified: false, interpolation: 'pchip',
    kinematics: { strokeMm: 75, vMax: 230, aMax: 3000, jMax: 150000 }, note: '75 mm, 230 strokes/min from published figures; acceleration estimated.' },
  // OSR2 / SR6 (DIY, servo driven: speed depends on the build). strokeMm 112: the OSR2's default stroke (SR6: 120 mm), per the
  // OSR wiki as summarized by FunScript Forge device limits (liquid-releasing.github.io/funscriptforge/reference/device-limits/);
  // vMax 400 mm/s: the middle of the community's 300-600 mm/s by build (same page). aMax / jMax: ESTIMATE.
  // maxSpeed / minIntervalMs / latencyMs: earlier guesses, kept.
  { id: 'osr2', name: 'OSR2 / SR6 (DIY)', maxSpeed: 330, minIntervalMs: 60, range: [0, 100], latencyMs: 50, verified: false, interpolation: 'pchip',
    kinematics: { strokeMm: 112, vMax: 400, aMax: 8000, jMax: 400000 }, note: 'Servo dependent; tune to your build.' },
  // Nucleus Capstan: v/a/j are OWNER-SUPPLIED (verified); strokeMm is a working parameter (default 100, runs 100-300).
  // Runs the owner's Kinetic2 planner, hence limits: 'planner'. minIntervalMs / latencyMs are guesses.
  { id: 'nucleus-capstan', name: 'Nucleus Capstan', maxSpeed: 1200, maxSpeedDerived: true, minIntervalMs: 20, range: [0, 100], latencyMs: 0, verified: true,
    kinematics: { strokeMm: 100, vMax: 1200, aMax: 100000, jMax: 20000000, strokeRange: [100, 300] }, limits: 'planner',
    note: 'v/a/j supplied by the owner. Kinetic2 planner reshapes over-limit input.' },
].map((p) => Object.freeze({ ...p, range: Object.freeze([...p.range]), ...(p.kinematics ? { kinematics: Object.freeze({ ...p.kinematics, strokeRange: p.kinematics.strokeRange && Object.freeze([...p.kinematics.strokeRange]) }) } : {}) })));

/** mm-based kinematics -> pos units: { v, a, j } (units/s, units/s^2, units/s^3). Throws if the profile has none. */
export function toUnits(profile) {
  const k = profile && profile.kinematics;
  if (!k) throw new Error('profile has no kinematics');
  const f = 100 / k.strokeMm;
  return { v: k.vMax * f, a: k.aMax * f, j: k.jMax * f, strokeMm: k.strokeMm };
}
/** Copy of a profile with another stroke length (maxSpeed follows when it was derived). Cheap: for live sliders. */
export function withStroke(profile, strokeMm) {
  if (!profile.kinematics) throw new Error('profile has no kinematics');
  return { ...profile, kinematics: { ...profile.kinematics, strokeMm } };
}
/** 'hard' (default) | 'planner'. */
export const limitsMode = (profile) => (profile && profile.limits === 'planner' ? 'planner' : 'hard');
/** Max speed in units/s: derived from kinematics.vMax when present and maxSpeed is unset/derived, else maxSpeed, else the generic default. */
export function effectiveMaxSpeed(profile) {
  const k = profile && profile.kinematics;
  if (k && (profile.maxSpeedDerived || profile.maxSpeed == null)) return (k.vMax / k.strokeMm) * 100;
  return profile && profile.maxSpeed != null ? profile.maxSpeed : GENERIC.maxSpeed;
}

/** Built-ins then user profiles (a user profile with a built-in id overrides it). */
export function listProfiles(user = []) {
  const m = new Map(BUILTIN_PROFILES.map((p) => [p.id, p]));
  for (const u of user) m.set(u.id, u);
  return [...m.values()];
}

/** Profile by id (falls back to GENERIC). */
export const getProfile = (id, user = []) => listProfiles(user).find((p) => p.id === id) || GENERIC;
