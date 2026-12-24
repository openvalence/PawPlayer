<script>
  // A rating, 1 to 5. A press on the one it has clears it.
  import Glyph from './Glyph.svelte';
  let { value = 0, onrate } = $props();
  let over = $state(0);
</script>

<span class="stars" role="group" aria-label="Rating" onpointerleave={() => (over = 0)}>
  {#each [1, 2, 3, 4, 5] as n}
    <button class="bare" class:on={n <= (over || value)} aria-pressed={n === value} aria-label={n === value ? 'Clear the rating' : `Rate ${n}`} title={n === value ? 'Clear the rating (0)' : `Rate ${n} (${n})`}
      onpointerenter={() => (over = n)} onclick={() => { over = 0; onrate(n === value ? 0 : n); }} data-testid="stars-{n}"><Glyph name="star" /></button>
  {/each}
</span>

<style>
  .stars { display: inline-flex; }
  button { display: grid; place-items: center; width: 1.7rem; height: 2.2rem; color: var(--line-4); }
  button.on { color: var(--highlight); }
  button:focus-visible { outline-offset: -2px; }
  @media (pointer: coarse) { button { width: 2.2rem; height: 2.75rem; } }
</style>
