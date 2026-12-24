<script>
  // The Stash connection: its address and API key, tried a step at a time when Connect is pressed (lib/stash.js checkStash),
  // so what is wrong is said where it is. The key is never shown, and what is kept is what was tried.
  import { checkStash, saveStash, writeBackDefault } from './lib/stash.js';
  import { untrack } from 'svelte';
  import { scans } from './lib/library.js';
  import { windows } from './lib/desktop.js';
  // conn: {url, apiKey} in use; onconnect({url, apiKey}, version): it works and is kept; first: no connection yet; ondone()
  let { conn, first = false, onconnect, ondone } = $props();
  let url = $state(untrack(() => conn.url)), apiKey = $state(untrack(() => conn.apiKey)), steps = $state.raw([]), trying = $state(false), busy = $state(false), done = $state(false), kept = $state('');
  let writeBack = $state(writeBackDefault.get());
  const NAME = { reach: 'Address', key: 'API key', tag: 'Paw tag', plugin: 'Paw plugin' }, MARK = { ok: '\u2713', warn: '!', bad: '\u00d7' };
  let run = 0;
  /** look: only what works now is shown, and nothing changes. */
  async function connect(look = false) {
    const me = ++run;
    steps = []; trying = true; busy = !look; done = false; kept = '';
    const now = { url, apiKey: apiKey.trim() }, r = await checkStash(now, (s) => me === run && (steps = s));
    if (me !== run) return;
    trying = busy = false;
    if (look) return;
    if (r.url) url = r.url;
    if (!r.ok) return;
    done = true;
    const c = { url: r.url, apiKey: now.apiKey };
    try { await saveStash(c); } catch (x) { kept = `It works, but it could not be kept for the next start: ${x?.message ?? x}`; }
    onconnect(c, r.version);
  }
  if (!untrack(() => first)) connect(true);
</script>

<form class="connect" class:first onsubmit={(e) => { e.preventDefault(); connect(); }} data-testid="stash-connect-form">
  <div class="fields">
    <label for="stash-url">Address</label>
    <!-- svelte-ignore a11y_autofocus -->
    <input id="stash-url" type="text" inputmode="url" placeholder="localhost:9999" autocomplete="off" spellcheck="false" autofocus={first} title="Address of the Stash server with its port, or any page of Stash copied from a browser" bind:value={url} />
    <label for="stash-key">API key</label>
    <input id="stash-key" type="password" autocomplete="off" placeholder="Only for a Stash with a password" title="From Settings > Security > API key in Stash" bind:value={apiKey} />
    <button class="go" type="submit" disabled={busy || !url.trim()} data-testid="stash-connect">{busy ? 'Connecting…' : 'Connect'}</button>
  </div>
  <ol aria-live="polite" data-testid="stash-test">
    {#each Object.entries(NAME) as [id, name]}
      {@const s = steps.find((x) => x.id === id)}
      <li class={s?.state ?? ''} class:now={trying && !s && steps.length === Object.keys(NAME).indexOf(id)}><i aria-hidden="true">{MARK[s?.state] ?? ''}</i><span>{s?.text ?? name}</span></li>
    {/each}
  </ol>
  {#if kept}<p class="warn">{kept}</p>{/if}
  {#if done && ondone}<button class="go list" type="button" onclick={ondone} data-testid="stash-list">Show the scenes</button>{/if}
  {#if !first}<label class="tick" title="Turn Also update Stash in the editor on by default, for a pack that is the same video as a Stash scene"><span>Write tag edits back to Stash by default</span><input type="checkbox" checked={writeBack} onchange={(e) => writeBackDefault.set((writeBack = e.currentTarget.checked))} data-testid="stash-writeback" /></label>{/if}
  {#if scans && !windows}<p class="dim">The API key is kept unencrypted in stash.key in PawPlayer's data folder. Only your user account can read the file.</p>{/if}
</form>

<style>
  .connect { display: grid; gap: 1.1rem; }
  .fields { display: grid; gap: .3rem; }
  .fields label { color: var(--tx-mut); font-size: .9rem; }
  .fields label:not(:first-child) { margin-top: .6rem; }
  .fields .go { margin-top: 1rem; min-height: 2.6rem; }
  ol { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: 1.3rem minmax(0, 1fr); gap: .7rem; color: var(--tx-ghost); font-size: .92rem; overflow-wrap: anywhere; }
  i { display: grid; place-items: center; width: 1.3rem; height: 1.3rem; box-shadow: inset 0 0 0 1px var(--line-3); font: 700 .75rem/1 var(--mono); }
  li.ok, li.warn, li.bad { color: var(--tx-hi); }
  li.ok i { background: var(--reality); color: var(--bg); } li.warn i { background: var(--warn); color: var(--bg); } li.bad i { background: var(--bad); color: var(--bg); }
  li.now { color: var(--tx); } li.now i { box-shadow: inset 0 0 0 2px var(--highlight); }
  .tick { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding-top: 1rem; border-top: 1px solid var(--line-1); color: var(--tx-mut); font-size: .9rem; }
  .list { justify-self: start; }
  p { font-size: .85rem; }
  @media (min-width: 760px) { .first { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.4rem 3rem; } .first ol { align-content: start; padding-top: 1.7rem; } }
</style>
