<script>
  // A context menu at x, y, kept inside the window. items: [{label, key (shown at the right), run, on (a tick), off (greyed), id}], or null for a line.
  let { x, y, items, onclose } = $props();
  function place(n) {
    const r = n.getBoundingClientRect();
    n.style.left = `${Math.max(8, Math.min(x, innerWidth - 8 - r.width))}px`;
    n.style.top = `${Math.max(8, Math.min(y, innerHeight - 8 - r.height))}px`;
    n.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }
  function onkeydown(e) {
    const all = [...e.currentTarget.querySelectorAll('button:not(:disabled)')], i = all.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1 + all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) all[to % all.length]?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') onclose();
    else if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.key !== 'Enter' && e.key !== ' ') e.preventDefault();
    e.stopPropagation();
  }
</script>

<svelte:window onpointerdown={(e) => !e.target.closest?.('.ctx') && onclose()} onblur={onclose} onresize={onclose} />
<div class="ctx" role="menu" tabindex="-1" use:place {onkeydown} data-testid="player-menu">
  {#each items as it}
    {#if !it}<hr />{:else}
      <button class="bare" role="menuitem" disabled={it.off} onclick={() => { onclose(); it.run(); }} data-testid={it.id ? `pm-${it.id}` : null}><i>{it.on ? '✓' : ''}</i><span>{it.label}</span><kbd>{it.key ?? ''}</kbd></button>
    {/if}
  {/each}
</div>

<style>
  .ctx { position: fixed; z-index: 40; min-width: 15rem; padding: .3rem 0; background: var(--bg-raised); border: 1px solid var(--line-3); box-shadow: 0 8px 24px rgb(0 0 0 / .6); outline: none; }
  button { display: grid; grid-template-columns: 1.1rem minmax(0, 1fr) auto; gap: .4rem; align-items: baseline; width: 100%; padding: .45rem .9rem .45rem .6rem; }
  button:hover:not(:disabled), button:focus-visible { background: var(--tx-hi); color: var(--bg); outline: none; }
  i { font-style: normal; }
  kbd { margin-left: 1.6rem; font: 400 .72rem/1 var(--mono); opacity: .65; }
  hr { margin: .3rem 0; border: 0; border-top: 1px solid var(--line-2); }
</style>
