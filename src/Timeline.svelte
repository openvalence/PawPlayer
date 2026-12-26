<script>
  // The player's one timeline. The script's speed is its body (lib/dither.js): lit ahead of the playhead, thin where it was played.
  // Both states are drawn once and the lit one is clipped at the playhead, so nothing is redrawn while the video plays.
  // Another script's speeds take over from the last one's within 160 ms. Hovering shows the frame at that point, from a
  // second, muted <video> that is made at the first hover. The wheel shows a part of the film (win), as close as 10 s, and that
  // part goes on with the playhead; under it a thin line is the whole film.
  // With `zoom` half of its width is the seconds around the playhead, as strokes, and what comes before and after them has the other
  // half, at one scale: that part goes from the left end to the right one as the film plays. A press in it is Ahead.svelte's; the wheel is its length.
  import { drawStrip } from './lib/dither.js';
  import { dithered } from './lib/look.js';
  import { heatBuckets, heatColor, sectionTip, hms, speedWord } from './lib/play.js';
  import { release } from './lib/file.js';
  /** marks: the marked moments, ms; loop: {a, b} in ms, b null until it is set. K: the channel, buckets: its speeds over the video's length; lanes:
   *  the chapters (play.js chaptersOf) through sectionLanes(); film: the address the frame comes from, '' for none; onscrub(ms, released) for a press,
   *  a drag and the release; ongo(ms): a chapter was pressed; zoom(now, ms): the snippet of the strokes around the playhead, null for none, secs: how
   *  many seconds of them, onspan(1 or -1): more or less of them; tall: the line's height, css px. */
  let { K, buckets, lanes, t, dur, film = '', loop = null, marks = [], zoom = null, secs = 8, onscrub, ongo, onspan, tall = $bindable(0) } = $props();
  const H = $derived(zoom ? tall : 57), SETTLE = 160, NEAREST = 10000, LONG = 600000;
  let w = $state(0), lit, thin, shown = [], shownWin = null;

  // ---- the part that shows ----
  let win = $state.raw(null); // [from, to] in ms, or null for the whole film
  const a = $derived(win ? win[0] : 0), span = $derived(win ? win[1] - win[0] : dur);
  // the part around the playhead: from, len in ms, w its share of the width, k the share a ms has outside it. A film no longer than two of them is all of it
  const near = $derived.by(() => {
    if (!zoom || !(dur > 0)) return null;
    const len = secs * 1000;
    return dur <= 2 * len ? { from: 0, len: dur, w: 1, k: 0 } : { from: Math.min(dur - len, Math.max(0, t - 0.25 * len)), len, w: 0.5, k: 0.5 / (dur - len) };
  });
  const X = (ms) => (!near ? (ms - a) / span : ms < near.from ? ms * near.k : ms > near.from + near.len ? near.w + (ms - near.len) * near.k : near.from * near.k + ((ms - near.from) / near.len) * near.w) * 100;
  const now = $derived(Math.min(100, Math.max(0, X(t))));
  const speeds = $derived(win ? heatBuckets(K, span, 600, a) : buckets);
  function show(from, len) {
    if (len >= dur * 0.98) { win = null; return; }
    from = Math.min(dur - len, Math.max(0, from));
    win = [from, from + len];
  }
  $effect(() => { dur; zoom; win = null; });
  const long = $derived(near?.k ? dur * near.k * w : w); // the film's length on the canvases, css px
  // the playhead leaves it: the next part, or the one it went to
  $effect(() => { if (win && !down && at === null && (t < win[0] || t >= win[1])) show(t - span * (t >= win[1] && t < win[1] + 1000 ? 0.04 : 0.4), span); });
  function wheel(e) {
    e.preventDefault();
    if (zoom) { onspan(Math.sign(e.deltaY)); return; }
    const by = (e.deltaMode ? 33 : 1), u = (e.clientX - e.currentTarget.getBoundingClientRect().left) / w;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { if (win) show(a + (e.deltaX * by * span) / w, span); return; }
    const len = Math.min(dur, Math.max(Math.min(NEAREST, dur), span * 1.4 ** ((e.deltaY * by) / 100)));
    show(a + u * (span - len), len);
    at = want = here(e);
    look();
  }

  function draw(b) {
    drawStrip(lit, b, { w: long, h: H });
    drawStrip(thin, b, { w: long, h: H, progress: 1 });
    shown = b; shownWin = win;
  }
  $effect(() => {
    const to = speeds;
    dithered(); // the frames below draw outside this effect
    if (!(long > 0 && H > 0)) return;
    if (shown === to || shownWin !== win || matchMedia('(prefers-reduced-motion: reduce)').matches) { draw(to); return; }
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

  // ---- the spot under the pointer ----
  let at = $state(null), down = $state(false), used = $state(false), seen = $state(false), pv = $state(null), want = $state(0), asked = -1, el, held = null, slow = $state(1);
  const here = (e) => {
    const r = el.getBoundingClientRect(), x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    return Math.round(!near?.k ? a + x * span : x < near.from * near.k ? x / near.k : Math.max(near.from + near.len, (x - near.w) / near.k + near.len));
  };
  function look() { // one seek at a time; the next goes to wherever the pointer is by then
    if (!pv || pv.readyState < 1 || pv.seeking || want === asked) return;
    asked = want;
    pv.currentTime = want / 1000;
  }
  function move(e) {
    if (down && (near?.k || e.pointerType === 'touch')) { // the part around the playhead goes along with a drag, so a drag there is a way and not a place; a finger drawn away from the line goes slower, so a second can be hit on a long film
      const up = el.getBoundingClientRect().top - e.clientY, by = e.pointerType !== 'touch' ? 1 : up > 200 ? 0.05 : up > 80 ? 0.25 : 1;
      if (by !== slow) { slow = by; held = { x: e.clientX, at: at ?? here(e) }; }
      at = want = slow === 1 && !near?.k ? here(e) : Math.round(Math.min(dur, Math.max(0, held.at + ((e.clientX - held.x) / w) * (near?.k ? 1 / near.k : span) * slow)));
    } else at = want = here(e);
    used = true;
    look();
    if (down) onscrub(at, false);
  }
  function up(e, cancelled) {
    if (down && !cancelled) onscrub(at ?? here(e), true);
    down = false;
    slow = 1;
    if (cancelled || e.pointerType === 'touch') at = null;
  }
  const kept = (v) => ({ destroy: () => release(v) });
  const spot = $derived(at === null ? null : { ups: speeds[Math.min(speeds.length - 1, Math.max(0, Math.floor(((at - a) / span) * speeds.length)))] ?? 0, names: lanes.filter((s) => at >= s.t0 && at < s.t1).map((s) => s.name) });
  $effect(() => { film; seen = false; asked = -1; });
  const rows = $derived(Math.max(0, ...lanes.map((s) => s.lane + 1))), named = $derived(rows < 3); // more than two over each other are lines alone
</script>

<div class="tl" class:zoomed={zoom} bind:clientHeight={tall}>
<div class="line" data-testid="strip" data-dur={dur} data-win={win?.join()} role="slider" tabindex="0" aria-label="Seek" aria-valuemin="0" aria-valuemax={Math.round(dur / 1000)}
  aria-valuenow={Math.round(t / 1000)} aria-valuetext={hms(t)} bind:clientWidth={w} bind:this={el}
  onmousedown={(e) => e.preventDefault()} onwheel={wheel}
  onpointerdown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); held = { x: e.clientX, at: here(e) }; down = true; move(e); }}
  onpointermove={move} onpointerup={(e) => up(e)} onpointercancel={(e) => up(e, true)} onpointerleave={() => { if (!down) at = null; }}>
  <canvas bind:this={thin} style:height="{H}px" style:width="{long}px" style:clip-path={near && `inset(0 ${100 - (near.from / dur) * 100}% 0 0)`}></canvas>
  <canvas bind:this={lit} style:height="{H}px" style:width="{long}px" style:left="{near?.k ? (near.w - near.len * near.k) * w : 0}px" style:clip-path="inset(0 0 0 {near ? ((near.from + near.len) / dur) * 100 : now}%)"></canvas>
  {#if !K.length}<div class="base"><i style:width="{now}%"></i></div>{/if}
</div>
{#if near}<div class="near" class:all={!near.k} style:left="{X(near.from)}%" style:width="{near.w * 100}%" data-testid="near">{@render zoom((t - near.from) / near.len, near.len)}</div>{/if}
  <div class="over0">
    {#if loop}<div class="ab" class:open={loop.b === null} style="left: {X(loop.a)}%; width: {loop.b === null ? 0 : X(loop.b) - X(loop.a)}%" data-testid="loop"></div>{/if}
    {#each marks as m (m)}<i class="mark" style:left="{X(m)}%" data-testid="moment">♥</i>{/each}
  </div>
  {#if !win || (t >= win[0] && t <= win[1])}<div class="head" data-testid="head" data-t={t} style="left: {now}%"></div>{/if}
  {#if win}<span class="edge">{hms(win[0])}</span><span class="edge last">{hms(win[1])}</span>{/if}
  {#if at !== null}<div class="at" style="left: {X(at)}%"></div>{/if}
  {#if used}
    <div class="peek" class:off={at === null} style:left="clamp(0px, {X(at ?? want)}% - 112px, 100% - 224px)" data-testid="peek">
      {#if film}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video bind:this={pv} use:kept class:seen src={film} muted preload="auto" onloadedmetadata={look} onseeked={() => { seen = true; look(); }}></video>
      {/if}
      <p><b>{hms(at ?? want)}</b>{#if spot}<span class="name">{spot.names.join(', ')}</span><span style:color={spot.ups > 0 ? heatColor(Math.max(200, spot.ups)) : 'var(--tx-mut)'}>{speedWord(spot.ups)}</span>{/if}</p>
      {#if slow < 1}<p class="tip">{slow < 0.1 ? 'Finest' : 'Fine'}</p>{:else if dur > LONG && !win && !down && !zoom}<p class="tip">Wheel to zoom</p>{/if}
    </div>
  {/if}
</div>
<div class="part" class:slim={zoom}>{#if win}<button class="bare whole" title="{hms(win[0])} to {hms(win[1])}. Show the whole film" aria-label="Show the whole film" onclick={() => (win = null)} data-testid="whole"><i><b style:left="{(win[0] / dur) * 100}%" style:width="max(4px, {(span / dur) * 100}%)"></b><u style:left="{(t / dur) * 100}%"></u></i></button>{/if}</div>
<div class="secs" class:named style:height="{rows * (named ? 18 : 4)}px">
  {#each lanes as s}
    {#if s.t1 > a && s.t0 < a + span}
      <button class="bare sec" class:climax={s.kind === 'climax'} class:loop={s.kind === 'loop'} class:here={t >= s.t0 && t < s.t1} tabindex="-1" style="left: {X(s.t0)}%; width: calc({X(s.t1) - X(s.t0)}% - 2px); top: {s.lane * (named ? 18 : 4)}px" title={sectionTip(s.name, s.t0, s.t1)} onclick={() => ongo(s.t0)} data-testid="section"><span style:margin-left="{Math.max(0, -X(s.t0) / Math.max(0.01, X(s.t1) - X(s.t0))) * 100}%">{s.name}</span></button>
    {/if}
  {/each}
</div>

<style>
  .tl { position: relative; }
  .zoomed { height: var(--lane); }
  .zoomed .line { height: 100%; }
  .near { position: absolute; top: 0; bottom: 0; background: rgb(8 9 11 / .5); box-shadow: -1px 0 var(--line-4), 1px 0 var(--line-4); }
  .near.all { background: none; box-shadow: none; pointer-events: none; }
  .line { position: relative; cursor: pointer; touch-action: none; }
  canvas { display: block; width: 100%; }
  canvas + canvas { position: absolute; left: 0; top: 0; }
  /* what lies on a part of the film is cut off at its ends, but for the hearts over the line */
  .over0 { position: absolute; inset: -14px 0 0; overflow: hidden; pointer-events: none; }
  /* with no script there is a line to aim at */
  .base { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: var(--line-4); }
  .base i { display: block; height: 100%; background: var(--tx-hi); }
  .secs { position: relative; overflow: hidden; }
  .sec { --c: var(--tx-mut); position: absolute; height: 3px; border-top: 2px solid var(--c); overflow: hidden; }
  .named .sec { height: 17px; }
  .sec span { display: block; padding: 0 .4rem 0 0; font: 500 10px/15px var(--mono); letter-spacing: .04em; text-transform: uppercase; color: var(--tx-mut); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .secs:not(.named) .sec span { display: none; }
  .sec.here span { color: var(--tx-hi); }
  .sec:hover { background: color-mix(in srgb, var(--c) 28%, transparent); }
  .sec:hover span { color: var(--tx-hi); }
  .sec.climax { --c: var(--highlight); }
  .sec.loop { --c: var(--intent); }
  .head { position: absolute; top: -3px; bottom: -2px; width: 3px; margin-left: -1px; background: var(--tx-hi); pointer-events: none; }
  .mark { position: absolute; top: 3px; bottom: 0; width: 16px; margin-left: -8px; background: linear-gradient(var(--highlight) 0 0) 50% 100% / 1px calc(100% - 13px) no-repeat; color: var(--highlight); font: 400 15px/13px var(--font); text-align: center; text-shadow: 0 0 2px #000, 0 0 2px #000; }
  .ab { position: absolute; top: 11px; bottom: 0; border: solid var(--intent); border-width: 0 2px; background: color-mix(in srgb, var(--intent) 18%, transparent); }
  .ab.open { border-right: 0; }
  .at { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--tx); opacity: .7; pointer-events: none; }
  .edge { position: absolute; top: -2px; left: 0; padding-right: .4rem; font: 400 10px/14px var(--mono); color: var(--tx); text-shadow: 0 0 3px #000, 0 0 3px #000; pointer-events: none; }
  .edge.last { left: auto; right: 0; }
  /* the whole film under a part of it; its place is kept, so nothing moves as it comes */
  .part { position: relative; height: 9px; } .part.slim { height: 5px; }
  .whole { position: absolute; inset: 0 0 -2px; width: 100%; }
  .whole i { position: absolute; inset: 4px 0 auto; height: 3px; background: var(--line-3); }
  .whole b { position: absolute; top: 0; bottom: 0; background: var(--tx-mut); }
  .whole:hover b { background: var(--tx-hi); }
  .whole u { position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; background: var(--tx-hi); }
  .peek { position: absolute; z-index: 2; bottom: calc(100% + 14px); width: 224px; background: var(--bg); border: 1px solid var(--line-3); pointer-events: none; }
  .peek.off { visibility: hidden; }
  .peek video { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: contain; background: #000; opacity: 0; }
  .peek video.seen { opacity: 1; }
  .peek p { display: flex; gap: .6rem; padding: .2rem .5rem; font-size: .8rem; }
  .peek b { font-family: var(--mono); font-weight: 500; color: var(--tx-hi); }
  .peek .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .peek p span:last-child { margin-left: auto; }
  .peek .tip { padding-top: 0; font: 400 .66rem/1.7 var(--mono); text-transform: uppercase; color: var(--tx-mut); }
</style>
