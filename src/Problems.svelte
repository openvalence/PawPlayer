<script>
  // What is wrong in the library, each kind with what to do about it (lib/report.js problemsOf).
  import Pic from './Pic.svelte';
  // onfix(item): the editor, null when there is none for it; onfolder(path): takes a folder out
  let { list, fixes, oninfo, onfix, onfolder, onscan, scanning } = $props();
  const FEW = 6;
  let all = $state({}), copied = $state('');
  async function copy(rows, id) { try { await navigator.clipboard.writeText(rows.map((r) => r.item?.path ?? (id === 'bare' ? r.note : r.name)).join('\n')); copied = id; setTimeout(() => (copied = ''), 1500); } catch { /* no clipboard */ } }
</script>

<div class="problems" data-testid="problems">
  <header><h2>Problems</h2><button disabled={scanning} title="Read the folders again" onclick={onscan} data-testid="scan-again">{scanning ? 'Scanning' : 'Scan again'}</button></header>
  {#each list as g (g.id)}
    <section data-testid="problem" data-id={g.id}>
      <h3>{g.name} <b class="num">{g.rows.length}</b><button class="bare quiet" title="Copy the paths" onclick={() => copy(g.rows, g.id)}>{copied === g.id ? 'Copied' : 'Copy paths'}</button></h3>
      <p>{g.what}</p>
      <ul>
        {#each all[g.id] ? g.rows : g.rows.slice(0, FEW) as r}
          <li>
            <span class="pic">{#if r.item}<Pic item={r.item} strip={r.strip} />{/if}</span>
            <span class="t"><span>{r.name}</span><small>{r.note}</small></span>
            {#if g.id === 'match' && fixes(r.item)}<button onclick={() => onfix(r.item)}>{r.item.kind === 'pack' ? 'Edit pack' : 'Make a pack'}</button>{/if}
            {#if r.item}<button onclick={() => oninfo(r.item)}>Info</button>{/if}
            {#if g.id === 'offline'}<button title="Take the folder out of the library; no file is deleted" onclick={() => onfolder(r.name)}>Remove</button>{/if}
          </li>
        {/each}
      </ul>
      {#if g.rows.length > FEW}<button class="bare quiet" onclick={() => (all = { ...all, [g.id]: !all[g.id] })}>{all[g.id] ? 'Show fewer' : `Show all ${g.rows.length}`}</button>{/if}
    </section>
  {:else}<p class="empty" data-testid="no-problems">No problems. Every folder can be read, every script has its video, and no video is here twice.</p>{/each}
</div>

<style>
  .problems { max-width: 72rem; padding-bottom: 2rem; }
  header { display: flex; align-items: center; justify-content: space-between; margin: 1rem 0 .4rem; }
  h2 { margin: 0; font-size: clamp(1.7rem, 3.6vw, 3rem); line-height: 1.08; font-weight: 500; letter-spacing: -.01em; color: var(--tx-hi); }
  section { padding: 1.2rem 0; border-top: 1px solid var(--line-2); }
  h3 { display: flex; align-items: baseline; gap: .6rem; font-size: 1.15rem; font-weight: 500; color: var(--tx-hi); }
  h3 b { font-weight: 400; color: var(--warn); }
  h3 .quiet { margin-left: auto; }
  p { max-width: 46rem; margin-top: .2rem; color: var(--tx-mut); }
  ul { margin: .7rem 0 .3rem; padding: 0; list-style: none; }
  li { display: flex; align-items: center; gap: .6rem; min-height: 3.2rem; padding: .3rem 0; border-top: 1px solid var(--line-1); }
  .pic { position: relative; flex: none; width: 72px; height: 40px; overflow: hidden; background: var(--bg-sunken); }
  .t { flex: 1; min-width: 0; color: var(--tx-hi); }
  .t > * { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  small { font: 400 .72rem/1.6 var(--mono); color: var(--tx-mut); user-select: text; }
  .quiet { padding: .4rem 0; font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); }
  .quiet:hover { color: var(--tx-hi); }
  @media (max-width: 560px) { .pic { display: none; } li { flex-wrap: wrap; } .t { flex-basis: 100%; } }
</style>
