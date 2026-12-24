<script>
  // What plays after this one, in the library's list as it was when the item was opened: the next six, each a click away.
  import Pic from './Pic.svelte';
  import { hms } from './lib/play.js';
  /** items: the ones to come; total: how many are left in the list; onpick(n): plays the nth from now, 1 the next. */
  let { items, total, onpick } = $props();
</script>

{#each items as item, i (item.path ?? item.key)}
  <button class="bare next" onclick={() => onpick(i + 1)} title="Play it now" data-testid="queue-item">
    <span class="pic"><Pic {item} /></span>
    <span class="t">{item.title}</span>
    <span class="d">{[item.artist, item.video?.durationMs && hms(item.video.durationMs)].filter(Boolean).join(' · ')}</span>
  </button>
{/each}
{#if total > items.length}<p>{total - items.length} more</p>{/if}

<style>
  .next { display: grid; grid-template: auto auto / 6rem minmax(0, 1fr); gap: 0 .8rem; align-items: end; width: calc(100% + 1.2rem); margin-inline: -.6rem; padding: .4rem .6rem; }
  .next:hover { background: var(--bg-card); }
  .pic { position: relative; grid-row: 1 / 3; aspect-ratio: 16 / 9; background: var(--bg-sunken); }
  .t { color: var(--tx-hi); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .d { align-self: start; font: 400 .68rem/1.7 var(--mono); color: var(--tx-mut); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  p { margin-top: .4rem; font-size: .85rem; color: var(--tx-mut); }
</style>
