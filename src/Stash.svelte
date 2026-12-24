<script>
  // Open from Stash: the scenes of a Stash server as pictures, narrowed and sorted by Stash itself, more of them as the end
  // comes near. A press plays one with its beans. The connection (StashConnect) is the whole screen until there is one.
  import { tick, untrack } from 'svelte';
  import { stashClient, sceneSession, loadStash, stashView, STASH_SORTS, PAW_TAG } from './lib/stash.js';
  import { hms, count } from './lib/play.js';
  import { ditherMask } from './lib/dither.js';
  import StashConnect from './StashConnect.svelte';
  import Names from './Names.svelte';
  import Glyph from './Glyph.svelte';

  // open: the panel is shown. It stays mounted while hidden, so the list, its place and the search are there on reopen.
  // tools: the app's own buttons
  let { open, onopen, onclose, tools } = $props();

  let conn = $state.raw({ url: '', apiKey: '' }), ready = $state(false), version = $state('');
  const client = $derived(stashClient(conn)), host = $derived(client.base.replace(/^https?:\/\//, ''));
  let connecting = $state(false);    // the connection's panel is open, over the list
  loadStash().then((s) => { conn = s; }, (e) => { error = `The kept connection could not be read: ${e?.message ?? e}`; }).finally(() => { ready = true; });

  // ---- what is listed ----
  let view = $state(stashView.get()), q = $state(''), seed = 1 + Math.floor(Math.random() * 2 ** 31);
  const NONE = { tag: null, studio: null, performer: null, scripted: false, unplayed: false };
  let f = $state.raw(NONE), pop = $state(false);
  let list = $state.raw(null);       // {count, pages, scenes, noTag, page: the last one that is in it}
  let busy = $state(false), error = $state(''), opening = $state('');
  let found = $state.raw({});        // scene id -> bean count, or null when the plugin left it out; for the client in `foundBy` only
  let foundBy = null, pluginError = $state('');
  let run = 0, asking = null;        // the newest list load, an older one is dropped; the AbortController of the plugin run in flight
  const on = $derived([f.tag && [f.tag.name, { tag: null }], f.studio && [f.studio.name, { studio: null }], f.performer && [f.performer.name, { performer: null }], f.scripted && ['Has a funscript', { scripted: false }], f.unplayed && ['Not played', { unplayed: false }]].filter(Boolean));
  const ask = (page) => client.scenes({ tagged: view.tagged, sort: view.sort, desc: view.desc, seed, q, page, tag: f.tag?.id, studio: f.studio?.id, performer: f.performer?.id, scripted: f.scripted, unplayed: f.unplayed });

  function stop() { asking?.abort(); asking = null; }
  /** The list from its start. What is there stays until the new one is, so nothing jumps. */
  async function load() {
    const me = ++run, c = client;
    if (!c.base) return;
    stop();
    if (foundBy !== c) { found = {}; foundBy = c; names = null; } // another server or key: the cached counts are not this one's
    error = ''; pluginError = ''; busy = true;
    try {
      const next = await ask(1);
      if (me !== run) return;
      list = { ...next, page: 1 };
      if (scroller) scroller.scrollTop = 0;
    } catch (e) { if (me !== run) return; error = e.message; }
    busy = false;
    if (!version) c.version().then((v) => c === client && (version = v), () => {});
    counts();
    tick().then(more);
  }
  /** The next page, once the end of the list is less than a screen away. */
  async function more() {
    if (!open || busy || error || !list || list.page >= list.pages || !end || end.getBoundingClientRect().top > innerHeight * 2) return;
    const me = run, page = list.page + 1;
    busy = true;
    try {
      const next = await ask(page);
      if (me !== run) return;
      const have = new Set(list.scenes.map((s) => s.id)); // a scene added in Stash meanwhile moves the pages by one
      list = { ...next, page, scenes: [...list.scenes, ...next.scenes.filter((s) => !have.has(s.id))] };
    } catch (e) { if (me !== run) return; error = e.message; }
    busy = false;
    counts();
    tick().then(more);
  }
  /** The bean counts of the scenes that have none yet, one plugin run at a time (mode has). */
  async function counts() {
    const c = client, ids = (list?.scenes ?? []).map((s) => s.id).filter((id) => !(id in found));
    if (!open || asking || !ids.length || foundBy !== c || pluginError) return;
    const ctl = (asking = new AbortController());
    let r = null;
    try { r = await c.has(ids, ctl.signal); } catch (e) { if (ctl.signal.aborted) return; pluginError = e.message; }
    if (ctl.signal.aborted) return;
    asking = null;
    if (r) found = { ...found, ...Object.fromEntries(ids.map((id) => [id, Number.isInteger(r[id]) ? r[id] : null])) };
    counts();
  }
  // closing stops the plugin run (Stash kills it when the request goes); reopening goes on where it was
  let place = 0, last = '';
  $effect(() => {
    if (!open) { stop(); return; }
    if (!ready) return;
    untrack(() => {
      if (!list && !error) load(); else counts();
      tick().then(() => { if (!scroller) { document.getElementById('stash-url')?.focus(); return; } scroller.scrollTop = place; (cards().find((c) => c.dataset.id === last) ?? searchEl)?.focus({ preventScroll: true }); });
    });
  });

  let typing;
  const typed = () => { clearTimeout(typing); typing = setTimeout(load, 350); };
  const look = (patch) => { if (patch.tagged === view.tagged) return; view = { ...view, ...patch }; if (patch.sort === 'random') seed = 1 + Math.floor(Math.random() * 2 ** 31); stashView.set(view); load(); };
  const narrow = (patch) => { f = { ...f, ...patch }; load(); };
  function connected(c, v) { conn = c; version = v; list = null; f = NONE; load(); }

  // every tag, studio and performer of this Stash, asked once the filters are opened
  let names = $state.raw(null), wants = $state({ tag: '', studio: '', performer: '' });
  function filters() {
    pop = !pop;
    wants = { tag: f.tag?.name ?? '', studio: f.studio?.name ?? '', performer: f.performer?.name ?? '' };
    if (pop && !names) client.names().then((n) => (names = n), () => (names = { tags: [], studios: [], performers: [] }));
  }
  const WHO = { tag: ['Tag', 'tags'], studio: ['Studio', 'studios'], performer: ['Performer', 'performers'] };
  // a name that Stash has narrows the list as soon as it is whole
  function want(k, name) {
    wants[k] = name;
    const hit = names?.[WHO[k][1]].find((x) => x.name.toLowerCase() === name.trim().toLowerCase()) ?? null;
    if (hit?.id !== f[k]?.id) narrow({ [k]: hit });
  }

  async function pick(scene) {
    if (opening) return;
    opening = scene.id; last = scene.id; error = '';
    try { onopen(await sceneSession(client, scene)); } catch (e) { error = e.message; }
    opening = '';
  }
  const beanCell = (id) => {
    const n = found[id];
    if (Number.isInteger(n)) return n ? count(n, 'bean') : 'no bean';
    return n === null || pluginError ? '?' : '…';
  };

  // ---- the keyboard: the arrows go to the nearest picture that way, Esc goes back one step ----
  let scroller = $state(null), end = $state(null), searchEl = $state(null), chip = $state(null);
  const cards = () => [...(scroller?.querySelectorAll('.scene') ?? [])];
  function arrows(e) {
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], from = e.target.closest('.scene');
    if (!way || !from || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const all = cards(), i = all.indexOf(from), top = from.offsetTop, cols = Math.max(1, all.filter((c) => c.offsetTop === all[0].offsetTop).length);
    const to = way[0] ? all[i + way[0]] : all[i + way[1] * cols] ?? (way[1] > 0 && all.at(-1).offsetTop > top ? all.at(-1) : null);
    if (to) { to.focus({ preventScroll: true }); to.scrollIntoView({ block: 'nearest' }); } else if (way[1] < 0) searchEl?.focus();
  }
  function keys(e) {
    if (!open || e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (pop) pop = false; else if (connecting) { connecting = false; chip?.focus(); } else if (e.target === searchEl && q) { q = ''; load(); } else onclose();
  }
  // resting the pointer on a picture plays Stash's own preview clip of the scene, muted
  let hover = $state(''), wait;
  const enter = (id) => { clearTimeout(wait); wait = setTimeout(() => (hover = id), 350); }, leave = () => { clearTimeout(wait); hover = ''; };
</script>

<svelte:window onkeydown={keys} onresize={() => more()} onpointerdown={(e) => { if (pop && !e.target.closest?.('.popper1')) pop = false; if (connecting && !e.target.closest?.('.popper2')) connecting = false; }} />

<section class="stash" data-testid="stash">
  <header>
    <button class="icon" title="Close Stash (Esc)" aria-label="Close Stash" onclick={onclose} data-testid="stash-close"><Glyph name="back" size={27} /></button>
    <h1 class="mark">Stash</h1>
    {#if ready && conn.url}
      <div class="popper2">
        <button class="host" bind:this={chip} aria-expanded={connecting} title="The connection: its address, API key and what works" onclick={() => (connecting = !connecting)} data-testid="stash-conn" data-state={error ? 'bad' : list ? 'ok' : 'busy'}><i class={error ? 'bad' : list ? 'ok' : ''}></i><span>{host}</span>{#if version && !error}<span class="v">{version}</span>{/if}</button>
        {#if connecting}<div class="pop1"><StashConnect {conn} onconnect={connected} ondone={() => { connecting = false; chip?.focus(); }} /></div>{/if}
      </div>
    {/if}
    <span class="tools">{@render tools?.()}</span>
  </header>

  {#if !ready}<p class="mid dim">Connecting…</p>
  {:else if !conn.url}
    <div class="mid first" data-testid="stash-first">
      <span class="field" style:mask-image={ditherMask('stash')} style:-webkit-mask-image={ditherMask('stash')}></span>
      <h2>Connect to Stash</h2>
      <StashConnect {conn} first onconnect={connected} />
    </div>
  {:else}
    <div class="bar">
      <input type="search" bind:this={searchEl} placeholder="Search titles and paths" aria-label="Search titles and paths" bind:value={q} oninput={typed} onkeydown={(e) => { if (e.key === 'Enter') { clearTimeout(typing); load(); } else if (e.key === 'ArrowDown') { e.preventDefault(); cards()[0]?.focus(); } }} data-testid="stash-q" />
      <span class="seg" role="group" aria-label="Which scenes">
        <button aria-pressed={view.tagged} title="Only the scenes tagged {PAW_TAG}" onclick={() => look({ tagged: true })} data-testid="stash-tagged">Tagged {PAW_TAG}</button>
        <button aria-pressed={!view.tagged} title="Every scene Stash has" onclick={() => look({ tagged: false })} data-testid="stash-all">All scenes</button>
      </span>
      <div class="popper1">
        <button aria-expanded={pop} onclick={filters} title="Narrow the list by tag, studio, performer and more" data-testid="stash-filter">Filter</button>
        {#if pop}
          <div class="pop1 narrow" data-testid="stash-filters">
            {#each Object.entries(WHO) as [k, [label, key]] (k)}<span>{label}</span><Names one id="stash-{k}" {label} value={wants[k]} names={(names?.[key] ?? []).map((x) => [x.name, 0])} onchange={(v) => want(k, v)} problem={names && wants[k].trim() && !names[key].some((x) => x.name.toLowerCase().includes(wants[k].trim().toLowerCase())) ? `No ${label.toLowerCase()} has this name.` : ''} />{/each}
            <label title="Scenes with a funscript beside the file in Stash"><span>Has a funscript</span><input type="checkbox" checked={f.scripted} onchange={(e) => narrow({ scripted: e.currentTarget.checked })} data-testid="stash-scripted" /></label>
            <label title="Scenes never played in Stash itself"><span>Not played in Stash</span><input type="checkbox" checked={f.unplayed} onchange={(e) => narrow({ unplayed: e.currentTarget.checked })} data-testid="stash-unplayed" /></label>
          </div>
        {/if}
      </div>
      <span class="sort">
        <select aria-label="Sort by" title="Sort by" value={view.sort} onchange={(e) => look({ sort: e.currentTarget.value, desc: STASH_SORTS[e.currentTarget.value][1] })} data-testid="stash-sort">{#each Object.entries(STASH_SORTS) as [id, [name]]}<option value={id}>{name}</option>{/each}</select>
        {#if view.sort === 'random'}<button class="icon" title="Another random order" aria-label="Another random order" onclick={() => look({ sort: 'random' })}><Glyph name="dice" /></button>
        {:else}<button class="icon" title={view.desc ? 'Highest first. Press for lowest first' : 'Lowest first. Press for highest first'} aria-label="Order: {view.desc ? 'highest' : 'lowest'} first" onclick={() => look({ desc: !view.desc })} data-testid="stash-dir"><Glyph name={view.desc ? 'down' : 'up'} /></button>{/if}
      </span>
      <p class="count" role="status" data-testid="stash-count">{list && !error && !list.noTag ? count(list.count, 'scene') : ''}</p>
      <button class="bare again" title="Ask Stash for the list again" disabled={busy} onclick={load} data-testid="stash-reload">Reload</button>
    </div>
    {#if on.length}<div class="on1">{#each on as [name, off]}<span class="chip1" data-testid="stash-on">{name}<button class="bare" title="Remove the filter" aria-label="Remove {name}" onclick={() => narrow(off)}><Glyph name="close" size={9} /></button></span>{/each}</div>{/if}
    {#if error}<div class="err" role="alert"><p data-testid="stash-error">{error}</p><button onclick={load} data-testid="stash-retry">Try again</button><button onclick={() => (connecting = true)}>Connection</button></div>{/if}
    {#if pluginError}<div class="err soft"><p data-testid="stash-plugin">The Paw plugin in Stash did not answer, so a scene marked ? may or may not have a bean: {pluginError}</p><button onclick={() => { pluginError = ''; counts(); }}>Ask again</button></div>{/if}

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="scroll1" class:wait={busy && list?.page === 1} bind:this={scroller} onscroll={() => { if (open) place = scroller.scrollTop; more(); }} onkeydown={arrows}>
      {#if !error && list && (list.noTag || !list.scenes.length)}
        <div class="mid"><p>{list.noTag ? `Stash has no tag named ${PAW_TAG}. Give it to the scenes that have a bean, and they show here and in the library.` : view.tagged && !q && !on.length ? `No scene is tagged ${PAW_TAG} yet.` : 'Nothing matches.'}</p>
          {#if view.tagged}<button onclick={() => look({ tagged: false })}>{q || on.length ? 'Look in all scenes' : 'Show all scenes'}</button>{/if}
          {#if q || on.length}<button onclick={() => { q = ''; f = NONE; load(); }}>Clear the search</button>{/if}</div>
      {/if}
      <div class="scenes1" data-testid="stash-scenes">
        {#each list?.scenes ?? [] as s (s.id)}
          <button class="scene bare" class:opening={opening === s.id} title={[s.title, s.studio, s.file?.basename].filter(Boolean).join('\n')} data-id={s.id} aria-busy={opening === s.id} onclick={() => pick(s)} onpointerenter={(e) => e.pointerType !== 'touch' && enter(s.id)} onpointerleave={leave}>
            <span class="shot" style:--field={ditherMask(s.id)}><img src={client.media(`/scene/${s.id}/screenshot`)} alt="" loading="lazy" onload={(e) => e.currentTarget.classList.add('in')} />
              {#if hover === s.id}<video src={client.media(`/scene/${s.id}/preview`)} muted autoplay loop playsinline onplaying={(e) => e.currentTarget.classList.add('in')} onerror={() => (hover = '')}></video>{/if}
              {#if s.file}<span class="len num">{hms(Math.round(s.file.durationMs / 1000) * 1000)}</span>{/if}
              {#if opening === s.id}<span class="busy1">Opening…</span>{/if}</span>
            <span class="t1">{s.title}</span>
            <span class="who">{s.studio ?? ''}</span>
            <span class="b" class:ok={found[s.id] > 0}>{beanCell(s.id)}</span>
          </button>
        {/each}
        {#if !list && !error}{#each { length: 12 } as _, i}<span class="scene ghost" aria-hidden="true"><span class="shot" style:--field={ditherMask(`g${i}`)}></span></span>{/each}{/if}
      </div>
      <p class="end" bind:this={end} role="status" data-testid="stash-more">{busy && list ? 'Loading more…' : ''}</p>
    </div>
  {/if}
</section>

<style>
  .stash { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  header { display: flex; align-items: center; gap: .6rem; padding: .7rem 16px .3rem 8px; }
  h1 { flex: none; margin-right: .8rem; }
  .tools { display: flex; flex-wrap: wrap; gap: .5rem; margin-left: auto; }
  .popper1, .popper2 { position: relative; min-width: 0; }
  .host { max-width: 100%; text-transform: none; }
  .host span { overflow: hidden; text-overflow: ellipsis; line-height: 1.5; }
  .host .v { color: var(--tx-mut); }
  .host[aria-expanded=true] .v { color: inherit; }
  .host i { flex: none; width: .55rem; height: .55rem; background: var(--line-4); }
  .host i.ok { background: var(--reality); } .host i.bad { background: var(--bad); }
  .pop1 { position: absolute; z-index: 10; top: calc(100% + 4px); left: 0; width: min(27rem, calc(100vw - 2rem)); max-height: 78vh; overflow-y: auto; padding: 1.2rem 1.3rem; background: var(--bg-raised); border: 1px solid var(--line-3); box-shadow: 0 8px 24px rgb(0 0 0 / .6); }
  .narrow { display: grid; grid-template-columns: 5.4rem minmax(0, 1fr); gap: .6rem .5rem; overflow: visible; width: min(24rem, calc(100vw - 2rem)); }
  .narrow > span { color: var(--tx-mut); font-size: .9rem; line-height: 2.2rem; }
  .narrow label { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; min-height: 2rem; font-size: .9rem; color: var(--tx); }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .7rem; padding: .5rem 16px .7rem; }
  .bar > input { flex: 1 1 12rem; max-width: 26rem; min-width: 0; }
  .bar > input:focus { border-color: var(--highlight); outline: none; }
  .sort { display: inline-flex; }
  .sort select { width: 9.5rem; }
  .count { margin-left: auto; color: var(--tx-mut); font-size: .9rem; }
  .again { padding: .4rem 0; font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); }
  .again:hover:not(:disabled) { color: var(--tx-hi); }
  .on1 { display: flex; flex-wrap: wrap; gap: .4rem; padding: 0 16px .7rem; }
  .chip1 { display: inline-flex; align-items: center; min-height: 1.8rem; padding-left: .6rem; background: var(--bg-card); box-shadow: inset 0 0 0 1px var(--line-2); color: var(--tx-hi); font-size: .88rem; }
  .chip1 button { display: grid; place-items: center; align-self: stretch; width: 1.8rem; color: var(--tx-mut); }
  .chip1 button:hover { color: var(--bad); }
  .err { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin: 0 16px .8rem; padding: .6rem .9rem; background: var(--bg-card); box-shadow: inset 4px 0 var(--bad); color: var(--tx-hi); }
  .err.soft { box-shadow: inset 4px 0 var(--warn); }
  .err p { flex: 1 1 18rem; overflow-wrap: anywhere; }
  .scroll1 { flex: 1; min-height: 0; overflow-y: auto; padding: 3px 16px 16px; }
  .scenes1 { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(15rem, 100%), 1fr)); gap: 1.1rem 14px; transition: opacity .12s; }
  .wait .scenes1 { opacity: .5; }
  .scene { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-content: start; gap: 0 .6rem; content-visibility: auto; contain-intrinsic-size: auto 12.5rem; }
  .scene:focus-visible { outline: none; }
  .shot { position: relative; grid-column: 1 / -1; aspect-ratio: 16 / 9; margin-bottom: .45rem; background: var(--bg-sunken); overflow: hidden; }
  .shot::before { content: ''; position: absolute; inset: 0; background: var(--line-2); mask: var(--field) 0 0 / 100% 100%; -webkit-mask: var(--field) 0 0 / 100% 100%; }
  .shot::after { content: ''; position: absolute; inset: 0; }
  .scene:hover .shot::after { box-shadow: inset 0 0 0 1px var(--tx-hi); }
  .scene:focus-visible .shot::after { box-shadow: inset 0 0 0 3px var(--highlight); }
  .ghost .shot::after { display: none; }
  .shot :is(img, video) { position: absolute; width: 100%; height: 100%; object-fit: cover; opacity: 0; transition: opacity .16s; }
  .shot :is(img, video):global(.in) { opacity: 1; }
  .len { position: absolute; right: 6px; bottom: 6px; padding: 0 5px; font-size: 11px; line-height: 17px; background: rgb(4 5 7 / .78); color: var(--tx-hi); }
  .busy1 { position: absolute; inset: 0; display: grid; place-items: center; background: rgb(4 5 7 / .7); color: var(--tx-hi); }
  .t1 { grid-column: 1 / -1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tx-hi); }
  .who { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .85rem; color: var(--tx-mut); }
  .b { font: 400 .68rem/1.9 var(--mono); text-transform: uppercase; color: var(--tx-mut); }
  .b.ok { color: var(--reality); }
  .end { min-height: 2.4rem; padding-top: .9rem; color: var(--tx-mut); }
  .mid { display: grid; justify-items: center; gap: .9rem; margin: auto; padding: 12vh 1rem 2rem; text-align: center; color: var(--tx); }
  .first { width: min(52rem, 100%); padding-top: 4vh; justify-items: stretch; text-align: left; overflow-y: auto; }
  .first h2 { font: 800 expanded clamp(1.4rem, 3.4vw, 2.2rem)/1.15 Archivo, 'Arial Black', sans-serif; color: var(--tx-hi); margin-bottom: .4rem; }
  .field { height: clamp(5rem, 24vh, 13rem); background: linear-gradient(90deg, var(--reality), var(--intent), var(--highlight)); opacity: .75; mask: 50% 100% / 864px 486px no-repeat; -webkit-mask: 50% 100% / 864px 486px no-repeat; }
  @media (prefers-reduced-motion: reduce) { .shot :is(img, video), .scenes1 { transition: none; } }
  @media (max-width: 620px) { header { flex-wrap: wrap; } .tools { order: 3; margin: 0; padding-left: 8px; width: 100%; } .scenes1 { grid-template-columns: repeat(auto-fill, minmax(min(10.5rem, 100%), 1fr)); } .popper1, .popper2 { position: static; } .stash { position: relative; } .pop1 { left: 1rem; right: 1rem; top: 3.4rem; width: auto; } .narrow { top: 12.2rem; } }
</style>
