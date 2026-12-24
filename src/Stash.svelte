<script>
  // Open from Stash: the connection (kept between launches, stash.js saveStash), the scene list, a scene opened as a session.
  import { untrack } from 'svelte';
  import { stashClient, sceneSession, loadStash, saveStash, writeBackDefault, PAW_TAG } from './lib/stash.js';
  import { clock } from './lib/play.js';
  import { scans } from './lib/library.js';
  import { windows } from './lib/desktop.js';
  import { ditherMask } from './lib/dither.js';
  import Title from './Title.svelte';

  // open: the panel is shown. It stays mounted while hidden, so the page, search and switch are there on reopen.
  let { open, onopen, onclose } = $props();

  let url = $state('');
  let apiKey = $state('');
  let ready = $state(false);         // the kept connection is in: saving starts only then, so it never writes over it with ''
  let tested = $state(null);         // {ok, text}
  let tagged = $state(true);
  let writeBack = $state(writeBackDefault.get());
  let q = $state('');
  let page = $state(1);
  let list = $state.raw(null);       // {count, pages, scenes, noTag}
  let error = $state('');
  let busy = $state('');
  let found = $state.raw({});        // scene id -> bean count, or null when the plugin left it out; for the client in `foundBy` only
  let foundBy = null;
  let pluginError = $state('');      // the plugin's error on this list load
  let run = 0;                       // the newest list load; an older one is dropped
  let asking = null;                 // the AbortController of the plugin run in flight

  const client = $derived(stashClient({ url, apiKey }));
  loadStash().then((s) => { url = s.url; apiKey = s.apiKey; }, () => {}).finally(() => { ready = true; });
  // kept 0.5 s after the last change, so typing an address is not a write to Credential Manager or stash.key per letter, and at once when the
  // panel closes (a scene opened), so the library shown next has it
  let unsaved = null;
  function keep() {
    const s = unsaved;
    unsaved = null;
    if (s) saveStash(s).catch((e) => { error = `The Stash connection could not be kept: ${e?.message ?? e}`; });
  }
  $effect(() => {
    const s = { url, apiKey };
    if (!ready) return;
    unsaved = s;
    const id = setTimeout(keep, 500);
    return () => clearTimeout(id);
  });
  // closing stops the plugin run (Stash kills it when the request goes); reopening asks for the rows still without a count
  $effect(() => { if (open) untrack(() => (list ? ask() : url && load(page))); else { stop(); keep(); } });

  function stop() { asking?.abort(); asking = null; }

  async function test() {
    tested = { text: 'Testing…' };
    found = {}; foundBy = client;
    try { tested = { ok: true, text: `Connected to Stash ${await client.version()}.` }; load(1); } catch (e) { tested = { ok: false, text: e.message }; }
  }

  async function load(p = page) {
    const me = ++run, c = client;
    stop(); // the old page's plugin run
    if (foundBy !== c) { found = {}; foundBy = c; } // another server or key: the cached counts are not this one's
    error = ''; pluginError = ''; busy = 'Loading scenes…';
    let next, err = '';
    try { next = await c.scenes({ tagged, q, page: p }); } catch (e) { err = e.message; }
    if (me !== run) return; // a newer load is on its way
    list = next ?? null; error = err; busy = '';
    if (next) page = p;
    ask();
  }

  async function ask() { // the bean counts of the rows that have none, in one plugin run (mode has)
    const me = run, c = client, ids = (list?.scenes ?? []).map((s) => s.id).filter((id) => !Number.isInteger(found[id]));
    if (!open || !ids.length || foundBy !== c) return;
    stop();
    const ctl = (asking = new AbortController());
    let r;
    try { r = await c.has(ids, ctl.signal); } catch (e) { if (!ctl.signal.aborted && me === run) pluginError = e.message; return; }
    if (ctl.signal.aborted || me !== run) return;
    asking = null;
    found = { ...found, ...Object.fromEntries(ids.map((id) => [id, Number.isInteger(r[id]) ? r[id] : null])) };
  }

  async function pick(scene) {
    busy = `Opening ${scene.title}…`;
    try { onopen(await sceneSession(client, scene)); } catch (e) { error = e.message; }
    busy = '';
  }

  const beanCell = (id) => {
    const n = found[id];
    if (Number.isInteger(n)) return n ? (n === 1 ? 'bean' : `${n} beans`) : 'no bean';
    return n === null || pluginError ? '?' : '…';
  };
</script>

<section class="stash" data-testid="stash">
  <div class="side0">
    <Title text="Stash" sizes={[34]} />
    <label for="stash-url">Address</label>
    <input id="stash-url" type="url" placeholder="http://localhost:9999" title="Address of the Stash server, with its port" bind:value={url} />
    <label for="stash-key">API key</label>
    <input id="stash-key" type="password" autocomplete="off" title="Stash API key, from Settings > Security in Stash" bind:value={apiKey} />
    <button class="go" title="Check the URL and API key, then list the scenes" onclick={test}>Test</button>
    {#if tested}<p class:ok={tested.ok} class:bad={tested.ok === false} data-testid="stash-test">{tested.text}</p>{/if}
    <label class="tick" title="Tick Also update Stash in the editor by default, for a pack that is the same video as a Stash scene"><span>Write tag edits back to Stash by default</span><input type="checkbox" checked={writeBack} onchange={(e) => writeBackDefault.set((writeBack = e.currentTarget.checked))} data-testid="stash-writeback" /></label>
    {#if scans && !windows}<p class="dim">The API key is kept unencrypted in stash.key in PawPlayer's data folder. Only your user account can read the file.</p>{/if}
  </div>

  <div class="main0">
    <form class="find" onsubmit={(e) => { e.preventDefault(); load(1); }}>
      <input type="search" placeholder="Search" title="Search scene titles and paths, Enter to search" bind:value={q} data-testid="stash-q" />
      <button type="submit" title="Search scene titles and paths">Search</button>
      <label class="tick" title="List only scenes tagged {PAW_TAG}"><input type="checkbox" bind:checked={tagged} onchange={() => load(1)} data-testid="stash-tagged" /> Tagged {PAW_TAG} only</label>
      <button class="shut" title="Close the Stash list" onclick={onclose} type="button">Close</button>
    </form>
    {#if error}<p class="bad" data-testid="stash-error">{error}</p>{/if}
    {#if pluginError}<p class="warn" data-testid="stash-plugin">The Paw plugin in Stash did not answer, so a row marked ? may or may not have a bean: {pluginError}</p>{/if}
    {#if list?.noTag}
      <p class="empty">Stash has no tag named {PAW_TAG}. Turn "Tagged {PAW_TAG} only" off to list every scene.</p>
    {:else if list}
      {#if !list.scenes.length}<p class="empty">No scenes.</p>{/if}
      <div class="scenes" class:wait={busy} data-testid="stash-scenes">
        {#each list.scenes as s (s.id)}
          <button class="scene bare" title="Play this scene" onclick={() => pick(s)}>
            <span class="shot" style:--field={ditherMask(s.id)}><img src={client.media(`/scene/${s.id}/screenshot`)} alt="" loading="lazy" onload={(e) => e.currentTarget.classList.add('in')} /></span>
            <span class="t">{s.title}</span>
            <span class="num">{s.file ? clock(s.file.durationMs) : ''}</span>
            <span class="b" class:ok={found[s.id] > 0}>{beanCell(s.id)}</span>
          </button>
        {/each}
      </div>
      <div class="pages">
        <button disabled={page <= 1} title="Previous page" onclick={() => load(page - 1)}>Previous</button>
        <span class="dim" data-testid="stash-page">Page {page} of {Math.max(1, list.pages)}, {list.count} {list.count === 1 ? 'scene' : 'scenes'}</span>
        <button disabled={page >= list.pages} title="Next page" onclick={() => load(page + 1)}>Next</button>
      </div>
    {:else if !busy && !error}<p class="empty">Enter the server's address and API key, then Test.</p>{/if}
    <p class="dim busy" role="status">{busy}</p>
  </div>
</section>

<style>
  .stash { display: grid; grid-template-columns: 18rem minmax(0, 1fr); gap: 2.4rem; }
  .side0 { display: flex; flex-direction: column; gap: .4rem; align-self: start; position: sticky; top: 0; }
  .side0 > label:not(.tick) { margin-top: .7rem; }
  .side0 .go { margin-top: .9rem; min-height: 2.6rem; }
  .side0 .tick { justify-content: space-between; margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--line-1); }
  label { color: var(--tx-mut); font-size: .9rem; }
  .tick { display: flex; align-items: center; gap: .6rem; }
  .find { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin-bottom: 1.1rem; }
  .find [type=search] { flex: 1 1 12rem; max-width: 30rem; min-width: 0; }
  .find .tick { margin-left: .6rem; }
  .shut { margin-left: auto; }
  .scenes { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(14rem, 100%), 1fr)); gap: 1.1rem 14px; transition: opacity .12s; }
  .scenes.wait { opacity: .5; }
  .scene { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 .6rem; }
  .shot { position: relative; grid-column: 1 / -1; aspect-ratio: 16 / 9; margin-bottom: .45rem; background: var(--bg-sunken); overflow: hidden; }
  .shot::before { content: ''; position: absolute; inset: 0; background: var(--line-2); mask: var(--field) 0 0 / 100% 100%; }
  .shot::after { content: ''; position: absolute; inset: 0; }
  .scene:hover .shot::after { box-shadow: inset 0 0 0 1px var(--tx-hi); }
  .shot img { position: absolute; width: 100%; height: 100%; object-fit: cover; opacity: 0; transition: opacity .16s; }
  .shot img:global(.in) { opacity: 1; }
  .scene:focus-visible { outline: none; }
  .scene:focus-visible .shot::after { box-shadow: inset 0 0 0 3px var(--highlight); }
  .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tx-hi); }
  .num { color: var(--tx-mut); line-height: 1.7; }
  .b { grid-column: 1 / -1; font-size: .85rem; color: var(--tx-mut); }
  .b.ok { color: var(--reality); }
  .pages { display: flex; align-items: center; gap: .8rem; margin-top: 1.4rem; }
  .busy { min-height: 1.5rem; margin-top: .6rem; }
  @media (max-width: 820px) { .stash { grid-template-columns: minmax(0, 1fr); gap: 1.4rem; } .side0 { position: static; } }
</style>
