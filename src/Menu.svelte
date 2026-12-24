<script>
  // A menu or a small form at a point of the window, all of it inside whatever its size. The focus goes into it and back to
  // where it was, and the arrows go through its lines. up: it opens upwards from the point. A line is a .item button.
  import { onMount } from 'svelte';
  let { x, y, up = false, children, ...rest } = $props();
  let el, w = $state(0), h = $state(0);
  const at = (v, size, room) => Math.max(8, Math.min(v, room - 8 - size));
  onMount(() => {
    const was = document.activeElement;
    (el.querySelector('input') ?? el.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
    return () => { if (el.contains(document.activeElement) || document.activeElement === document.body) was?.focus({ preventScroll: true }); };
  });
  function keys(e) {
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!d) { if (/^Arrow/.test(e.key)) e.stopPropagation(); return; }
    e.preventDefault();
    e.stopPropagation();
    const all = [...el.querySelectorAll('.item, input, .stars button:first-child')], i = all.findIndex((b) => b === document.activeElement || (b.closest('.stars') && b.closest('.stars').contains(document.activeElement)));
    all[(i + d + all.length) % all.length]?.focus();
  }
</script>

<div class="menu" style:left="{at(x, w, innerWidth)}px" style:top="{at(up ? y - h : y, h, innerHeight)}px" role="menu" tabindex="-1" bind:this={el} bind:offsetWidth={w} bind:offsetHeight={h} onkeydown={keys} {...rest}>{@render children()}</div>

<style>
  .menu { position: fixed; z-index: 20; display: flex; flex-direction: column; min-width: 12rem; max-width: min(20rem, calc(100vw - 16px)); max-height: calc(100vh - 16px); overflow-y: auto; padding: .3rem 0; background: var(--bg-raised); border: 1px solid var(--line-3); box-shadow: 0 8px 24px rgb(0 0 0 / .6); outline: none; }
  .menu :global(.item) { flex: none; display: flex; align-items: center; gap: 1.2rem; width: 100%; padding: .5rem .9rem; }
  .menu :global(.item > :first-child) { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .menu :global(.item > .key) { font: 400 .7rem/1 var(--mono); color: var(--tx-ghost); }
  .menu :global(.item:hover), .menu :global(.item:focus-visible) { background: var(--tx-hi); color: var(--bg); outline: none; }
  .menu :global(.item:hover > .key), .menu :global(.item:focus-visible > .key) { color: inherit; }
  .menu :global(hr) { flex: none; width: 100%; height: 1px; margin: .3rem 0; border: 0; background: var(--line-2); }
  .menu :global(.about) { padding: .35rem .9rem .45rem; color: var(--tx-mut); font-size: .85rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  @media (pointer: coarse) { .menu :global(.item) { padding-block: .75rem; } }
</style>
