<script>
  // Settings (Ctrl+,): what is kept in lib/prefs.js and has no place of its own on a screen, and the keys. A change acts at
  // once. A <dialog>, so it lies over whatever is on screen, keeps the focus and closes on Esc. One page to scroll, with its
  // parts named at the side; each part has its own Reset, shown when something in it is not the default. The search goes over
  // the page as it stands: a row is what its words and its tooltip say, so a new row is found without being listed anywhere.
  import { BAR, CARD, DEFAULTS, ENDS, HIDES, LEAVE, STEPS, WHEEL, prefsFrom, prefsText } from './lib/prefs.js';
  import { CELLS, GROUNDS, HEATS, LOOK, SCALES, THEMES, colorsOf, stopsOf } from './lib/look.js';
  import Glyph from './Glyph.svelte';
  import Preview from './Preview.svelte';
  import Title from './Title.svelte';
  import { COMMANDS, grouped, keyName, keyLabel, keyOf, bound, rebind } from './lib/keys.js';
  import { BUTTONS, commandOf, padReader } from './lib/pad.js';
  import { android } from './lib/desktop.js';
  import { tick, untrack } from 'svelte';
  let { prefs, set, onall, onclose, part = '' } = $props(); // set(name, value); onall(prefs): all of them at once; part: the one to open at

  let el, waiting = $state(''), said = $state('');
  $effect(() => { el.showModal(); if (part) untrack(() => goTo(part)); });
  const PARTS = { look: 'Look', player: 'Player', library: 'Library', keys: 'Keys', pad: 'Gamepad', file: 'Backup' };
  let page, here = $state('look'), find = $state('');
  const goTo = async (id) => { if (find) { find = ''; await tick(); } page.querySelector(`#part-${id}`).scrollIntoView({ block: 'start' }); here = id; };
  // the part whose heading passed the top last is the one being read; at the very end it is the last
  function read() {
    if (page.scrollTop + page.clientHeight >= page.scrollHeight - 2) { here = 'file'; return; }
    for (const id of Object.keys(PARTS)) if (page.querySelector(`#part-${id}`).offsetTop <= page.scrollTop + 60) here = id;
  }
  const look = $derived(prefs.look), dress = (patch) => set('look', { ...look, ...patch });
  const OF = { player: ['end', 'hide', 'step', 'skip', 'details', 'wheel', 'glow', 'bar', 'left', 'tall', 'cells', 'span', 'lens', 'ahead', 'fit', 'sim', 'simAt', 'leave', 'mini', 'deck', 'cue', 'subs'], library: ['openFirst', 'card', 'count'], keys: ['keys'], pad: ['pad'], look: ['look'], file: [] };
  const changed = (id) => OF[id].some((k) => JSON.stringify(prefs[k]) !== JSON.stringify(DEFAULTS[k]));
  function reset(id) { for (const k of OF[id]) set(k, DEFAULTS[k]); waiting = said = ''; }
  // ---- the search: every row of the page whose words hold all of what is typed; a key alone finds what has it ----
  let hits = $state(1);
  $effect(() => {
    const q = find.trim().toLowerCase();
    prefs;
    let n = 0;
    for (const part of page.querySelectorAll('section')) {
      const whole = !!q && part.querySelector('h3').firstChild.textContent.toLowerCase().includes(q);
      let any = 0;
      for (const row of part.querySelectorAll('.row, .found')) {
        const text = `${row.dataset.find ?? row.textContent} ${row.title}`.toLowerCase(), on = !q || whole || row.dataset.key === q || (q.length > 1 && q.split(/\s+/).every((x) => text.includes(x)));
        row.hidden = !on;
        any += on;
      }
      for (const g of part.querySelectorAll('.group')) g.hidden = !g.querySelector('.row:not([hidden]), .found:not([hidden])');
      for (const x of part.querySelectorAll('.unfound')) x.hidden = !!q;
      part.hidden = !any;
      n += any;
    }
    hits = n;
  });
  $effect(() => { if (find) page.scrollTop = 0; });
  // ---- a gamepad: the button pressed now, so it can be found on the page ----
  let pressed = $state(''), pads = $state(0);
  $effect(() => {
    const read = padReader();
    let id = 0, off;
    const poll = (ts) => {
      const l = navigator.getGamepads().filter(Boolean), k = read(l, ts).find((x) => Object.hasOwn(BUTTONS, x));
      pads = l.length;
      if (k) { pressed = k; clearTimeout(off); off = setTimeout(() => (pressed = ''), 700); page.querySelector(`[data-pad="${k}"]`)?.scrollIntoView({ block: 'nearest' }); }
      id = l.length ? requestAnimationFrame(poll) : 0;
    };
    const on = () => { id ||= requestAnimationFrame(poll); };
    on();
    addEventListener('gamepadconnected', on);
    return () => { removeEventListener('gamepadconnected', on); cancelAnimationFrame(id); clearTimeout(off); };
  });
  // ---- a file of them ----
  let filed = $state(''), was = $state.raw(null), pickFile;
  function all(next, text) { was = prefs; onall(next); filed = text; waiting = said = ''; }
  async function save() {
    const file = new Blob([prefsText(prefs)], { type: 'application/json' }), name = 'pawplayer-settings.json';
    try {
      if (window.showSaveFilePicker) {
        const to = await (await window.showSaveFilePicker({ suggestedName: name, types: [{ accept: { 'application/json': ['.json'] } }] })).createWritable();
        await to.write(file);
        await to.close();
        filed = 'Saved';
        return;
      }
    } catch (e) { if (e.name === 'AbortError') return; }
    const url = URL.createObjectURL(file), a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    filed = `${name} is in Downloads`;
  }
  async function use(file) {
    if (!file) return;
    try { all(prefsFrom(await file.text()), `${file.name} is loaded`); } catch (e) { was = null; filed = e.message; }
  }
  const MARKS = { seek: 'seekf', volume: 'sound', loop: 'loop', mark: 'mark', subs: 'subs', shot: 'shot', top: 'top' }; // a button's glyph; the rest are words
  const names = $derived(bound(prefs.keys));
  const flip = (name, all, k) => set(name, Object.keys(all).filter((x) => prefs[name].includes(x) !== (x === k)));
  function press(e) {
    if (!waiting) {
      if (e.key === '/' && !e.target.matches('input, select')) { e.preventDefault(); page.parentElement.querySelector('[type=search]').focus(); }
      if (e.key === 'Escape' && find) { e.preventDefault(); e.stopPropagation(); find = ''; }
      return;
    }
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

<dialog bind:this={el} {onclose} oncancel={(e) => { if (waiting || find) { e.preventDefault(); find = ''; } }} onkeydowncapture={press} onclick={(e) => e.target === el && el.close()} aria-label="Settings" data-testid="settings">
  <nav>
    <h2><Title text="Settings" sizes={[24]} /></h2>
    <input type="search" placeholder="Search" title="A setting, a command or a key (/)" aria-label="Search the settings" bind:value={find} data-testid="set-find" />
    {#each Object.entries(PARTS) as [id, name]}<button class="bare" aria-current={!find && here === id} onclick={() => goTo(id)} data-testid="part-{id}">{name}</button>{/each}
    <button class="out" onclick={() => el.close()} data-testid="settings-close">Close</button>
  </nav>
  <!-- svelte-ignore a11y_autofocus -->
  <div class="page" bind:this={page} onscroll={read} tabindex="-1" autofocus>
    <section>
      {@render head('look')}
      <div class="unfound"><Preview {prefs} /></div>
      <div class="themes found" role="group" aria-label="Theme" data-find="theme colors look {Object.values(THEMES).map(([n]) => n).join(' ')}">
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
      {@render pick('leave', Object.entries(LEAVE), 'Back to the library', 'What Esc and the back button do with the video. The mini player plays on in a corner of the library')}
      {@render check('glow', 'Glow', "The picture's colors in the black beside it. Full screen has none")}
      <div class="group"><p class="lab">The bar shows</p>
      <div class="chips">
        {#each Object.entries(BAR) as [k, name]}<button class="bare chip found" aria-pressed={prefs.bar.includes(k)} data-find="bar button {name}" onclick={() => flip('bar', BAR, k)} data-testid="set-bar-{k}">{#if MARKS[k]}<Glyph name={MARKS[k]} />{:else}<b class="num">{k === 'speed' ? '1x' : 'Ab'}</b>{/if}<span>{name}</span></button>{/each}
      </div></div>
    </section>
    <section>
      {@render head('library')}
      {@render pick('openFirst', [['library', 'Library'], ['last', 'Last played']], 'Open first')}
      {@render check('count', 'Count the time played', 'For Statistics in the library, kept on this PC only. Clear it there')}
      <div class="group"><p class="lab">A card shows</p>
      <div class="checks">
        {#each Object.entries(CARD) as [k, name]}<label class="found"><input type="checkbox" checked={prefs.card.includes(k)} onchange={() => flip('card', CARD, k)} data-testid="set-card-{k}" /> {name}</label>{/each}
      </div></div>
    </section>
    <section>
      {@render head('keys')}
      <p class="dim" role="status">{said || (waiting ? 'Press a key, or Esc to keep the old one.' : 'Shift+Esc and Pause always stop the device.')}</p>
      {#each grouped() as [group, ids] (group)}
        <div class="group"><p class="lab">{group}</p>
        {#each ids as id (id)}
          {@const k = keyOf(prefs.keys, id)}
          <div class="key found" data-key={k ? keyLabel(k).toLowerCase() : null}><span>{COMMANDS[id][0]}</span>
          <button class:waiting={waiting === id} class:none={!k} title="Change the key" aria-label="{COMMANDS[id][0]}: {k ? keyLabel(k) : 'no key'}" onclick={() => { waiting = waiting === id ? '' : id; said = ''; }} data-testid="key-{id}">{waiting === id ? 'Press a key' : k ? keyLabel(k) : 'None'}</button></div>
        {/each}</div>
      {/each}
      <p class="dim more unfound">In the library, on a card: Enter plays, 1 to 5 rate and 0 clears, L adds to a list, I opens Info, Ctrl+Enter selects, Ctrl+A selects all, Ctrl+Z undoes. In the player 0 to 9 jump by tenths.</p>
    </section>
    <section>
      {@render head('pad')}
      <p class="dim unfound">{pads ? 'Press a button to find it here.' : 'With a gamepad connected, a press shows its button here.'} B always goes back, and the triggers and Back stop the device.</p>
      {#each Object.entries(BUTTONS) as [k, [name]] (k)}
        <label class="row" class:lit={pressed === k} data-pad={k} data-find="gamepad button {name} {COMMANDS[commandOf(prefs.pad, k)]?.[0] ?? ''}"><span>{name}</span>
          <select value={commandOf(prefs.pad, k)} onchange={(e) => { const { [k]: _, ...rest } = prefs.pad, v = e.currentTarget.value; set('pad', v === BUTTONS[k][1] ? rest : { ...rest, [k]: v }); }} data-testid="pad-{k}">
            <option value="">Nothing</option>{#each grouped() as [group, ids] (group)}<optgroup label={group}>{#each ids as id (id)}<option value={id}>{COMMANDS[id][0]}</option>{/each}</optgroup>{/each}</select></label>
      {/each}
    </section>
    <section>
      {@render head('file')}
      <p class="dim" role="status">{filed || 'Every choice on this page, for another PC or to keep. The library, the device and Stash are not in it.'}{#if was}<button onclick={() => { onall(was); was = null; filed = 'The settings before that are back'; }} data-testid="file-undo">Undo</button>{/if}</p>
      {#if !android}<div class="row" data-find="save export settings file backup"><span>Save the settings as a file</span><button onclick={save} data-testid="file-save">Save</button></div>{/if}
      <div class="row" data-find="open import settings file backup"><span>Load the settings from a file</span><button onclick={() => pickFile.click()} data-testid="file-use">Open</button></div>
      <div class="row" data-find="reset everything defaults"><span>Reset every setting to its default</span><button onclick={() => all(DEFAULTS, 'Every setting is at its default')} data-testid="file-reset">Reset all</button></div>
      <input bind:this={pickFile} type="file" accept=".json" hidden onchange={(e) => { use(e.currentTarget.files[0]); e.currentTarget.value = ''; }} data-testid="file-input-settings" />
    </section>
    {#if !hits}<p class="dim nothing" role="status">No setting matches.</p>{/if}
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
  [hidden] { display: none !important; }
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
  .lab { margin: .7rem 0 .5rem; font: 500 .72rem/1.6 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); }
  .checks { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem 1rem; }
  .checks label { display: flex; align-items: center; gap: .5rem; }
  nav [type=search] { width: auto; margin: 0 1.1rem .8rem; min-height: 2rem; padding: 0 .1rem; background: none; }
  .key { display: grid; grid-template-columns: minmax(0, 1fr) 8.5rem; gap: 1rem; align-items: center; min-height: 2.15rem; }
  .key button { min-height: 1.9rem; padding: 0 .5rem; }
  .key .none { color: var(--tx-mut); }
  .key .waiting { background: var(--highlight); --tick: var(--highlight); color: var(--bg); }
  .group + .group { margin-top: .9rem; }
  .chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(7rem, 1fr)); gap: .5rem; }
  .chip { display: grid; gap: .55rem; justify-items: start; padding: .6rem .7rem; font-size: .85rem; color: var(--tx-mut); box-shadow: inset 0 0 0 1px var(--line-2); }
  .chip :global(svg), .chip b { height: 18px; font: 500 .85rem/18px var(--mono); opacity: .55; }
  .chip:hover { color: var(--tx-hi); box-shadow: inset 0 0 0 1px var(--line-4); }
  .chip[aria-pressed=true] { color: var(--tx-hi); box-shadow: inset 0 0 0 2px var(--tx-hi); }
  .chip[aria-pressed=true] :global(svg), .chip[aria-pressed=true] b { opacity: 1; }
  .row select { max-width: 17rem; }
  .row.lit { background: var(--highlight); color: var(--bg); box-shadow: 0 0 0 .4rem var(--highlight); }
  .dim button { min-height: 1.7rem; margin-left: .8rem; }
  .nothing { padding: 1.6rem 0; }
  .dim { font-size: .9rem; }
  .more { margin-top: 1.2rem; }
  @media (max-width: 700px) {
    dialog[open] { grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); }
    nav { flex-flow: row wrap; align-items: center; padding: .6rem .6rem 0; border-right: 0; border-bottom: 1px solid var(--line-1); }
    nav h2 { display: none; }
    nav::before { content: ''; order: -1; flex-basis: 100%; }
    nav [type=search] { order: -3; flex: 1; min-width: 0; margin: 0 .8rem .3rem .4rem; }
    nav .out { order: -2; margin: 0 .2rem .3rem 0; }
    nav .bare { padding: .5rem .4rem; font-size: .9rem; }
    nav .bare[aria-current=true] { background: none; box-shadow: inset 0 -2px var(--highlight); }
    .page { padding: 0 1rem 1.5rem; }
  }
</style>
