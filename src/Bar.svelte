<script>
  // A slider whose fill is cells: a native range input, unseen, over the bar it drives (lib/dither.js drawBar).
  import { drawBar } from './lib/dither.js';
  let { value = $bindable(), min = 0, max = 1, step = 0.01, w = 92, h = 12, reset = null, onchange, ...rest } = $props();
  let el;
  // reset: the value a right-click puts back
  const back = (e) => { if (reset === null) return; e.preventDefault(); value = reset; onchange?.(e); };
  $effect(() => drawBar(el, (value - min) / (max - min), { w, h }));
</script>

<span class="bar" style:width="{w}px">
  <canvas bind:this={el} style:width="{w}px" style:height="{h}px"></canvas>
  <input type="range" {min} {max} {step} bind:value {onchange} oncontextmenu={back} {...rest} />
</span>

<style>
  .bar { position: relative; display: inline-flex; align-items: center; height: 2rem; color: var(--tx); }
  .bar:hover { color: var(--tx-hi); }
  canvas { display: block; }
  input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  .bar:has(input:focus-visible) { outline: 2px solid var(--highlight); outline-offset: 2px; }
</style>
