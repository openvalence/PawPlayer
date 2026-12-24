<script>
  // Every key at once, over whatever is on screen (? opens and closes it): the player's commands in groups with the keys they have now,
  // what the pointer does on the picture, the library's own keys and the gamepad. Settings changes them.
  import Title from './Title.svelte';
  import { COMMANDS, grouped, keyCaps, keyLabel, keyOf } from './lib/keys.js';
  import { BUTTONS, commandOf } from './lib/pad.js';
  import { WHEEL } from './lib/prefs.js';
  let { prefs, onclose, onchange } = $props(); // onchange: to Settings' keys
  let el;
  $effect(() => el.showModal());
  const POINTER = $derived([
    ['Click', 'Play or pause'], ['Double-click', 'Full screen'], ['Right-click', 'Menu'], ['Wheel', prefs.wheel === 'off' ? 'Nothing' : WHEEL[prefs.wheel]], ['Ctrl+Wheel', 'Zoom at the pointer'], ['Drag', 'Move a zoomed picture'],
    ['Wheel, timeline', 'Zoom the timeline'], ['0 to 9', 'Jump by tenths'],
  ]);
  const TOUCH = [['Tap', 'Controls'], ['2 taps, a side', 'Seek'], ['Drag, right half', 'Volume'], ['Drag, left half', 'Speed'], ['Pinch', 'Zoom']];
  const CARD = [['Enter', 'Play'], ['1 to 5', 'Rate'], ['0', 'No rating'], ['L', 'Lists'], ['I', 'Info'], ['Ctrl+Enter', 'Select'], ['Ctrl+A', 'Select all'], ['Ctrl+Z', 'Undo']];
  const PADS = $derived([...Object.entries(BUTTONS).map(([k, [name]]) => [name, COMMANDS[commandOf(prefs.pad, k)]?.[0]]).filter(([, what]) => what), ['B', 'Back'], ['Triggers, Back', 'Stop the device']]);
  const touch = matchMedia('(any-pointer: coarse)').matches;
</script>

{#snippet part(name, list)}
  <section><h3>{name}</h3><dl>{#each list as [k, what]}<div><dt>{what}</dt><dd>{#each keyCaps(k) as c}<kbd>{c}</kbd>{/each}</dd></div>{/each}</dl></section>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={el} {onclose} onclick={(e) => e.target === el && el.close()} aria-label="Keys" data-testid="sheet">
  <!-- svelte-ignore a11y_autofocus -->
  <header tabindex="-1" autofocus><h2><Title text="Keys" sizes={[40]} /></h2><button onclick={onchange} data-testid="sheet-change">Change keys</button><button onclick={() => el.close()} data-testid="sheet-close">Close</button></header>
  <p class="stop"><kbd>Shift</kbd><kbd>Esc</kbd> or <kbd>Pause</kbd> stops every device, from anywhere. <kbd>Esc</kbd> does too, and goes back one step.</p>
  <div class="cols">
    {#each grouped() as [name, ids] (name)}{@render part(name, ids.map((id) => [keyLabel(keyOf(prefs.keys, id)), COMMANDS[id][0]]).filter(([k]) => k))}{/each}
    {@render part('On the picture', POINTER)}
    {#if touch}{@render part('With a finger', TOUCH)}{/if}
    {@render part('On a library card', CARD)}
    {@render part('Gamepad', PADS)}
  </div>
</dialog>

<style>
  dialog { width: min(84rem, calc(100vw - 2rem)); max-width: none; height: fit-content; max-height: calc(100vh - 2rem); padding: 0 1.8rem 1.6rem; overflow-y: auto; color: var(--tx); background: color-mix(in srgb, var(--bg) 94%, transparent); border: 1px solid var(--line-3); }
  dialog::backdrop { background: rgb(0 0 0 / .5); }
  header:focus { outline: none; }
  header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: .6rem; margin: 0 -1.8rem; padding: 1.2rem 1.8rem .8rem; background: var(--bg); }
  h2 { flex: 1; min-width: 0; }
  .stop { padding: .7rem 0 .9rem; border-block: 1px solid var(--line-2); color: var(--tx-hi); }
  .stop kbd { color: var(--bad); }
  .cols { columns: 17rem; column-gap: 2.4rem; padding-top: 1.2rem; }
  section { break-inside: avoid; margin-bottom: 1.5rem; }
  h3 { margin-bottom: .35rem; font: 500 .72rem/1.6 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--highlight); }
  dl { display: block; margin: 0; }
  dl div { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 1.85rem; }
  dl div + div { border-top: 1px solid var(--line-1); }
  dt { color: var(--tx); line-height: 1.25; }
  dd { flex: none; display: flex; gap: .25rem; }
  kbd { --t: var(--line-4); display: inline-block; min-width: 1.55rem; padding: 0 .4rem; font: 500 .72rem/1.4rem var(--mono); text-align: center; color: var(--tx-hi); white-space: nowrap;
    background: linear-gradient(var(--t) 0 0) 0 0 / 5px 1px, linear-gradient(var(--t) 0 0) 0 0 / 1px 5px, linear-gradient(var(--t) 0 0) 100% 0 / 5px 1px, linear-gradient(var(--t) 0 0) 100% 0 / 1px 5px, linear-gradient(var(--t) 0 0) 0 100% / 5px 1px, linear-gradient(var(--t) 0 0) 0 100% / 1px 5px, linear-gradient(var(--t) 0 0) 100% 100% / 5px 1px, linear-gradient(var(--t) 0 0) 100% 100% / 1px 5px; background-repeat: no-repeat; }
  .stop kbd { margin-right: .3rem; }
  @media (max-width: 700px) { dialog { padding-inline: 1rem; } header { margin-inline: -1rem; padding-inline: 1rem; } }
</style>
