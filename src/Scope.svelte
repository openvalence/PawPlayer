<script>
  // Motion around the playhead, time from left to right and position from bottom to top, `now` (0..1 of the width) being
  // the playhead and `span` ms across. The motion is drawn once, for longer than what shows (lib/dither.js drawFilm), and
  // that film slides under the playhead, so a frame of the video only moves it. It is as large as its place.
  import { drawFilm, lineAt } from './lib/dither.js';
  import { cell } from './lib/look.js';
  let { pts, want = null, t, span = 8000, now = 0.15, label, pad = 6, cells = true, pos = null, inset = false } = $props(); // inset: a part of the timeline: it does not fade at its ends, and the playhead is the timeline's; pad: css px kept free above and below; pos: the script's position there, for data-pos
  const FILM = 1.7, BACK = 0.15; // the film's length and what it keeps behind the left edge, in spans
  let el, w = $state(0), h = $state(0), t0 = $state(0);
  const msPx = $derived(span / w), left = $derived(t - now * span);
  $effect(() => { if (left < t0 || left + span > t0 + FILM * span) { const tile = 4 * cell() * msPx; t0 = Math.floor((left - BACK * span) / tile) * tile; } }); // whole tiles of the cells, so they never shift
  $effect(() => { if (w && h) drawFilm(el, pts, { w: w * FILM, h, t0, msPx, want, pad, cells }); });
  const px = $derived.by(() => { const d = globalThis.devicePixelRatio || 1; return Math.round(((t0 - left) / msPx) * d) / d; });
  const at = $derived(pts?.length ? lineAt(pts, t) : null);
</script>

<div class="scope" class:inset bind:clientWidth={w} bind:clientHeight={h} style:--now="{now * 100}%" role="img" aria-label={label}>
  <div class="reel"><canvas bind:this={el} style:width="{w * FILM}px" style:height="{h}px" style:transform="translateX({px}px)"></canvas></div>
  <i class="now"></i>
  {#if at !== null}<i class="dot" style:transform="translateY({pad + (1 - at) * (h - 2 * pad)}px)" data-testid={pos === null ? null : 'marker'} data-pos={pos}></i>{/if}
</div>

<style>
  .scope { position: relative; width: 100%; height: 100%; color: var(--tx-hi); overflow: hidden; }
  .reel { position: absolute; inset: 0; mask: linear-gradient(90deg, rgb(0 0 0 / .1), rgb(0 0 0 / .4) var(--now), #000 0, #000 94%, transparent); }
  .inset .reel { mask: linear-gradient(90deg, rgb(0 0 0 / .45) var(--now), #000 0); } .inset .now { display: none; }
  canvas { position: absolute; left: 0; top: 0; will-change: transform; }
  i { position: absolute; left: var(--now); top: 0; }
  .now { bottom: 0; width: 1px; background: var(--tx-hi); opacity: .5; }
  .dot { width: 11px; height: 11px; margin: -5.5px 0 0 -5px; background: var(--tx-hi); box-shadow: 0 0 0 2px rgb(4 5 7 / .8); }
</style>
