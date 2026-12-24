<script>
  // What a save writes to a Stash scene besides the pack: only the edits made here, each one listed, and nothing until the
  // person turns it on. A Stash scene edited alone (`alone`) has no pack, so there Save is this write.
  import { sameInStash } from './lib/stash.js';
  // on, create: the two switches; diff: lib/stash.js stashDiff, or null; note: what went wrong
  let { scene, alone = false, on = $bindable(false), create = $bindable(false), diff, note = '' } = $props();
  const list = (l) => l.join(', ');
  const lines = $derived(!diff ? [] : [
    diff.tags.add.length && ['Tags added', list(diff.tags.add)], diff.tags.remove.length && ['Tags removed', list(diff.tags.remove)],
    diff.studio && ['Studio', diff.studio.to ? `${diff.studio.to}${diff.studio.from ? `, was ${diff.studio.from}` : ''}` : `none, was ${diff.studio.from}`],
    diff.performers.add.length && ['Performers added', list(diff.performers.add)], diff.performers.remove.length && ['Performers removed', list(diff.performers.remove)],
  ].filter(Boolean));
  const missing = $derived(diff ? [...diff.missing.tags.map((n) => `tag ${n}`), ...(diff.missing.studio ? [`studio ${diff.missing.studio}`] : []), ...diff.missing.performers.map((n) => `performer ${n}`)] : []);
</script>

<div class="stash0" data-testid="edit-stash">
  {#if !alone}
    <label title="Save sends the edits made here to the Stash scene {scene.title}, the same video as this pack. Nothing else in Stash is changed"><span>Also update Stash</span><input type="checkbox" bind:checked={on} data-testid="edit-to-stash" /></label>
  {/if}
  {#if diff}
    <div data-testid="edit-stash-diff">
      {#if sameInStash(diff)}<p class="dim">{alone ? 'No edit yet.' : 'Stash already has these, so Save sends nothing to it.'}</p>
      {:else}
        <ul>{#each lines as [k, v]}<li><span>{k}:</span> {v}</li>{/each}</ul>
        {#if missing.length}
          <p class="warn" data-testid="edit-stash-missing">Stash has no {list(missing)}.{create ? '' : ' Left out.'}</p>
          <label title="Create the missing tags, studio and performers in Stash on Save"><span>Create them in Stash</span><input type="checkbox" bind:checked={create} data-testid="edit-stash-create" /></label>
        {/if}
      {/if}
    </div>
  {/if}
  {#if note}<p class="warn" data-testid="edit-stash-note">{note}</p>{/if}
</div>

<style>
  .stash0 { display: grid; gap: .5rem; font-size: .9rem; }
  label { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 2.2rem; color: var(--tx); cursor: pointer; }
  ul { margin: 0; padding: 0; list-style: none; line-height: 1.6; color: var(--tx-hi); overflow-wrap: anywhere; }
  li span { color: var(--tx-mut); }
  [data-testid=edit-stash-diff] { padding-left: .8rem; border-left: 2px solid var(--line-3); }
</style>
