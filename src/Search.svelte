<script>
  // The library's search: one field with the filters that are on as chips in it. Plain words narrow what is shown at once.
  // tag:, artist: and the other words of lib/search.js offer their names in a list under the field, and the one picked becomes
  // a chip. The Filter button has the same filters as lists to choose from.
  import Glyph from './Glyph.svelte';
  import { count } from './lib/play.js';
  import { KINDS, WATCHED, axesOf, namesOf } from './lib/library.js';
  import { TOKENS, offers, tokenOf } from './lib/search.js';

  // f: what narrows the grid (lib/home.js NONE); on: the chips, [[name, turn it off]]; ctx: {items, deck, lists} for the names
  // offered; hint: the key of Search, for the tooltip; ondown: Arrow down with no list open
  let { f = $bindable(), on, ctx, hint, open = $bindable(false), ondown } = $props();
  let field, w = $state(0), at = $state(0), shut = $state(''); // shut: what was typed when Esc closed the list
  const id = $props.id();
  const token = $derived(tokenOf(f.q)), list = $derived(token && shut !== f.q ? offers(token, { ...ctx, f }) : []);
  $effect(() => { f.q; at = 0; });
  function pick(o) { Object.assign(f, o.set, { q: token.before.trimEnd() }); }
  // left with a whole name typed: it is picked
  function left() { const o = list.find((x) => x.name.toLowerCase() === token.part.trim().toLowerCase()); if (o) pick(o); shut = f.q; }
  function keys(e) {
    const go = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (list.length && go) at = (at + go + list.length) % list.length;
    else if (list.length && (e.key === 'Enter' || e.key === 'Tab')) pick(list[at]);
    else if (list.length && e.key === 'Escape') { shut = f.q; e.stopPropagation(); }
    else if (e.key === 'ArrowDown') ondown();
    else if (e.key === 'Escape' && !open) { if (f.q) f.q = ''; else field.blur(); }
    else if (e.key === 'Backspace' && !f.q && on.length) on.at(-1)[1]();
    else return;
    e.preventDefault();
  }
  const tags = $derived(namesOf(ctx.items, 'tags').filter((t) => !f.tags.includes(t))), artists = $derived(namesOf(ctx.items, 'artist')), characters = $derived(namesOf(ctx.items, 'characters')), axes = $derived(axesOf(ctx.items));
  const inside = (n) => { const r = n.getBoundingClientRect(); n.style.translate = `${Math.max(8 - r.left, Math.min(0, innerWidth - 8 - r.right))}px 0`; };
</script>

<div class="search popper" bind:clientWidth={w} data-testid="search">
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="field" onclick={(e) => e.target.closest('button') || field.focus()}>
    <svg viewBox="0 0 9 9" width="18" height="18" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="M2 0h3v1h-3zM1 1h1v1h-1zM5 1h1v1h-1zM0 2h1v3h-1zM6 2h1v3h-1zM1 5h1v1h-1zM5 5h1v1h-1zM2 6h3v1h-3zM6 6h1v1h-1zM7 7h1v1h-1zM8 8h1v1h-1z" /></svg>
    {#if on.length}<span class="chips">{#each on as [name, off]}<span class="chip" data-testid="lib-tag-on"><span>{name}</span><button class="bare" title="Remove the filter" aria-label="Remove {name}" onclick={off}><Glyph name="close" size={9} /></button></span>{/each}</span>{/if}
    <input type="text" role="combobox" aria-label="Search" aria-expanded={!!list.length} aria-controls="{id}-list" aria-autocomplete="list" aria-activedescendant={list.length ? `${id}-${at}` : null} autocomplete="off" spellcheck="false"
      placeholder={on.length ? '' : w > 520 ? `Search, or ${Object.keys(TOKENS).slice(0, 5).map((k) => `${k}:`).join(' ')}` : 'Search'} title="Search titles, file names, bean labels and authors, tags, artists and characters{hint}"
      bind:value={f.q} bind:this={field} onkeydown={keys} onfocus={() => (open = false)} onblur={left} oninput={() => (shut = '')} data-testid="lib-q" />
    {#if f.q || on.length}<button class="bare x" title="Clear the search and the filters" aria-label="Clear the search and the filters" onclick={() => { f.q = ''; for (const [, off] of on) off(); field.focus(); }} data-testid="lib-clear"><Glyph name="close" /></button>{/if}
    <button class="filter" aria-expanded={open} title="Show only some items" onclick={() => (open = !open)} data-testid="lib-filter">Filter{on.length ? ` ${on.length}` : ''}</button>
  </div>
  {#if list.length}
    <div class="offer" role="listbox" id="{id}-list" aria-label={token.key} data-testid="lib-offers">
      {#each list as o, i (o.name)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div class="line" role="option" tabindex="-1" id="{id}-{i}" aria-selected={i === at} onpointermove={() => (at = i)} onmousedown={(e) => e.preventDefault()} onclick={() => pick(o)}><span class="key">{token.key}</span><span class="name">{o.name}</span><span class="n">{count(o.n, 'item')}</span></div>
      {/each}
    </div>
  {:else if token && shut !== f.q}<div class="offer" id="{id}-list"><p class="empty">No {token.key} here has “{token.part.trim()}” in its name.</p></div>
  {/if}
  {#if open}
    <div class="pop" use:inside data-testid="lib-filters">
      <label class="check"><input type="checkbox" bind:checked={f.fav} /> Favourites</label>
      <label>Watched
        <select bind:value={f.watched} data-testid="lib-watched"><option value="">All</option>{#each Object.entries(WATCHED) as [k, name]}<option value={k}>{name}</option>{/each}</select></label>
      <label>Rating
        <select bind:value={f.stars} data-testid="lib-stars"><option value={0}>All</option>{#each [1, 2, 3, 4, 5] as n}<option value={n}>{n === 5 ? '5' : `${n} or more`}</option>{/each}</select></label>
      {#if ctx.lists.length}<label>List
        <select bind:value={f.list} data-testid="lib-list"><option value="">All</option>{#each ctx.lists as l}<option>{l}</option>{/each}</select></label>{/if}
      <label>Kind
        <select bind:value={f.kind} data-testid="lib-kind"><option value="">All</option>{#each Object.entries(KINDS) as [k, name]}<option value={k}>{name}</option>{/each}</select></label>
      {#if tags.length}<label>Tag
        <select title="Pick more than one to narrow it" value="" onchange={(e) => { f.tags = [...f.tags, e.currentTarget.value]; e.currentTarget.value = ''; }} data-testid="lib-tag"><option value="">All</option>{#each tags as t}<option>{t}</option>{/each}</select></label>{/if}
      {#if artists.length}<label>Artist
        <select title="A Stash scene's studio is its artist" bind:value={f.artist} data-testid="lib-artist"><option value="">All</option>{#each artists as a}<option>{a}</option>{/each}</select></label>{/if}
      {#if characters.length}<label>Character
        <select title="A Stash scene's performers are its characters" bind:value={f.character} data-testid="lib-character"><option value="">All</option>{#each characters as c}<option>{c}</option>{/each}</select></label>{/if}
      {#if axes.length > 1}<label>Axis
        <select title="Items with a script on this axis" bind:value={f.axis}><option value="">All</option>{#each axes as a}<option>{a}</option>{/each}</select></label>{/if}
    </div>
  {/if}
</div>

<style>
  .search { position: relative; min-width: 0; }
  .field { display: flex; align-items: center; height: 2.8rem; padding-left: .8rem; background: var(--bg-sunken); box-shadow: inset 0 0 0 1px var(--line-3); color: var(--tx-mut); cursor: text; }
  .field:hover { box-shadow: inset 0 0 0 1px var(--line-4); }
  .field:focus-within { box-shadow: inset 0 0 0 2px var(--highlight); color: var(--tx-hi); }
  .field > svg { flex: none; }
  .field input { flex: 1 1 5rem; min-width: 4rem; height: 100%; min-height: 0; padding: 0 .7rem; background: none; border: 0; outline: none; font-size: 1.05rem; }
  .field input::placeholder { color: var(--tx-mut); }
  .chips { flex: 0 1 auto; display: flex; gap: .3rem; min-width: 0; max-width: 60%; margin-left: .7rem; overflow-x: auto; scrollbar-width: none; }
  .chip { flex: none; display: inline-flex; align-items: center; height: 1.8rem; padding-left: .6rem; background: var(--bg-card); box-shadow: inset 0 0 0 1px var(--line-3); color: var(--tx-hi); font-size: .9rem; white-space: nowrap; }
  .chip span { max-width: 14rem; overflow: hidden; text-overflow: ellipsis; }
  .chip button, .x { display: grid; place-items: center; height: 100%; color: var(--tx-mut); }
  .chip button { width: 1.6rem; }
  .x { flex: none; width: 2.2rem; }
  .chip button:hover, .x:hover { color: var(--bad); }
  .chip button:focus-visible, .x:focus-visible { outline-offset: -2px; }
  .filter:not(.bare) { flex: none; margin-right: .3rem; background: none; }
  .filter[aria-expanded=true]:not(.bare) { background: var(--tx-hi); }
  .offer, .pop { position: absolute; z-index: 10; top: calc(100% + 4px); background: var(--bg-raised); border: 1px solid var(--line-3); box-shadow: 0 8px 24px rgb(0 0 0 / .6); }
  .offer { left: 0; width: min(28rem, 100%); padding: .3rem 0; }
  .offer .empty { padding: .4rem .9rem; }
  .line { display: flex; align-items: baseline; gap: .8rem; padding: .5rem .9rem; cursor: pointer; color: var(--tx-hi); }
  .line[aria-selected=true] { background: var(--tx-hi); color: var(--bg); }
  .key, .n { flex: none; font: 400 .7rem/1 var(--mono); color: var(--tx-mut); }
  .key { width: 5.4rem; }
  .line[aria-selected=true] :is(.key, .n) { color: inherit; }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pop { right: 0; width: 17rem; padding: .8rem; display: grid; gap: .55rem; }
  .pop label { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); align-items: center; color: var(--tx-mut); font-size: .9rem; }
  .pop label.check { display: flex; gap: .5rem; color: var(--tx); }
  @media (pointer: coarse) { .field { height: 3.2rem; } .chip button { width: 2.4rem; } }
</style>
