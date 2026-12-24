<script>
  // The strokes about to arrive, over the timeline: the playhead near the left edge, the seconds ahead to the right of it.
  // A click goes to that moment, a drag pulls the film along (the video waits meanwhile), the wheel shows more or less time.
  import Scope from './Scope.svelte';
  import { SPANS } from './lib/prefs.js';
  /** pts, want, pos: Scope's. film: the video, paused while it is dragged; onscrub(ms, released): a press calls it with false, then with true, as the timeline does; onspan(s). */
  let { pts, want, t, pos, span, cells = true, film, hint = '', onscrub, onspan } = $props();
  const NOW = 0.12;
  let w = $state(0), from = null, moved = $state(false), wasPlaying = false;
  const at = (e) => from.t - ((e.clientX - from.x) / w) * span * 1000;
  function down(e) {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    from = { x: e.clientX, t };
  }
  function move(e) {
    if (!from || (!moved && Math.abs(e.clientX - from.x) < 4)) return;
    if (!moved) { moved = true; wasPlaying = film && !film.paused; film?.pause(); }
    onscrub(at(e), false);
  }
  function up(e, cancelled) {
    if (!from) return;
    if (moved) { onscrub(at(e), true); if (wasPlaying) film?.play().catch(() => {}); }
    else if (!cancelled) { const to = t + ((e.clientX - e.currentTarget.getBoundingClientRect().left) / w - NOW) * span * 1000; onscrub(to, false); onscrub(to, true); }
    from = null;
    moved = false;
  }
  function wheel(e) {
    const i = SPANS.indexOf(span) + Math.sign(e.deltaY);
    if (SPANS[i]) onspan(SPANS[i]);
  }
</script>

<!-- the timeline under it is the slider a keyboard and a screen reader use -->
<div class="ahead-in" class:moved role="presentation" title="The motion of the next {Math.round(span * (1 - NOW))} s. Drag to move through it, wheel to show more or less{hint}" bind:clientWidth={w} data-testid="ahead" data-span={span}
  onpointerdown={down} onpointermove={move} onpointerup={(e) => up(e)} onpointercancel={(e) => up(e, true)} onwheel={wheel}>
  <Scope {pts} {want} {t} {pos} span={span * 1000} now={NOW} {cells} label="Motion around the playhead" />
</div>

<style>
  .ahead-in { height: 100%; cursor: grab; touch-action: none; }
  .moved { cursor: grabbing; }
</style>
