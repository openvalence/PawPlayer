<script>
  // A list's cover: the pictures of its first four items, or one when it has fewer.
  import Pic from './Pic.svelte';
  import { ditherMask } from './lib/dither.js';
  let { items, name } = $props();
  const four = $derived(items.length > 3 ? items.slice(0, 4) : items.slice(0, 1));
</script>

<span class="cover" class:four={four.length > 1}>
  {#each four as item (item.key)}<span class="p"><Pic {item} /></span>{:else}<span class="none" style:mask-image={ditherMask(name)} style:-webkit-mask-image={ditherMask(name)}></span>{/each}
</span>

<style>
  .cover { position: relative; display: grid; aspect-ratio: 16 / 9; overflow: hidden; background: var(--bg-sunken); }
  .four { grid-template: 1fr 1fr / 1fr 1fr; gap: 2px; }
  .p { position: relative; overflow: hidden; }
  .none { background: var(--line-3); mask-size: cover; -webkit-mask-size: cover; }
</style>
