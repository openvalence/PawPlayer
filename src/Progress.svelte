<script>
  // Something that takes a while: what it does now, how far it is in cells, and how long it still takes, from the pace since
  // it began. p: 0..1, or null while that is not known; leftMs: the time left when the caller knows it better.
  import { drawBar } from './lib/dither.js';
  import { hms } from './lib/play.js';
  let { label, p = null, detail = '', leftMs, oncancel = null, ...rest } = $props();
  let el = $state(null), w = $state(0);
  const t0 = performance.now(), H = 12;
  const left = $derived(leftMs !== undefined ? leftMs : p >= 0.03 ? ((performance.now() - t0) / p) * (1 - p) : null);
  $effect(() => { if (el && w) drawBar(el, p, { w, h: H }); });
</script>

<div class="prog" {...rest}>
  <span class="what">{label}</span>
  {#if p !== null}
    <span class="bar" bind:clientWidth={w} role="progressbar" aria-label={label} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(p * 100)}><canvas bind:this={el} style:width="{w}px" style:height="{H}px"></canvas></span>
    <span class="mono"><b>{Math.round(p * 100)}%</b>{detail && ` ${detail}`}{left !== null && p < 1 ? ` ${hms(Math.ceil(left / 1000) * 1000)} left` : ''}</span>
  {/if}
  {#if oncancel}<button onclick={oncancel} data-testid="cancel">Cancel</button>{/if}
</div>

<style>
  .prog { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem 1rem; min-height: 2.2rem; color: var(--tx-hi); }
  .what { min-width: 0; overflow-wrap: anywhere; }
  .bar { flex: 1 1 10rem; min-width: 6rem; color: var(--highlight); }
  canvas { display: block; }
  .mono { min-width: 13ch; color: var(--tx-mut); }
  b { font-weight: 500; color: var(--tx-hi); }
</style>
