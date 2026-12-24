<script>
  // The player's one timeline. The script's speed is its body (lib/dither.js): lit ahead of the playhead, thin where it was played.
  // Both states are drawn once and the lit one is clipped at the playhead, so nothing is redrawn while the video plays.
  // Another script's speeds take over from the last one's within 160 ms. Hovering shows the frame at that point, from a
  // second, muted <video> that is made at the first hover.
  import { drawStrip } from './lib/dither.js';
  import { dithered } from './lib/look.js';
  import { heatColor, sectionTip, hms, speedWord } from './lib/play.js';
  import { release } from './lib/file.js';
  /** marks: the marked moments, ms; loop: {a, b} in ms, b null until it is set. buckets: the speeds over the video's length; lanes: sectionLanes(); film: the address the frame comes from, '' for
   *  none; onscrub(ms, released) for a press, a drag and the release. */
  let { buckets, lanes, t, dur, film = '', loop = null, marks = [], onscrub } = $props();
  const H = 57, SETTLE = 160;
  let w = $state(0), lit, thin, shown = [];
  function draw(b) {
    drawStrip(lit, b, { w, h: H });
    drawStrip(thin, b, { w, h: H, progress: 1 });
    shown = b;
  }
  $effect(() => {
    const to = buckets;
    dithered(); // the frames below draw outside this effect
    if (!(w > 0)) return;
    if (shown === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { draw(to); return; }
    const from = shown, t0 = performance.now();
    let id;
    const step = (now) => {
      const u = Math.min(1, Math.max(0, (now - t0) / SETTLE)), e = 1 - (1 - u) ** 3;
      if (u === 1) { draw(to); return; }
      draw(to.map((v, i) => (from[i] ?? 0) + (v - (from[i] ?? 0)) * e));
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  });

  // the spot under the pointer
  let at = $state(null), down = false, used = $state(false), seen = $state(false), pv = $state(null), want = $state(0), asked = -1;
  const here = (e) => { const r = e.currentTarget.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * dur); };
  function look() { // one seek at a time; the next goes to wherever the pointer is by then
    if (!pv || pv.readyState < 1 || pv.seeking || want === asked) return;
    asked = want;
    pv.currentTime = want / 1000;
  }
  function move(e) {
    at = want = here(e);
    used = true;
    look();
    if (down) onscrub(at, false);
  }
  function up(e, cancelled) {
    if (down && !cancelled) onscrub(here(e), true);
    down = false;
    if (cancelled || e.pointerType === 'touch') at = null;
  }
  const kept = (v) => ({ destroy: () => release(v) });
  const spot = $derived(at === null ? null : { ups: buckets[Math.min(buckets.length - 1, Math.floor((at / dur) * buckets.length))] ?? 0, names: lanes.filter((s) => at >= s.t0 && at < s.t1).map((s) => s.label ?? s.name) });
  $effect(() => { film; seen = false; asked = -1; });
</script>

<div class="line" data-testid="strip" data-dur={dur} role="slider" tabindex="0" aria-label="Seek" aria-valuemin="0" aria-valuemax={Math.round(dur / 1000)}
  aria-valuenow={Math.round(t / 1000)} aria-valuetext={hms(t)} bind:clientWidth={w}
  onmousedown={(e) => e.preventDefault()}
  onpointerdown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); down = true; move(e); }}
  onpointermove={move} onpointerup={(e) => up(e)} onpointercancel={(e) => up(e, true)} onpointerleave={() => { if (!down) at = null; }}>
  <canvas bind:this={thin} style:height="{H}px"></canvas>
  <canvas bind:this={lit} style:height="{H}px" style:clip-path="inset(0 0 0 {Math.min(100, (t / dur) * 100)}%)"></canvas>
  <div class="secs" style:height="{Math.max(0, ...lanes.map((s) => s.lane + 1)) * 4}px">
    {#each lanes as s}
      <div class="sec {s.name}" style="left: {(s.t0 / dur) * 100}%; width: {((s.t1 - s.t0) / dur) * 100}%; top: {s.lane * 4}px" title={sectionTip(s.label ?? s.name, s.t0, s.t1)}></div>
    {/each}
  </div>
  {#if loop}<div class="ab" class:open={loop.b === null} style="left: {(loop.a / dur) * 100}%; width: {loop.b === null ? 0 : ((loop.b - loop.a) / dur) * 100}%" data-testid="loop"></div>{/if}
  {#each marks as m (m)}<i class="mark" style:left="{(m / dur) * 100}%" data-testid="moment">♥</i>{/each}
  <div class="head" data-testid="head" data-t={t} style="left: {Math.min(100, (t / dur) * 100)}%"></div>
  {#if at !== null}<div class="at" style="left: {(at / dur) * 100}%"></div>{/if}
  {#if used}
    <div class="peek" class:off={at === null} style:left="clamp(0px, {((at ?? want) / dur) * 100}% - 112px, 100% - 224px)" data-testid="peek">
      {#if film}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video bind:this={pv} use:kept class:seen src={film} muted preload="auto" onloadedmetadata={look} onseeked={() => { seen = true; look(); }}></video>
      {/if}
      <p><b>{hms(at ?? want)}</b>{#if spot}<span class="name">{spot.names.join(', ')}</span><span style:color={spot.ups > 0 ? heatColor(Math.max(200, spot.ups)) : 'var(--tx-mut)'}>{speedWord(spot.ups)}</span>{/if}</p>
    </div>
  {/if}
</div>

<style>
  .line { position: relative; padding-bottom: 2px; cursor: pointer; touch-action: none; }
  canvas { display: block; width: 100%; }
  canvas + canvas { position: absolute; left: 0; top: 0; }
  .secs { position: relative; margin-top: 3px; }
  .sec { position: absolute; height: 2px; background: var(--tx-mut); }
  .sec:global(.climax) { background: var(--highlight); }
  .sec:global(.loop) { background: var(--intent); }
  .head { position: absolute; top: -3px; bottom: 0; width: 3px; margin-left: -1px; background: var(--tx-hi); pointer-events: none; }
  .mark { position: absolute; top: -11px; bottom: 0; width: 16px; margin-left: -8px; background: linear-gradient(var(--highlight) 0 0) 50% 100% / 1px calc(100% - 13px) no-repeat; color: var(--highlight); font: 400 15px/13px var(--font); text-align: center; text-shadow: 0 0 2px #000, 0 0 2px #000; pointer-events: none; }
  .ab { position: absolute; top: -3px; bottom: 0; border: solid var(--intent); border-width: 0 2px; background: color-mix(in srgb, var(--intent) 18%, transparent); pointer-events: none; }
  .ab.open { border-right: 0; }
  .at { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--tx); opacity: .7; pointer-events: none; }
  .peek { position: absolute; z-index: 2; bottom: calc(100% + 14px); width: 224px; background: var(--bg); border: 1px solid var(--line-3); pointer-events: none; }
  .peek.off { visibility: hidden; }
  .peek video { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: contain; background: #000; opacity: 0; }
  .peek video.seen { opacity: 1; }
  .peek p { display: flex; gap: .6rem; padding: .2rem .5rem; font-size: .8rem; }
  .peek b { font-family: var(--mono); font-weight: 500; color: var(--tx-hi); }
  .peek .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .peek p span:last-child { margin-left: auto; }
</style>
