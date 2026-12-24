<script>
  // A slider whose fill is cells: a native range input, unseen, over the bar it drives (lib/dither.js drawBar).
  import { drawBar } from './lib/dither.js';
  let { value = $bindable(), min = 0, max = 1, step = 0.01, w: wide = 92, h = 12, reset = null, onchange, ...rest } = $props(); // w: css px, 0 for as wide as its place
  let el, room = $state(0);
  const w = $derived(wide || room);
  // reset: the value a right-click puts back, marked under a bar as wide as its place
  const back = (e) => { if (reset === null) return; e.preventDefault(); value = reset; onchange?.(e); };
  $effect(() => { if (w) drawBar(el, (value - min) / (max - min), { w, h }); });
</script>

<span class="bar" class:fill={!wide} style:width={wide ? `${wide}px` : '100%'} bind:clientWidth={room}>
  <canvas bind:this={el} style:width="{w}px" style:height="{h}px"></canvas>
  {#if !wide && reset !== null}<i style:left="{((reset - min) / (max - min)) * 100}%"></i>{/if}
  <input type="range" {min} {max} {step} bind:value {onchange} oncontextmenu={back} {...rest} />
</span>

<style>
  .bar { position: relative; display: inline-flex; align-items: center; height: 2rem; color: var(--tx); }
  .bar:hover { color: var(--tx-hi); }
  canvas { display: block; }
  .fill canvas { position: absolute; left: 0; } /* or it would keep its place from getting narrower */
  i { position: absolute; top: calc(50% + 9px); width: 2px; height: 4px; margin-left: -1px; background: var(--tx-mut); pointer-events: none; }
  input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  .bar:has(input:focus-visible) { outline: 2px solid var(--highlight); outline-offset: 2px; }
</style>
