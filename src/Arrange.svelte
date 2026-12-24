<script>
  // Customize: the rows above the grid, moved by their arrows or their grip, removed and added, and the big picture on or off.
  import { tick } from 'svelte';
  import Pic from './Pic.svelte';
  import Glyph from './Glyph.svelte';
  import { ROWS, rowName } from './lib/home.js';
  // here: {hero, rows}, this layout's home; rows: [{id, items}]; spare: [[name, ids]] to add; onchange(patch)
  let { here, rows, spare, layout, onchange, onreset, ondone } = $props();
  let el, dragging = null;
  function move(id, d, focus = true) {
    const r = [...here.rows], i = r.indexOf(id), j = i + d;
    if (j < 0 || j >= r.length) return;
    [r[i], r[j]] = [r[j], r[i]];
    onchange({ rows: r });
    if (focus) tick().then(() => { const b = [...el.querySelector(`[data-row="${CSS.escape(id)}"]`).querySelectorAll('.up, .down')], k = d < 0 ? 0 : 1; (b[k].disabled ? b[1 - k] : b[k]).focus(); });
  }
  // a row that is dragged takes the next one's place once the pointer is past its middle
  function drag(e) {
    if (!dragging) return;
    const all = [...el.querySelectorAll('[data-row]')], i = here.rows.indexOf(dragging), mid = (n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; };
    if (all[i - 1] && e.clientY < mid(all[i - 1])) move(dragging, -1, false);
    else if (all[i + 1] && e.clientY > mid(all[i + 1])) move(dragging, 1, false);
  }
</script>

<svelte:window onpointermove={drag} onpointerup={() => (dragging = null)} onpointercancel={() => (dragging = null)} />

<div class="arrange" bind:this={el} data-testid="arrange">
  <label class="line big"><span class="what">Big picture</span><span class="n">The item played last, or the newest one</span><input type="checkbox" checked={here.hero} onchange={(e) => onchange({ hero: e.currentTarget.checked })} data-testid="hero-on" /></label>
  {#each rows as r, i (r.id)}
    <div class="line" data-row={r.id} data-testid="arrange-row">
      <span class="grip" aria-hidden="true" title="Drag to move the row" onpointerdown={(e) => { e.preventDefault(); dragging = r.id; }}><Glyph name="grip" /></span>
      <span class="what">{rowName(r.id)}{#if !ROWS[r.id]}<small>{r.id.startsWith('view:') ? 'View' : 'List'}</small>{/if}</span>
      <span class="minis">{#each r.items.slice(0, 8) as item (item.key)}<span class="mini"><Pic {item} /></span>{:else}<span class="dim">Empty, so it does not show</span>{/each}</span>
      <span class="btns">
        <button class="icon up" title="Move up" aria-label="Move {rowName(r.id)} up" disabled={!i} onclick={() => move(r.id, -1)}><Glyph name="up" /></button>
        <button class="icon down" title="Move down" aria-label="Move {rowName(r.id)} down" disabled={i === rows.length - 1} onclick={() => move(r.id, 1)}><Glyph name="down" /></button>
        <button class="icon" title="Remove the row" aria-label="Remove {rowName(r.id)}" onclick={() => onchange({ rows: here.rows.filter((id) => id !== r.id) })} data-testid="row-remove"><Glyph name="close" /></button>
      </span>
    </div>
  {/each}
  <div class="ends">
    {#if spare.length}<select value="" aria-label="Add a row" onchange={(e) => { onchange({ rows: [...here.rows, e.currentTarget.value] }); e.currentTarget.value = ''; }} data-testid="row-add"><option value="" hidden>Add a row</option>{#each spare as [name, ids]}<optgroup label={name}>{#each ids as id}<option value={id}>{rowName(id)}</option>{/each}</optgroup>{/each}</select>{/if}
    <span class="gap"></span>
    <button title="Put back the rows {layout} had at first" onclick={onreset} data-testid="arrange-reset">Reset</button>
    <button class="go" onclick={ondone} data-testid="arrange-done">Done</button>
  </div>
</div>

<style>
  .arrange { margin: .6rem 0 1.2rem; border: 1px solid var(--line-2); }
  .line { display: grid; grid-template-columns: 1.2rem 11rem minmax(0, 1fr) auto; align-items: center; gap: 0 .8rem; min-height: 4.2rem; padding: 0 .6rem 0 .9rem; border-bottom: 1px solid var(--line-1); background: var(--bg); }
  .big { grid-template-columns: 1fr auto auto; cursor: pointer; min-height: 3.2rem; padding-right: 1rem; }
  .n { color: var(--tx-mut); }
  .what { color: var(--tx-hi); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .what small { margin-left: .5rem; color: var(--tx-mut); }
  .grip { color: var(--line-4); cursor: grab; touch-action: none; line-height: 0; padding: 1.2rem 0; }
  .grip:hover { color: var(--tx-hi); }
  .minis { display: flex; gap: 4px; overflow: hidden; }
  .mini { flex: none; position: relative; width: 96px; height: 54px; overflow: hidden; background: var(--bg-sunken); }
  .btns { display: flex; }
  .ends { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; padding: .8rem .9rem; }
  .ends .go { padding: 0 1.2rem; }
  .gap { flex: 1; }
  @media (max-width: 720px) {
    .line { min-height: 3.2rem; }
    .line:not(.big) { grid-template-columns: 1.2rem minmax(0, 1fr) auto; }
    .minis, .big .n { display: none; }
  }
</style>
