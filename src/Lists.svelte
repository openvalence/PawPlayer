<script>
  // Every list as its cover, its name and how long it plays. lists: [{name, rows}], rows in the list's order.
  import Cover from './Cover.svelte';
  import { count } from './lib/play.js';
  import { spell } from './lib/report.js';
  let { lists, onopen, onplay, onmenu, onnew } = $props();
  const long = (rows) => rows.reduce((n, r) => n + (r.card.length ?? 0), 0);
</script>

<div class="lists" data-testid="lists">
  {#each lists as l (l.name)}
    <div class="one" role="presentation" oncontextmenu={(e) => onmenu(e, l.name)}>
      <button class="bare open" title="Show the list" onclick={() => onopen(l.name)} data-testid="list" data-name={l.name}>
        <Cover name={l.name} items={l.rows.map((r) => r.item)} />
        <span class="t">{l.name}</span>
        <span class="n">{l.rows.length ? `${count(l.rows.length, 'item')} · ${spell(long(l.rows))}` : 'Empty'}</span>
      </button>
      {#if l.rows.length}<button class="go play" title="Play it from the first item" onclick={() => onplay(l.rows)}>Play</button>{/if}
    </div>
  {/each}
  <button class="bare new" title="Make an empty list" onclick={onnew} data-testid="list-new"><span>New list</span></button>
</div>
{#if !lists.length}<p class="empty">A list holds items in an order of its own and plays them one after the other. L on a card, or Add to list in its menu, puts the card in one.</p>{/if}

<style>
  .lists { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(15rem, 100%), 1fr)); gap: 1.6rem 14px; padding: .4rem 0 1.4rem; }
  .one { position: relative; }
  .open { display: block; width: 100%; }
  .open:hover :global(.cover) { box-shadow: 0 0 0 1px var(--tx-hi); }
  .open:focus-visible { outline-offset: 3px; }
  .t { display: block; margin-top: .55rem; font-size: 1.1rem; line-height: 1.3; font-weight: 500; color: var(--tx-hi); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .n { font: 400 .72rem/1.6 var(--mono); color: var(--tx-mut); }
  .play:not(.bare) { position: absolute; right: .5rem; top: .5rem; min-height: 2rem; opacity: 0; transition: opacity .12s; }
  .one:is(:hover, :focus-within) .play { opacity: 1; }
  .new { display: grid; place-items: center; align-self: start; aspect-ratio: 16 / 9; border: 1px dashed var(--line-4); color: var(--tx-mut); font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; }
  .new:hover { color: var(--tx-hi); border-color: var(--tx-hi); }
  @media (pointer: coarse) { .play:not(.bare) { opacity: 1; } }
</style>
