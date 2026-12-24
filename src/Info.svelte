<script>
  // What is known of one item, at the right over the grid: its picture, who made it, its rating and lists, its moments and
  // every script with its speeds. A name sets the filter for it, a script is picked for the next time the item opens.
  import Pic from './Pic.svelte';
  import Strip from './Strip.svelte';
  import Stars from './Stars.svelte';
  import Glyph from './Glyph.svelte';
  import { MATCH, pickedScript, resumeAt, scriptsOf } from './lib/library.js';
  import { count, hms } from './lib/play.js';

  // onplay(frame, ms): ms undefined goes on where it stopped; onfilter(what, name); onlists(event); ondrop(name): out of a
  // list; onedit: null when there is nothing to edit
  let { item, st, card, onplay, onrate, onpick, onfilter, onlists, ondrop, onedit, onclose } = $props();
  let frame, w = $state(0);
  const at = $derived(resumeAt(st, card.length)), scripts = $derived(scriptsOf(item)), pick = $derived(pickedScript(item, st));
  const day = (ms) => new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const facts = $derived([
    card.length && ['Length', hms(Math.round(card.length / 1000) * 1000)],
    item.video?.width && item.video.height && ['Resolution', `${item.video.width}x${item.video.height}`],
    ['Played', st?.played ? (st.plays ? `${count(st.plays, 'time')}, last ${day(st.played)}` : day(st.played)) : st?.plays ? count(st.plays, 'time') : 'Not yet'],
    item.added && ['Added', day(item.added)],
  ].filter(Boolean));
</script>

{#snippet names(what, title, list)}
  {#if list.length}<div class="names"><span class="dim">{title}</span><span>{#each list as n}<button class="bare chip" title="Show only {n}" onclick={() => onfilter(what, n)}>{n}</button>{/each}</span></div>{/if}
{/snippet}

<aside class="info" aria-label="Info" data-testid="info">
  <div class="shut"><button class="icon" title="Close (Esc)" aria-label="Close" onclick={onclose} data-testid="info-close"><Glyph name="close" /></button></div>
  <div class="shot" bind:this={frame}>{#key item.key}<Pic {item} strip={card.strip} />{/key}</div>
  <div class="deck">
    <section class="first">
      <h3 data-testid="info-title">{card.title}</h3>
      <div class="acts">
        <button class="go" onclick={() => onplay(frame)} data-testid="info-play">{at ? 'Resume' : 'Play'}</button>
        {#if at}<button onclick={() => onplay(frame, 0)} data-testid="info-over">Start over</button>{/if}
        {#if onedit}<button onclick={onedit} data-testid="info-edit">{item.kind === 'stash' ? 'Edit tags' : item.kind === 'pack' ? 'Edit pack' : 'Make a pack'}</button>{/if}
      </div>
      <Stars value={card.stars} {onrate} />
      <div class="about">
        {@render names('artist', 'Artist', card.artist ? [card.artist] : [])}
        {@render names('character', 'Characters', item.characters ?? [])}
        {@render names('tag', 'Tags', card.tags)}
        <div class="names"><span class="dim">Lists</span><span>
          {#each st?.lists ?? [] as n (n)}<span class="chip in"><button class="bare" title="Show only {n}" onclick={() => onfilter('list', n)}>{n}</button><button class="bare x" title="Remove from {n}" aria-label="Remove from {n}" onclick={() => ondrop(n)}><Glyph name="close" size={9} /></button></span>{/each}
          <button class="bare chip add" title="Add to a list or remove from one (L)" onclick={onlists} data-testid="info-lists">Add to list</button></span></div>
      </div>
      <dl>{#each facts as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}</dl>
    </section>
    {#if st?.marks?.length}<section>
      <h2>Moments <b>{st.marks.length}</b></h2>
      <div class="times">{#each st.marks as m}<button class="bare chip num" title="Play from {hms(m)}" onclick={() => onplay(frame, m)} data-testid="info-mark">{hms(m)}</button>{/each}</div>
    </section>{/if}
    <section>
      <h2>Scripts <b>{scripts.length}</b></h2>
      <div class="scripts" bind:clientWidth={w}>
        {#each scripts as s (s.name)}
          <button class="script bare" aria-pressed={s.name === pick?.name} title="Play the item with this script" onclick={() => s.name !== pick?.name && onpick(s.name)} data-testid="info-script" data-name={s.name}>
            <span class="t">{s.label ?? s.name}</span>
            {#if s.match !== undefined}<span class="m" class:ok={s.match} class:warn={!s.match}>{MATCH[s.match]}</span>{/if}
            <span class="by">{[s.author, s.axes.join(', '), s.speed !== null && s.speed !== undefined && `average ${Math.round(s.speed)}, peak ${s.peak}`].filter(Boolean).join(' · ')}</span>
            {#if s.strip && w}<Strip strip={{ buckets: s.strip, width: card.length && s.dur ? Math.min(100, (s.dur / card.length) * 100) : 100 }} w={w - 20} h={30} progress={s.name === pick?.name ? card.progress : null} />{/if}
          </button>
        {:else}<p class="empty">{card.error ?? (item.beans || item.funscripts ? 'Reading…' : 'None')}</p>{/each}
      </div>
    </section>
    <section class="paths mono">{#each item.paths ?? item.names ?? [] as p}<p>{p}</p>{/each}</section>
  </div>
</aside>

<style>
  .info { position: absolute; z-index: 4; top: 0; right: 0; bottom: 0; width: min(26rem, 100%); overflow-y: auto; background: var(--bg); border-left: 1px solid var(--line-2); }
  @media (max-width: 620px) { .info { width: 100%; } }
  @media (prefers-reduced-motion: no-preference) { .info { animation: deck-in .16s ease-out; } }
  .shot { position: relative; aspect-ratio: 16 / 9; overflow: hidden; background: var(--bg-sunken); }
  /* it stays in the corner as the panel scrolls */
  .shut { position: sticky; z-index: 1; top: .5rem; height: 0; margin: 0 .5rem; text-align: right; }
  .shut .icon:not(.bare) { background: color-mix(in srgb, var(--bg-sunken) 78%, transparent); }
  h3 { font-size: 1.35rem; line-height: 1.2; font-weight: 500; color: var(--tx-hi); overflow-wrap: anywhere; }
  .acts { display: flex; flex-wrap: wrap; gap: .5rem; margin: .8rem 0 .5rem; }
  .acts .go { min-height: 2.2rem; }
  .first > :global(.stars) { margin-left: -.35rem; }
  .about { display: grid; gap: .4rem; margin-top: .5rem; }
  .names { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); font-size: .9rem; line-height: 1.7rem; }
  .names > :last-child, .times { display: flex; flex-wrap: wrap; gap: .3rem; }
  .chip { max-width: 100%; min-height: 1.7rem; padding: 0 .55rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: var(--bg-card); box-shadow: inset 0 0 0 1px var(--line-2); color: var(--tx-hi); }
  button.chip:hover { box-shadow: inset 0 0 0 1px var(--reality); }
  .chip.in { display: inline-flex; gap: .4rem; padding-right: 0; }
  .x { display: grid; place-items: center; width: 1.6rem; color: var(--tx-mut); }
  .x:hover { color: var(--bad); }
  .chip.add { background: none; box-shadow: none; color: var(--tx-mut); }
  .chip.add:hover { color: var(--tx-hi); box-shadow: none; }
  dl { grid-template-columns: 5.5rem 1fr; gap: .1rem 0; margin: .6rem 0 0; line-height: 1.7; }
  .scripts .by { grid-column: 1 / -1; }
  .paths { font-size: .68rem; line-height: 1.6; color: var(--tx-mut); overflow-wrap: anywhere; }
</style>
