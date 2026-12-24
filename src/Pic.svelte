<script>
  // An item's picture, filling the box it is in: the dither field while the frame loads, or for good when there is none. With
  // no video the field has the script's speeds.
  import { thumbOf } from './lib/thumbs.js';
  import { ditherMask } from './lib/dither.js';
  import { heatCss } from './lib/play.js';
  // field: draw that field; the big picture has its own under it
  let { item, strip = null, field = true } = $props();
  let url = $state(null), shown = $state(false);
  $effect(() => {
    let alive = true;
    url = null;
    shown = false;
    thumbOf(item).then((u) => alive && (url = u));
    return () => { alive = false; };
  });
  const mask = $derived(ditherMask(item.key));
</script>

{#if field}<span class="dith" class:script={!item.video} style:mask-image={mask} style:-webkit-mask-image={mask} style:background={!item.video && strip ? heatCss(strip.buckets) : null}></span>{/if}
{#if url}<img src={url} alt="" class:on={shown} onload={() => (shown = true)} onerror={() => (url = null)} />{/if}

<style>
  .dith { position: absolute; inset: 0; background: var(--line-2); mask-size: cover; -webkit-mask-size: cover; }
  .dith.script { background: var(--line-3); }
  img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; opacity: 0; transition: opacity .16s; }
  img.on { opacity: 1; }
  @media (prefers-reduced-motion: reduce) { img { transition: none; } }
</style>
