<script>
  // The library before there is anything in it: what it takes, where to start, and how far the first scan is.
  import Strip from './Strip.svelte';
  import { scans } from './lib/library.js';
  import { android } from './lib/desktop.js';
  // progress: {found, read, of} while a scan runs, else null
  let { loaded, folders, stashSet, progress, picking, onadd, onstash, onsources } = $props();
  let w = $state(0), h = $state(0);
  // a script made up for the page: slow, a build, a rest, fast. With a scan running it is the scan's progress bar
  const RISE = Array.from({ length: 64 }, (_, i) => { const u = i / 63; return u > 0.44 && u < 0.5 ? 0 : (60 + 330 * u) * (0.62 + 0.38 * Math.abs(Math.sin(i * 0.62))); });
  const busy = $derived(!loaded), done = $derived(progress?.of ? progress.read / progress.of : 0);
  const KINDS = [
    [['Scene.paw'], 'A pack: a video and its scripts in one file'],
    [['Scene.mp4', 'Scene.funscript'], 'A video and the beans and funscripts with its name'],
    [['Scene.bean'], 'A script alone, which plays without a picture'],
  ];
</script>

<div class="none">
  <div class="land" bind:clientWidth={w} bind:clientHeight={h}><Strip strip={{ buckets: RISE, width: 100 }} {w} {h} cell={6} progress={busy ? 1 - done : null} /></div>
  <div class="said">
    {#if busy}
      <h2>Reading the folders</h2>
      <p class="empty" role="status" data-testid="scan-progress">{!progress?.found ? 'Looking for files' : progress.of ? `${progress.read.toLocaleString()} of ${progress.of.toLocaleString()} packs and scripts read, ${progress.found.toLocaleString()} files found` : `${progress.found.toLocaleString()} files found`}</p>
      {#if progress?.of}<div class="meter0" role="progressbar" aria-label="Scan" aria-valuemin="0" aria-valuemax={progress.of} aria-valuenow={progress.read}><i style:width="{done * 100}%"></i></div>{/if}
    {:else}
      <h2>{folders.length || (stashSet && scans) ? 'Nothing to play here' : 'The library is empty'}</h2>
      <p class="empty" data-testid="lib-empty">
        {#if scans && !folders.length && !stashSet}Add a folder with your packs, or with videos and their beans and funscripts. Its subfolders are read too, and nothing in it is changed.
        {:else if scans && folders.length}No packs, beans or funscripts in {folders.length === 1 ? folders[0] : `these ${folders.length} folders`}{stashSet ? ' or tagged Paw in Stash' : ''}. A video is listed only with a bean or funscript of the same name.
        {:else if stashSet}Stash has no scene tagged Paw.
        {:else}Connect Stash, or open a file.{android ? ' Android gives an app no folder to scan, so the library has only Stash.' : ''}{/if}
      </p>
      <span class="starts">
        {#if scans}<button class="go" disabled={picking} onclick={onadd}>{folders.length ? 'Add another folder' : 'Add folder'}</button>{/if}
        {#if !stashSet}<button class:go={!scans} onclick={onstash}>Connect Stash</button>{/if}
        {#if folders.length}<button onclick={onsources}>Sources</button>{/if}
      </span>
      {#if scans}<ul>{#each KINDS as [names, what]}<li><span class="files mono">{#each names as n, i}{#if i}<span class="dim">+</span>{/if}<span class="f">{n}</span>{/each}</span><span>{what}</span></li>{/each}</ul>
        <p class="empty">A file dropped on the window plays at once, without being added.</p>{/if}
    {/if}
  </div>
</div>

<style>
  .none { position: relative; display: flex; align-items: flex-end; min-height: calc(100% + 16px); margin: 0 -16px -16px; padding: 3rem 16px 12vh; }
  .land { position: absolute; inset: auto 0 0 0; height: 62vh; overflow: hidden; opacity: .5; mask-image: linear-gradient(90deg, rgb(0 0 0 / .12) 20%, #000 90%); -webkit-mask-image: linear-gradient(90deg, rgb(0 0 0 / .12) 20%, #000 90%); }
  .said { position: relative; max-width: 44rem; }
  h2 { font-size: clamp(2rem, 5vw, 4rem); line-height: 1.05; font-weight: 500; letter-spacing: -.015em; color: var(--tx-hi); }
  .said > .empty { max-width: 36rem; margin: 1rem 0 1.4rem; font-size: 1.1rem; color: var(--tx); }
  ul + .empty.empty { margin: 1.2rem 0 0; font-size: .95rem; color: var(--tx-mut); }
  .starts { display: flex; flex-wrap: wrap; gap: .6rem; }
  .starts button { min-height: 2.8rem; padding: 0 1.4rem; }
  ul { margin: 2.4rem 0 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: 19rem minmax(0, 1fr); align-items: center; gap: .3rem 1rem; padding: .55rem 0; border-top: 1px solid var(--line-2); }
  .files { display: flex; align-items: center; gap: .5rem; }
  .f { padding: .15rem .5rem; background: var(--bg-card); box-shadow: inset 0 0 0 1px var(--line-3); color: var(--tx-hi); }
  .meter0 { width: min(30rem, 100%); height: 12px; background: var(--line-3); mask: var(--most) 0 0 / var(--cells); -webkit-mask: var(--most) 0 0 / var(--cells); }
  .meter0 i { display: block; height: 100%; background: var(--highlight); }
  @media (max-width: 1000px) { .land { opacity: .16; } }
  @media (max-width: 640px) { li { grid-template-columns: 1fr; } .none { padding-bottom: 2rem; } }
</style>
