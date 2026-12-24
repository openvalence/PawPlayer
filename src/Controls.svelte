<script>
  // The presets and controls of each document, as things to turn while the video plays. A change re-evaluates the script at once.
  // A tick under a slider is the preset's own value; a value moved from it is lit.
  import { controlValues } from './vendor/paw.js';
  import Bar from './Bar.svelte';

  let { docs, opts = $bindable([]) } = $props();

  const shown = (doc, o) => { try { return controlValues(doc, o || {}); } catch { return {}; } };
  const set = (i, patch) => { const o = [...opts]; o[i] = { preset: null, controls: {}, ...o[i], ...patch }; opts = o; };
  const setPreset = (i, id) => set(i, { preset: id || null, controls: {} });
  const setControl = (i, id, v) => set(i, { controls: { ...(opts[i]?.controls || {}), [id]: v } });
  const has = (d) => d.controls?.length || d.presets?.length;
  const moved = $derived(opts.some((o) => Object.keys(o?.controls ?? {}).length));
  // a few short choices are side by side, more are a list
  const few = (list) => list.length < 5 && list.join('').length < 26;
  const digits = (c) => Math.min(3, (String(c.step ?? (c.max - c.min) / 100).split('.')[1] ?? '').length);
</script>

{#if docs.some(has)}<section><h2>Controls{#if moved}<button title="Every control back to its preset" onclick={() => (opts = opts.map((o) => o && { ...o, controls: {} }))} data-testid="controls-reset">Reset</button>{/if}</h2>
{#each docs as doc, i}
  {#if has(doc)}
    {@const v = shown(doc, opts[i])}
    {@const was = shown(doc, { preset: opts[i]?.preset ?? null })}
    <div class="desk" data-testid="controls">
      {#if docs.length > 1}<p class="doc">Document {i + 1}</p>{/if}
      {#if doc.presets?.length}
        <div class="line"><label for="preset{i}">Preset</label>
          <select id="preset{i}" title="Named set of control values from the document" value={opts[i]?.preset ?? doc.defaultPreset ?? ''} onchange={(e) => setPreset(i, e.currentTarget.value)}>
            {#if doc.defaultPreset == null}<option value="">none</option>{/if}
            {#each doc.presets as p}<option value={p.id}>{p.label ?? p.id}</option>{/each}
          </select></div>
      {/if}
      {#each doc.controls || [] as c}
        {@const id = `c${i}${c.id}`}
        {#if c.type === 'number'}
          <div class="fader" class:moved={v[c.id] !== was[c.id]}><label for={id}>{c.label ?? c.id}</label><b class="num">{v[c.id].toFixed(digits(c))}</b>
            <Bar {id} w={0} h={15} min={c.min} max={c.max} step={c.step ?? (c.max - c.min) / 100} reset={was[c.id]} bind:value={() => v[c.id], (x) => setControl(i, c.id, x)} title="Right-click puts it back" /></div>
        {:else if c.type === 'bool'}
          <div class="line"><label for={id}>{c.label ?? c.id}</label><input {id} type="checkbox" checked={v[c.id]} onchange={(e) => setControl(i, c.id, e.currentTarget.checked)} /></div>
        {:else if few(c.options)}
          <div class="line"><span {id}>{c.label ?? c.id}</span><span class="seg" role="group" aria-labelledby={id}>{#each c.options as o}<button aria-pressed={v[c.id] === o} onclick={() => setControl(i, c.id, o)}>{o}</button>{/each}</span></div>
        {:else}
          <div class="line"><label for={id}>{c.label ?? c.id}</label><select {id} value={v[c.id]} onchange={(e) => setControl(i, c.id, e.currentTarget.value)}>
            {#each c.options as o}<option>{o}</option>{/each}
          </select></div>
        {/if}
      {/each}
    </div>
  {/if}
{/each}
</section>{/if}

<style>
  .desk { display: grid; gap: .35rem; }
  .desk + .desk { margin-top: 1rem; }
  .doc { font: 400 .68rem/1.6 var(--mono); text-transform: uppercase; color: var(--tx-mut); }
  .line { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .3rem 1rem; min-height: 2.3rem; }
  .line > :first-child, .fader label { color: var(--tx); overflow-wrap: anywhere; }
  .line select { max-width: 65%; }
  .seg button { min-height: 2rem; padding: 0 .7rem; }
  .fader { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; column-gap: 1rem; padding-top: .3rem; }
  .fader b { font-size: 1.05rem; font-weight: 500; color: var(--tx-hi); }
  .fader > :global(.bar) { grid-column: 1 / -1; }
  .moved b { color: var(--highlight); }
  .moved > :global(.bar) { color: var(--highlight); }
</style>
