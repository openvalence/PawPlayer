<script>
  // The presets and controls of each document. A change re-evaluates the script at once.
  import { controlValues } from './vendor/paw.js';
  import Bar from './Bar.svelte';

  let { docs, opts = $bindable([]) } = $props();

  const shown = (doc, o) => { try { return controlValues(doc, o || {}); } catch { return {}; } };
  const set = (i, patch) => { const o = [...opts]; o[i] = { preset: null, controls: {}, ...o[i], ...patch }; opts = o; };
  const setPreset = (i, id) => set(i, { preset: id || null, controls: {} });
  const setControl = (i, id, v) => set(i, { controls: { ...(opts[i]?.controls || {}), [id]: v } });
  const has = (d) => d.controls?.length || d.presets?.length;
</script>

{#if docs.some(has)}<section><h2>Controls</h2>
{#each docs as doc, i}
  {#if has(doc)}
    {@const v = shown(doc, opts[i])}
    <div class="ctl" data-testid="controls">
      {#if docs.length > 1}<div class="doc">Document {i + 1}</div>{/if}
      {#if doc.presets?.length}
        <label for="preset{i}">Preset</label>
        <select id="preset{i}" title="Named set of control values from the document" value={opts[i]?.preset ?? doc.defaultPreset ?? ''} onchange={(e) => setPreset(i, e.currentTarget.value)}>
          {#if doc.defaultPreset == null}<option value="">none</option>{/if}
          {#each doc.presets as p}<option value={p.id}>{p.label ?? p.id}</option>{/each}
        </select>
      {/if}
      {#each doc.controls || [] as c}
        <label for="c{i}{c.id}">{c.label ?? c.id}</label>
        {#if c.type === 'bool'}
          <input id="c{i}{c.id}" type="checkbox" checked={v[c.id]} onchange={(e) => setControl(i, c.id, e.currentTarget.checked)} />
        {:else if c.type === 'number'}
          <Bar id="c{i}{c.id}" w={150} min={c.min} max={c.max} step={c.step ?? (c.max - c.min) / 100} value={v[c.id]} oninput={(e) => setControl(i, c.id, e.currentTarget.valueAsNumber)} />
          <span class="num">{+v[c.id].toFixed(3)}</span>
        {:else}
          <select id="c{i}{c.id}" value={v[c.id]} onchange={(e) => setControl(i, c.id, e.currentTarget.value)}>
            {#each c.options as o}<option>{o}</option>{/each}
          </select>
        {/if}
      {/each}
    </div>
  {/if}
{/each}
</section>{/if}
