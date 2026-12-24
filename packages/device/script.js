// script.js -- the two script lookups the device code needs: the same functions as Pawscript's src/lib/core/script.js,
// copied so this folder imports nothing outside itself. A script is [{at (ms), pos (0..100)}] sorted by at.

/** First index with at >= t (binary search); script.length when none. */
export function lowerBound(script, t) {
  let lo = 0, hi = script.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (script[mid].at < t) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** The linear position at t, held before the first action and after the last; NaN for an empty script. */
export function posAt(script, t) {
  if (!script.length) return NaN;
  const i = lowerBound(script, t);
  if (i === 0) return script[0].pos;
  if (i === script.length) return script[i - 1].pos;
  const a = script[i - 1], b = script[i];
  return a.pos + ((b.pos - a.pos) * (t - a.at)) / (b.at - a.at);
}
