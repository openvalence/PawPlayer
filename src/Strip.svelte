<script>
  // A script's speed as cells (lib/dither.js drawStrip), w x h css px. It draws when what it shows changes, never on its own.
  import { drawStrip } from './lib/dither.js';
  let { strip, w, h, progress = null, cell = 3, ...rest } = $props();
  let el;
  $effect(() => { if (w > 0) drawStrip(el, strip.buckets, { w, h, share: strip.width / 100, progress, cell }); });
</script>

<canvas bind:this={el} style:width="{w}px" style:height="{h}px" {...rest}></canvas>

<style>canvas { display: block; }</style>
