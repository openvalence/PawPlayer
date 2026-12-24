<script>
  // The top of a list that is open: its cover, its name, how long it plays, and what is done with all of it.
  import Cover from './Cover.svelte';
  import { count } from './lib/play.js';
  import { spell } from './lib/report.js';
  // sorted: it is in its own order, so its cards can be dragged
  let { name, rows, sorted, onplay, onshuffle, onmenu, onorder } = $props();
  const long = $derived(rows.reduce((n, r) => n + (r.card.length ?? 0), 0)), fresh = $derived(rows.filter((r) => !r.st?.played && !r.card.seen).length);
</script>

<div class="lhd" data-testid="list-head">
  <span class="c"><Cover {name} items={rows.map((r) => r.item)} /></span>
  <div class="w">
    <h2 data-testid="list-name">{name}</h2>
    <p>{rows.length ? [count(rows.length, 'item'), spell(long), fresh === rows.length ? 'not played yet' : fresh && `${fresh} not played yet`].filter(Boolean).join(' · ') : 'Empty. L on a card, or Add to list in its menu, puts the card here.'}</p>
    <div class="acts">
      <button class="go" disabled={!rows.length} title="Play it from the first item" onclick={onplay} data-testid="list-play">Play</button>
      <button disabled={!rows.length} title="Play it in a random order" onclick={onshuffle} data-testid="list-shuffle">Shuffle</button>
      <button aria-haspopup="menu" title="Rename or delete the list" onclick={onmenu} data-testid="list-menu">Edit list</button>
      {#if rows.length > 1}{#if sorted}<span class="hint">Drag a card to move it, or Alt and the arrows</span>{:else}<button class="bare quiet" title="Sort it by the order its cards were put in" onclick={onorder} data-testid="list-order">Show in list order</button>{/if}{/if}
    </div>
  </div>
</div>

<style>
  .lhd { display: grid; grid-template-columns: clamp(9rem, 24vw, 20rem) minmax(0, 1fr); gap: 1.6rem; align-items: end; padding: 1rem 0 1.2rem; }
  h2 { margin: 0; font-size: clamp(1.7rem, 3.6vw, 3rem); line-height: 1.08; font-weight: 500; letter-spacing: -.01em; color: var(--tx-hi); overflow-wrap: anywhere; }
  p { margin: .5rem 0 1rem; color: var(--tx); }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
  .acts .go { padding: 0 1.6rem; }
  .hint { font: 400 .72rem/1.5 var(--mono); color: var(--tx-mut); }
  .quiet { font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); padding: .6rem 0; }
  .quiet:hover { color: var(--tx-hi); }
  @media (max-width: 560px) { .lhd { grid-template-columns: 1fr; gap: 1rem; } .c { max-width: 14rem; } }
</style>
