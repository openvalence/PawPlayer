<script module>
  /** The height of a card w css px wide: a tile is its 16:9 picture with everything on it; a shelf card has its strip, title
   *  and artist under the picture. */
  export const cardHeight = (mode, w) => Math.round((w * 9) / 16) + (mode === 'shelf' ? 60 : 0);
</script>

<script>
  // One library item as a card, in one of two shapes: 'tile' (the wall) or 'shelf'. Its size is given, so the grid's rows
  // are exact and nothing moves as pictures arrive. The strip is the script's speed along the video, lit as far as it has
  // been played. What a card shows is Settings' choice (details); the scripts, axes and tags show while it is pointed at.
  import { untrack } from 'svelte';
  import Strip from './Strip.svelte';
  import Pic from './Pic.svelte';
  import Glyph from './Glyph.svelte';
  import { scrub } from './lib/thumbs.js';
  import { count } from './lib/play.js';
  import { MATCH, scans } from './lib/library.js';
  import { parts } from './lib/search.js';

  // onopen(item, frame, event): a press on it; words: what is searched for, marked in the title and the artist
  let { item, card, w, mode = 'tile', left = false, selected = false, details, words = '', onopen } = $props();
  let hover = $state(false), moving = $state(false);
  const shows = (k) => details.includes(k);
  const hms = (ms) => {
    const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  };
  const togo = (ms) => (ms < 60000 ? `${Math.ceil(ms / 1000)} s left` : `${Math.round(ms / 60000)} min left`);
  const scripts = $derived([card.beans === null ? '? beans' : card.beans ? count(card.beans, 'bean') : '', card.funscripts ? count(card.funscripts, 'funscript') : ''].filter(Boolean).join(', '));
  const facts = $derived([shows('artist') && card.artist, shows('scripts') && scripts, shows('axes') && card.axes.join(', ')].filter(Boolean).join(' · '));
  // at most 3 tags, the rest counted
  const chips = $derived(shows('tags') ? card.tags.slice(0, card.tags.length > 3 ? 2 : 3) : []);
  const more = $derived(shows('tags') ? card.tags.length - chips.length : 0);
  const tip = $derived([item.title, card.artist, card.tags.join(', '), ...(item.names ?? []), item.folder ?? (item.kind === 'stash' ? 'Stash' : ''), card.match !== undefined && MATCH[card.match]].filter(Boolean).join('\n'));
  const progress = $derived(shows('progress') ? card.progress : null);
  const time = $derived(!shows('length') || !card.length ? '' : left && card.progress ? togo(card.length * (1 - card.progress)) : hms(card.length));
  // while the pointer rests on the card a Stash scene's preview clip plays, muted; a local video shows the frame at the
  // pointer's place along the card (lib/thumbs.js scrub), marked on the strip
  let wait, film = null, frame, x = 0, spot = $state(null);
  const enter = () => { if (shows('preview') && item.preview) wait = setTimeout(() => (hover = true), 350); };
  function over(e) {
    if (e.pointerType === 'touch' || !shows('preview') || item.preview || !item.video || !scans) return;
    x = e.clientX;
    wait = setTimeout(() => { film = scrub(item, frame); look(); }, 140); // long enough that a pointer on its way past opens no file
  }
  function look() { const r = frame.getBoundingClientRect(); film.to(spot = Math.min(1, Math.max(0, (x - r.left) / r.width))); }
  function move(e) { x = e.clientX; if (film) look(); }
  const leave = () => { clearTimeout(wait); film?.stop(); film = spot = null; hover = false; moving = false; };
  $effect(() => leave);
  // while the cards change size the strip is stretched, and drawn once they have stopped
  let sw = $state(untrack(() => w));
  $effect(() => { if (w === sw) return; const to = w, id = setTimeout(() => (sw = to), 120); return () => clearTimeout(id); });
</script>

<button class="lcard bare {mode}" style:width="{w}px" style:height="{cardHeight(mode, w)}px" title={tip} class:selected class:left onclick={(e) => { leave(); onopen(item, frame, e); }}
  onmouseenter={enter} onpointerenter={over} onpointermove={move} onpointerleave={leave} onfocus={enter} onblur={leave}
  data-testid="card" data-key={item.key} data-match={card.match === undefined ? null : String(card.match)}>
  <span class="pic" style:height="{Math.round((w * 9) / 16)}px">
    <span class="frame" bind:this={frame}>
      <Pic {item} strip={card.strip} />
      {#if hover}<video src={item.preview} muted autoplay loop playsinline class:on={moving} onplaying={() => (moving = true)} onerror={() => (hover = false)}></video>{/if}
    </span>
    <span class="more">
      <span data-testid="card-facts">{facts}</span>
      {#if chips.length}<span class="chips" data-testid="card-tags">{#each chips as t}<span class="chip">{t}</span>{/each}{#if more}<span class="chip">+{more}</span>{/if}</span>{/if}
    </span>
    {#if selected}<span class="sel" data-testid="card-selected"><Glyph name="check" /><span class="unseen">Selected</span></span>{/if}
    <span class="marks">
      {#if card.seen}<span title="Watched" data-testid="card-seen">✓</span>{/if}
      {#if card.stars}<span class="rate num" title="Rated {card.stars} of 5" data-testid="card-stars">{card.stars}<Glyph name="star" size={9} /></span>{/if}
      {#if card.fav}<span class="fav" title="Favourite" data-testid="card-fav">♥</span>{/if}
      {#if !item.video}<span>No video</span>{/if}
      {#if card.match === null}<span class="warn" title="The bean was made for another video">No match</span>{/if}
      {#if card.error}<span class="bad">{card.error}</span>{/if}
      {#if card.offline}<span class="warn">Folder offline</span>{/if}
    </span>
    {#if mode === 'tile'}<span class="cap"><span class="t">{@render marked(card.title)}</span></span>{/if}
    {#if time}<span class="len num">{time}</span>{/if}
    {#if mode === 'tile'}{@render strip()}{/if}
  </span>
  {#if mode === 'shelf'}
    {@render strip()}
    <span class="t">{@render marked(card.title)}</span>
    <span class="a">{@render marked(card.artist ?? '')}</span>
  {/if}
</button>

{#snippet marked(text)}{#if words}{#each parts(text, words) as [s, hit]}{#if hit}<mark>{s}</mark>{:else}{s}{/if}{/each}{:else}{text}{/if}{/snippet}
{#snippet strip()}
  <span class="lstrip">
    {#if shows('strip') && card.strip}<Strip strip={card.strip} w={sw} h={9} {progress} data-testid="card-strip" />{/if}
    {#if spot !== null}<span class="prog spot" style:left="{spot * 100}%"></span>{/if}
    {#if progress}<span class="prog" style:left="{progress * 100}%" data-testid="progress" data-p={progress}></span>{/if}
  </span>
{/snippet}

<style>
  .lcard { display: block; padding: 0; text-align: left; background: none; border: 0; overflow: hidden; }
  .pic { position: relative; display: block; overflow: hidden; background: var(--bg-sunken); }
  .frame { position: absolute; inset: 0; overflow: hidden; background: var(--bg-sunken); }
  .frame :global(video) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; opacity: 0; transition: opacity .16s; }
  .frame :global(video.on) { opacity: 1; }
  /* pointed at or focused: a frame round the picture, drawn inside it so nothing moves */
  .pic::after { content: ''; position: absolute; inset: 0; pointer-events: none; }
  .lcard:hover .pic::after { box-shadow: inset 0 0 0 1px var(--tx-hi); }
  .lcard:focus-visible { outline: none; }
  .lcard.selected .pic::after { box-shadow: inset 0 0 0 2px var(--highlight); }
  .lcard:focus-visible .pic::after { box-shadow: inset 0 0 0 3px var(--highlight); }
  .sel { position: absolute; z-index: 1; left: 0; top: 0; display: grid; place-items: center; width: 1.7rem; height: 1.7rem; background: var(--highlight); color: var(--bg); }
  .cap { position: absolute; left: 0; right: 0; bottom: 0; padding: 1.8rem 10px 14px; background: linear-gradient(transparent, rgb(4 5 7 / .88)); }
  .t { display: block; color: var(--tx-hi); font-size: 14px; line-height: 19px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cap .t { font-weight: 500; padding-right: 4rem; }
  .left .cap .t { padding-right: 6rem; }
  .shelf > .t { margin-top: 7px; padding-right: .4rem; }
  .a { display: block; height: 18px; font-size: 13px; line-height: 18px; color: var(--tx-mut); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .len { position: absolute; right: 8px; bottom: 14px; font-size: 11px; line-height: 19px; color: var(--tx-hi); }
  .shelf .len { right: 6px; bottom: 6px; padding: 0 5px; line-height: 17px; background: rgb(4 5 7 / .78); }
  .lstrip { position: relative; display: block; height: 9px; }
  .lstrip > :global(canvas) { width: 100% !important; }
  mark { background: var(--highlight); color: var(--bg); }
  .tile .lstrip { position: absolute; left: 0; right: 0; bottom: 0; }
  .prog { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--tx-hi); }
  .marks { position: absolute; right: 6px; top: 6px; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; max-width: 60%; font-size: 11px; line-height: 17px; }
  .marks > span { padding: 0 5px; background: rgb(4 5 7 / .78); }
  .marks .fav { color: var(--highlight); }
  .marks .rate { display: flex; align-items: center; gap: 3px; font-size: inherit; color: var(--tx-hi); }
  .prog.spot { background: var(--highlight); }
  .more { position: absolute; left: 0; right: 0; top: 0; padding: 7px 10px 1.6rem; display: grid; gap: 4px; font-size: 12px; line-height: 16px; color: var(--tx-hi);
    background: linear-gradient(rgb(4 5 7 / .85), transparent); opacity: 0; transition: opacity .12s; }
  .more > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lcard:hover .more, .lcard:focus-visible .more { opacity: 1; }
  .selected .more { padding-left: calc(1.7rem + 8px); }
  .lcard:hover .marks, .lcard:focus-visible .marks { opacity: 0; }
  .chips { display: flex; gap: 3px; }
  .chip { flex: 0 1 auto; min-width: 1.8em; overflow: hidden; text-overflow: ellipsis; padding: 0 5px; background: rgb(255 255 255 / .14); }
  @media (pointer: coarse) { .more { opacity: 1; } .marks { top: auto; bottom: 2.6rem; } }
  @media (prefers-reduced-motion: reduce) { .frame :global(video), .more { transition: none; } }
</style>
