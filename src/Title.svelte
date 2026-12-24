<script>
  // A heading in the wide type, at the first of `sizes` (css px) that fits, and cut with an ellipsis when none does.
  // share (0..1) of it is filled: with `speeds` (heatBuckets) in the colours of the script at each letter, else in --highlight.
  import { speedColors } from './lib/dither.js';
  let { text, sizes = [40, 28], share = 0, speeds = null } = $props();
  const g = document.createElement('canvas').getContext('2d');
  let room = $state(0), font = $state(false);
  document.fonts.load('800 expanded 20px Archivo').finally(() => (font = true));
  const size = $derived.by(() => {
    font;
    return sizes.find((s) => { g.font = `800 expanded ${s}px Archivo, 'Arial Black', sans-serif`; return Math.ceil(g.measureText(text).width) <= room; }) ?? sizes.at(-1);
  });
  const ink = $derived(speeds ? `linear-gradient(90deg, ${speedColors(speeds)})` : 'linear-gradient(var(--highlight) 0 0)');
  const at = $derived(Math.round(Math.min(1, Math.max(0, share)) * 400) / 4);
</script>

<span class="room" bind:clientWidth={room}><span class="type" style:font-size="{size}px" style:--ink={ink} style:--at="{at}%">{text}</span></span>

<style>
  .room { display: block; min-width: 0; }
  .type { display: inline-block; max-width: 100%; vertical-align: top; font: 800 expanded 1rem/1.2 Archivo, 'Arial Black', sans-serif; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    color: transparent; text-shadow: none; background: linear-gradient(90deg, transparent var(--at), var(--tx-hi) 0), var(--ink); -webkit-background-clip: text; background-clip: text; }
</style>
