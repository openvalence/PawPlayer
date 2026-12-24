<script>
  // The item to go on with, large, at the top of the home. Its picture fills the right side; under it, and alone when there is
  // none, lies the script's speed as a landscape of cells. The strip is a seek bar: pointed at it shows the video's frame there,
  // and a press plays from there.
  import Pic from './Pic.svelte';
  import Strip from './Strip.svelte';
  import Glyph from './Glyph.svelte';
  import { scrub } from './lib/thumbs.js';
  import { MATCH, resumeAt, scans, scriptsOf, pickedScript } from './lib/library.js';
  import { hms } from './lib/play.js';
  import { spell } from './lib/report.js';

  // room: css px kept free at the top, for the bar over it; w: the width of the page
  // onplay(frame, at): at in ms, undefined goes on where it stopped; onpick(name): a script; oninfo(); onmenu(event): a right-click
  let { item, st, card, w, room, onplay, onpick, oninfo, onmenu } = $props();
  const at = $derived(resumeAt(st, card.length)), scripts = $derived(scriptsOf(item)), pick = $derived(scripts.find((s) => s.name === pickedScript(item, st)?.name) ?? scripts[0]);
  let shot, wide = $state(0), tall = $state(0), spot = $state(null), film = null;
  const ago = (ms) => {
    const d = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86400000);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 14 ? `${d} days ago` : new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' });
  };
  const when = $derived(at ? `Continue${st?.played ? ` · played ${ago(st.played)}` : ''}` : st?.played ? `Played ${ago(st.played)}` : `New${item.added ? ` · added ${ago(item.added)}` : ''}`);
  const line = $derived([card.artist, card.length && (at ? `${spell(card.length - at)} left of ${hms(Math.round(card.length / 1000) * 1000)}` : hms(Math.round(card.length / 1000) * 1000)), item.video?.height && `${item.video.height}p`].filter(Boolean).join(' · '));
  const about = $derived(!pick ? '' : [pick.match !== undefined && MATCH[pick.match], pick.axes?.join(', '), pick.speed ? `average ${Math.round(pick.speed)}, peak ${pick.peak}` : ''].filter(Boolean).join(' · '));
  const u = (e) => { const r = e.currentTarget.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  function over(e) {
    if (e.pointerType === 'touch' || !card.length) return;
    spot = u(e);
    if (!film && scans && item.video && item.kind !== 'stash' && !item.offline) film = scrub(item, shot);
    film?.to(spot);
  }
  const leave = () => { film?.stop(); film = spot = null; };
  $effect(() => { item; return leave; });
</script>

<div class="hero" style:--room="{room}px" data-testid="hero" role="presentation" oncontextmenu={onmenu}>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="view" onclick={() => onplay(shot)} bind:clientWidth={wide} bind:clientHeight={tall}>
    {#if card.strip}<span class="land"><Strip strip={card.strip} w={wide} h={Math.round(tall * 0.72)} cell={6} /></span>{/if}
    <span class="shot" bind:this={shot}>{#key item.key}<Pic {item} field={!card.strip} />{/key}</span>
  </div>
  <div class="said">
    <p class="when">{when}</p>
    <h3 data-testid="hero-title">{card.title}</h3>
    <p class="line">{line}</p>
    {#if card.strip}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="bar" onpointermove={over} onpointerleave={leave} onclick={(e) => { const to = u(e) * (card.length ?? 0); leave(); onplay(shot, to); }} data-testid="hero-strip">
        <Strip strip={card.strip} w={Math.min(640, w)} h={42} progress={at ? card.progress : null} />
        {#if at}<i class="now" style:left="{card.progress * 100}%" data-testid="hero-at" data-p={card.progress}></i>{/if}
        {#each card.length ? st?.marks ?? [] : [] as m (m)}<i class="spotted" style:left="{(m / card.length) * 100}%"><Glyph name="mark" size={9} /></i>{/each}
        {#if spot !== null}<i class="spot" style:left="{spot * 100}%"></i><b class="num" style:left="clamp(2rem, {spot * 100}%, calc(100% - 2rem))">{hms(spot * card.length)}</b>{/if}
      </div>
    {/if}
    <div class="acts">
      <button class="go" data-key={item.key} onclick={() => onplay(shot)} data-testid="hero-play">{at ? 'Resume' : 'Play'}</button>
      {#if at}<button onclick={() => onplay(shot, 0)} data-testid="hero-over">Start over</button>{/if}
      <button onclick={oninfo} title="Show what is known of it (I)" data-testid="hero-info">Info</button>
      {#if scripts.length > 1}<select aria-label="Script" title="The script it plays with" value={pick?.name} onchange={(e) => onpick(e.currentTarget.value)} data-testid="hero-script">{#each scripts as s (s.name)}<option value={s.name}>{s.label ?? s.name}</option>{/each}</select>{/if}
      <span class="about">{about}</span>
    </div>
  </div>
</div>

<style>
  .hero { position: relative; margin: 0 -16px .4rem; padding: calc(var(--room) + 1rem) 16px 1.6rem; min-height: clamp(20rem, 52vh, 34rem); display: flex; align-items: flex-end; overflow: hidden; }
  .view { cursor: pointer; position: absolute; inset: 0 0 0 26%; container-type: size; overflow: hidden; }
  /* 16:9 and at least as large as the view, so the player opens out of it in its own shape */
  .shot { position: absolute; overflow: hidden; --w: max(100cqw, 177.8cqh); width: var(--w); height: calc(var(--w) * .5625); left: calc((100cqw - var(--w)) / 2); top: calc((100cqh - var(--w) * .5625) / 2); }
  .shot :global(video) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0; }
  .shot :global(video.on) { opacity: 1; }
  .land { position: absolute; left: 0; bottom: 0; opacity: .55; }
  .hero::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(90deg, var(--bg) 26%, color-mix(in srgb, var(--bg) 62%, transparent) 50%, transparent 80%), linear-gradient(transparent 60%, var(--bg)); }
  .said { position: relative; z-index: 1; width: 100%; pointer-events: none; }
  .said :is(.bar, .acts > *) { pointer-events: auto; }
  .when { font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--highlight); }
  h3 { max-width: 20em; margin: .7rem 0 .35rem; font-size: clamp(1.9rem, 4.2vw, 3.6rem); line-height: 1.05; font-weight: 500; letter-spacing: -.01em; color: var(--tx-hi); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .line { font-size: 1.05rem; color: var(--tx-hi); }
  .bar { position: relative; width: fit-content; max-width: 100%; margin: 1.1rem 0 1rem; padding-top: 1.2rem; cursor: pointer; }
  .bar i { position: absolute; bottom: 0; width: 2px; height: 42px; margin-left: -1px; background: var(--tx-hi); pointer-events: none; }
  .bar .spot { background: var(--highlight); }
  .bar .spotted { top: 0; bottom: auto; width: 9px; height: 9px; margin-left: -4px; line-height: 0; background: none; color: var(--highlight); }
  .bar b { position: absolute; top: 0; translate: -50% 0; font-weight: 500; line-height: 1rem; padding: 0 .3rem; color: var(--bg); background: var(--highlight); pointer-events: none; }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
  .acts .go { min-height: 2.8rem; padding: 0 2rem; font-size: .8rem; }
  .acts button:not(.go) { min-height: 2.8rem; }
  .acts select { max-width: 15rem; min-height: 2.8rem; background-color: color-mix(in srgb, var(--bg) 72%, transparent); }
  .about { font: 400 .72rem/1.5 var(--mono); color: var(--tx); }
  @media (max-width: 700px) { .view { left: 0; } .hero::after { background: linear-gradient(color-mix(in srgb, var(--bg) 40%, transparent), color-mix(in srgb, var(--bg) 72%, transparent) 55%, var(--bg)); } .about { display: none; } }
</style>
