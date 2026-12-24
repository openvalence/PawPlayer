<script>
  // Settings (Ctrl+,): what is kept in lib/prefs.js and has no place of its own on a screen, and the keys. A change acts at
  // once. A <dialog>, so it lies over whatever is on screen, keeps the focus and closes on Esc. One page to scroll, with its
  // parts named at the side; each part has its own Reset, shown when something in it is not the default.
  import { BAR, CARD, DEFAULTS, ENDS, HIDES, STEPS, WHEEL } from './lib/prefs.js';
  import { CELLS, GROUNDS, HEATS, LOOK, SCALES, THEMES, colorsOf, stopsOf } from './lib/look.js';
  import Strip from './Strip.svelte';
  import Title from './Title.svelte';
  import { COMMANDS, keyName, keyLabel, keyOf, bound, rebind } from './lib/keys.js';
  import { untrack } from 'svelte';
  let { prefs, set, onclose, part = '' } = $props(); // set(name, value); part: the one to open at

  let el, waiting = $state(''), said = $state('');
  $effect(() => { el.showModal(); if (part) untrack(() => goTo(part)); });
  const PARTS = { look: 'Look', player: 'Player', library: 'Library', keys: 'Keys' };
  let page, here = $state('look'), find = $state('');
  const goTo = (id) => { page.querySelector(`#part-${id}`).scrollIntoView({ block: 'start' }); here = id; };
  // the part whose heading passed the top last is the one being read; at the very end it is the last
  function read() {
    if (page.scrollTop + page.clientHeight >= page.scrollHeight - 2) { here = 'keys'; return; }
    for (const id of Object.keys(PARTS)) if (page.querySelector(`#part-${id}`).offsetTop <= page.scrollTop + 60) here = id;
  }
  const look = $derived(prefs.look), dress = (patch) => set('look', { ...look, ...patch });
  const OF = { player: ['end', 'hide', 'step', 'skip', 'details', 'wheel', 'glow', 'bar', 'left', 'tall', 'cells', 'span', 'ahead', 'fit', 'sim', 'simAt'], library: ['openFirst', 'card'], keys: ['keys'], look: ['look'] };
  const changed = (id) => OF[id].some((k) => JSON.stringify(prefs[k]) !== JSON.stringify(DEFAULTS[k]));
  function reset(id) { for (const k of OF[id]) set(k, DEFAULTS[k]); waiting = said = ''; }
  // a made-up script for the preview: slow, a stop, then faster to the end
  const SAMPLE = { width: 100, buckets: Array.from({ length: 120 }, (_, i) => (i > 34 && i < 42 ? 0 : Math.max(20, 60 + i * 3.4 + 60 * Math.sin(i / 5)))) };
  const wanted = $derived(find.trim().toLowerCase()), listed = $derived(Object.entries(COMMANDS).filter(([id, [name]]) => !wanted || name.toLowerCase().includes(wanted) || keyLabel(keyOf(prefs.keys, id) ?? '').toLowerCase() === wanted));
  const names = $derived(bound(prefs.keys));
  const flip = (name, all, k) => set(name, Object.keys(all).filter((x) => prefs[name].includes(x) !== (x === k)));
  function press(e) {
    if (!waiting) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { waiting = ''; return; }
    const name = keyName(e), had = names.get(name), next = rebind(prefs.keys, waiting, name);
    if (!next) { if (!/^(Shift|Control|Alt|Meta)/.test(e.key)) said = `${keyLabel(name)} cannot be changed.`; return; }
    said = had && had !== waiting ? `${COMMANDS[had][0]} has no key now.` : '';
    set('keys', next);
    waiting = '';
  }
</script>

{#snippet pick(name, options, label, title = null)}
  <div class="row" {title}><span id="set-{name}">{label}</span>
    <span class="seg" role="group" aria-labelledby="set-{name}">
      {#each options as [v, text]}<button aria-pressed={prefs[name] === v} onclick={() => set(name, v)} data-testid="set-{name}-{v}">{text}</button>{/each}
    </span></div>
{/snippet}
{#snippet check(name, label, title)}
  <label class="row" {title}><span>{label}</span><input type="checkbox" checked={prefs[name]} onchange={(e) => set(name, e.currentTarget.checked)} data-testid="set-{name}" /></label>
{/snippet}
{#snippet head(id)}
  <h3 id="part-{id}">{PARTS[id]}{#if changed(id)}<button title="Put this part back to its defaults" onclick={() => reset(id)} data-testid="{id}-reset">Reset</button>{/if}</h3>
{/snippet}

<dialog bind:this={el} {onclose} oncancel={(e) => waiting && e.preventDefault()} onkeydowncapture={press} onclick={(e) => e.target === el && el.close()} aria-label="Settings" data-testid="settings">
  <nav>
    <h2><Title text="Settings" sizes={[24]} /></h2>
    {#each Object.entries(PARTS) as [id, name]}<button class="bare" aria-current={here === id} onclick={() => goTo(id)} data-testid="part-{id}">{name}</button>{/each}
    <button class="out" onclick={() => el.close()} data-testid="settings-close">Close</button>
  </nav>
  <!-- svelte-ignore a11y_autofocus -->
  <div class="page" bind:this={page} onscroll={read} tabindex="-1" autofocus>
    <section>
      {@render head('look')}
      <div class="shown" aria-hidden="true"><Strip strip={SAMPLE} w={560} h={42} progress={0.3} /></div>
      <div class="themes" role="group" aria-label="Theme">
        {#each Object.entries(THEMES) as [k, [name]] (k)}
          <button class="bare theme" aria-pressed={look.theme === k} onclick={() => dress({ theme: k })} data-testid="set-theme-{k}">
            <span class="sw">{#each colorsOf({ ...look, theme: k }) as c}<i style:background={c}></i>{/each}</span>{name}</button>
        {/each}
      </div>
      {#if look.theme === 'custom'}
        <div class="row"><span>Colors</span><span class="inks">
          <label>Slow <input type="color" value={look.low} oninput={(e) => dress({ low: e.currentTarget.value })} data-testid="set-low" /></label>
          <label>Fast <input type="color" value={look.high} oninput={(e) => dress({ high: e.currentTarget.value })} data-testid="set-high" /></label></span></div>
      {/if}
      <div class="row"><span id="set-ground">Background</span><span class="seg" role="group" aria-labelledby="set-ground">{#each Object.entries(GROUNDS) as [k, [name]]}<button aria-pressed={look.ground === k} onclick={() => dress({ ground: k })} data-testid="set-ground-{k}">{name}</button>{/each}</span></div>
      <div class="row" title="The colors of a script's speed, on the timeline, the motion and the cards"><span id="set-heat">Speed colors</span><span class="heats" role="group" aria-labelledby="set-heat">
        {#each Object.entries(HEATS) as [k, [name]]}<button class="bare theme" aria-pressed={look.heat === k} onclick={() => dress({ heat: k })} data-testid="set-heat-{k}"><span class="ramp" style:background="linear-gradient(90deg, {stopsOf({ ...look, heat: k }).join(', ')})"></span>{name}</button>{/each}</span></div>
      <div class="row" title="Strips, sliders and meters are drawn as cells. Off, they are flat fills"><span id="set-cells">Dither</span><span class="seg" role="group" aria-labelledby="set-cells">
        <button aria-pressed={!look.dither} onclick={() => dress({ dither: false })} data-testid="set-cells-off">Off</button>
        {#each Object.entries(CELLS) as [k, name]}<button aria-pressed={look.dither && look.cell === Number(k)} onclick={() => dress({ dither: true, cell: Number(k) })} data-testid="set-cells-{k}">{name}</button>{/each}</span></div>
      <div class="row"><span id="set-scale">Interface size</span><span class="seg" role="group" aria-labelledby="set-scale">{#each SCALES as s}<button aria-pressed={look.scale === s} onclick={() => dress({ scale: s })} data-testid="set-scale-{s}">{s}%</button>{/each}</span></div>
      <label class="row" title="Off, screens, panels and buttons change at once"><span>Animations</span><input type="checkbox" checked={look.motion} onchange={(e) => dress({ motion: e.currentTarget.checked })} data-testid="set-motion" /></label>
    </section>
    <section>
      {@render head('player')}
      {@render pick('end', Object.entries(ENDS), 'At the end')}
      {@render pick('hide', HIDES.map((s) => [s, s ? `${s} s` : 'Never']), 'Hide controls after')}
      {@render pick('step', STEPS.map((s) => [s, `${s} s`]), 'Seek step')}
      {@render check('skip', 'Skip quiet parts', 'Where the script does nothing for 15 s or more, go to 2 s before its next move')}
      {@render check('details', 'Open Details with the player', 'Scripts, controls, motion and metadata beside the video')}
      {@render pick('wheel', Object.entries(WHEEL), 'Wheel over the video')}
      {@render check('glow', 'Glow', "The picture's colors in the black beside it. Full screen has none")}
      <p class="lab">The bar shows</p>
      <div class="checks">
        {#each Object.entries(BAR) as [k, name]}<label><input type="checkbox" checked={prefs.bar.includes(k)} onchange={() => flip('bar', BAR, k)} data-testid="set-bar-{k}" /> {name}</label>{/each}
      </div>
    </section>
    <section>
      {@render head('library')}
      {@render pick('openFirst', [['library', 'Library'], ['last', 'Last played']], 'Open first')}
      <p class="lab">A card shows</p>
      <div class="checks">
        {#each Object.entries(CARD) as [k, name]}<label><input type="checkbox" checked={prefs.card.includes(k)} onchange={() => flip('card', CARD, k)} data-testid="set-card-{k}" /> {name}</label>{/each}
      </div>
    </section>
    <section>
      {@render head('keys')}
      <p class="dim" role="status">{said || (waiting ? 'Press a key, or Esc to keep the old one.' : 'Shift+Esc and Pause always stop the device.')}</p>
      <input type="search" placeholder="Find a command or a key" bind:value={find} data-testid="keys-find" />
      <div class="keys">
        {#each listed as [id, [name]] (id)}
          {@const k = keyOf(prefs.keys, id)}
          <span>{name}</span>
          <button class:waiting={waiting === id} class:none={!k} title="Change the key" aria-label="{name}: {k ? keyLabel(k) : 'no key'}" onclick={() => { waiting = waiting === id ? '' : id; said = ''; }} data-testid="key-{id}">{waiting === id ? 'Press a key' : k ? keyLabel(k) : 'None'}</button>
        {:else}<p class="dim">No command matches.</p>{/each}
      </div>
      <p class="dim more">In the library, on a card: Enter plays, 1 to 5 rate and 0 clears, L adds to a list, I opens Info, Ctrl+Enter selects, Ctrl+A selects all, Ctrl+Z undoes. In the player 0 to 9 jump by tenths.</p>
    </section>
  </div>
</dialog>

<style>
  dialog { width: min(56rem, calc(100vw - 2rem)); height: min(46rem, calc(100vh - 3rem)); max-height: none; padding: 0; color: var(--tx); background: var(--bg-raised); border: 1px solid var(--line-3); }
  dialog[open] { display: grid; grid-template: minmax(0, 1fr) / 11rem minmax(0, 1fr); }
  dialog::backdrop { background: rgb(0 0 0 / .45); }
  nav { display: flex; flex-direction: column; gap: .1rem; padding: 1.1rem 0; background: var(--bg-sunken); border-right: 1px solid var(--line-1); }
  nav h2 { padding: 0 1.1rem; margin-bottom: 1rem; }
  nav .bare { padding: .5rem 1.1rem; color: var(--tx-mut); }
  nav .bare:hover { color: var(--tx-hi); }
  nav .bare[aria-current=true] { color: var(--tx-hi); box-shadow: inset 2px 0 var(--highlight); background: var(--bg-card); }
  nav .out { margin: auto 1.1rem 0; }
  .page { outline: none; position: relative; overflow-y: auto; padding: 0 1.8rem 2rem; }
  section { padding: 1.1rem 0 1.6rem; }
  section + section { border-top: 1px solid var(--line-1); }
  h3 { display: flex; align-items: center; justify-content: space-between; min-height: 2.2rem; margin: 0 0 .5rem; font-size: 1.05rem; font-weight: 500; color: var(--tx-hi); }
  h3 button { min-height: 1.8rem; }
  .shown { overflow: hidden; margin-bottom: .9rem; }
  .row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .3rem 1rem; min-height: 2.6rem; }
  .seg button { min-height: 2rem; padding: 0 .7rem; }
  .themes { display: grid; grid-template-columns: repeat(auto-fill, minmax(7.2rem, 1fr)); gap: .5rem; margin-bottom: .5rem; }
  .theme { display: grid; gap: .35rem; padding: .5rem; font-size: .85rem; color: var(--tx-mut); box-shadow: inset 0 0 0 1px var(--line-2); }
  .theme:hover { color: var(--tx-hi); box-shadow: inset 0 0 0 1px var(--line-4); }
  .theme[aria-pressed=true] { color: var(--tx-hi); box-shadow: inset 0 0 0 2px var(--tx-hi); }
  .sw { display: flex; height: 1.4rem; }
  .sw i { flex: 1; }
  .heats { display: flex; gap: .5rem; }
  .ramp { display: block; width: 4.6rem; height: .7rem; }
  .inks { display: flex; gap: 1.2rem; }
  .inks label { display: flex; align-items: center; gap: .5rem; color: var(--tx-mut); }
  .inks input { width: 3rem; height: 2rem; min-height: 0; padding: 0; border: 1px solid var(--line-3); background: none; cursor: pointer; }
  .lab { margin: .5rem 0; }
  .checks { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem 1rem; }
  .checks label { display: flex; align-items: center; gap: .5rem; }
  [type=search] { width: 100%; margin-top: .6rem; }
  .keys { display: grid; grid-template-columns: minmax(0, 1fr) 8.5rem; gap: .2rem 1rem; align-items: center; margin: .6rem 0 0; }
  .keys button { min-height: 1.9rem; padding: 0 .5rem; }
  .keys .none { color: var(--tx-mut); }
  .keys .waiting { background: var(--highlight); --tick: var(--highlight); color: var(--bg); }
  .dim { font-size: .9rem; }
  .more { margin-top: 1.2rem; }
  @media (max-width: 700px) {
    dialog[open] { grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); }
    nav { flex-direction: row; align-items: center; overflow-x: auto; padding: .5rem .6rem; border-right: 0; }
    nav h2 { display: none; }
    nav .bare { padding: .5rem .7rem; }
    nav .out { margin: 0 0 0 auto; }
    .page { padding: 0 1rem 1.5rem; }
  }
</style>
