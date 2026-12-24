<script module>
  // The list layout: one item a line, with a column for each thing known of it. A column shows where there is room for it.
  /** key: the sort of the column's heading (lib/library.js SORTS), or null; w: its width; from: the page's width it needs, css px. */
  export const COLUMNS = [
    { id: 'name', sort: 'name', name: 'Name', w: 'minmax(8rem, 2.4fr)', from: 0 },
    { id: 'artist', sort: 'artist', name: 'Artist', w: 'minmax(6rem, 1fr)', from: 680 },
    { id: 'tags', name: 'Tags', w: 'minmax(6rem, 1.2fr)', from: 1360 },
    { id: 'motion', name: 'Motion', w: '9.5rem', from: 900 },
    { id: 'length', sort: 'length', name: 'Length', w: '4.6rem', from: 0, num: true },
    { id: 'speed', sort: 'speed', name: 'Speed', w: '4.4rem', from: 1040, num: true },
    { id: 'stars', sort: 'stars', name: 'Rating', w: '4.6rem', from: 560, num: true },
    { id: 'plays', sort: 'plays', name: 'Plays', w: '4rem', from: 1200, num: true },
    { id: 'played', sort: 'played', name: 'Played', w: '7.4rem', from: 1000, num: true },
    { id: 'added', sort: 'added', name: 'Added', w: '7.4rem', from: 780, num: true },
  ];
  export const LINE = 36; // css px
  export const columnsFor = (w) => { const c = COLUMNS.filter((x) => w >= x.from); return { c, grid: `3.4rem ${c.map((x) => x.w).join(' ')} 1.2rem` }; };
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
</script>

<script>
  import Pic from './Pic.svelte';
  import Strip from './Strip.svelte';
  import Glyph from './Glyph.svelte';
  import { hms } from './lib/play.js';
  import { parts } from './lib/search.js';
  let { item, card, st, cols, selected = false, words = '', onopen } = $props();
  let pic;
  const day = (ms) => (ms ? date.format(ms) : '');
</script>

<button class="bare line" class:selected style:grid-template-columns={cols.grid} style:height="{LINE}px" onclick={(e) => onopen(item, pic, e)} data-testid="card" data-key={item.key}>
  <span class="pic" bind:this={pic}><Pic {item} strip={card.strip} /></span>
  {#each cols.c as c (c.id)}
    <span class="c {c.id}" class:num={c.num}>
      {#if c.id === 'name'}<span class="t">{@render marked(card.title)}</span>{#if card.error}<span class="bad" title={card.error}>Cannot be read</span>{:else if card.offline}<span class="warn">Offline</span>{:else if !item.video}<span class="dim">No video</span>{:else if card.match === null}<span class="warn">No match</span>{/if}
      {:else if c.id === 'artist'}{@render marked(card.artist ?? '')}
      {:else if c.id === 'tags'}{card.tags.join(', ')}
      {:else if c.id === 'motion'}{#if card.strip}<Strip strip={card.strip} w={144} h={18} progress={card.progress} />{/if}
      {:else if c.id === 'length'}{card.length ? hms(Math.round(card.length / 1000) * 1000) : ''}
      {:else if c.id === 'speed'}{card.speed ?? ''}
      {:else if c.id === 'stars'}{#if card.stars}{card.stars}<Glyph name="star" size={9} />{/if}
      {:else if c.id === 'plays'}{st?.plays || ''}
      {:else if c.id === 'played'}{day(st?.played)}
      {:else}{day(item.added)}{/if}
    </span>
  {/each}
  <span class="ends">{#if selected}<Glyph name="check" size={9} />{:else if card.fav}<i class="fav" title="Favourite">♥</i>{:else if card.seen}<i title="Watched">✓</i>{/if}</span>
</button>
{#snippet marked(text)}{#if words}{#each parts(text, words) as [s, hit]}{#if hit}<mark>{s}</mark>{:else}{s}{/if}{/each}{:else}{text}{/if}{/snippet}

<style>
  .line { display: grid; align-items: center; gap: 0 1rem; width: 100%; padding: 0 .6rem 0 0; border-bottom: 1px solid var(--line-1); color: var(--tx); font-size: .92rem; }
  .line:hover { background: var(--bg-card); }
  .line:focus-visible { outline: 2px solid var(--highlight); outline-offset: -2px; }
  .selected { background: color-mix(in srgb, var(--highlight) 16%, var(--bg)); }
  .pic { position: relative; height: 32px; width: 57px; overflow: hidden; background: var(--bg-sunken); }
  .c { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { display: flex; align-items: baseline; gap: .7rem; color: var(--tx-hi); }
  .name .t { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .name > :not(.t) { flex: none; font-size: .8em; }
  .tags, .artist { color: var(--tx-mut); }
  .num { text-align: right; }
  .stars { display: flex; justify-content: flex-end; align-items: center; gap: 3px; }
  .ends { text-align: center; line-height: 1; }
  .ends i { font-style: normal; font-size: .8rem; }
  .fav, .selected .ends { color: var(--highlight); }
  mark { background: var(--highlight); color: var(--bg); }
</style>
