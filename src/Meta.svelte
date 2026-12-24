<script>
  // What the files say about themselves: the pack, the bean, each paw document, and what evaluating it skipped.
  import { summarize, clock, count } from './lib/play.js';
  import { bytes, fpsText } from './lib/fmt.js';

  let { session, src, docs, match, run } = $props();

  const sums = $derived(docs.map(summarize));
  const bean = $derived(src?.kind === 'bean' ? src.bean : null);
  const pack = $derived(session.pack);
  const stash = $derived(session.video?.stash ? session.stash : null);
  const span = (s) => `${clock(s.t0)} to ${clock(s.t1)}`;
</script>

<h2>Files</h2>

{#if stash}
  <details data-testid="meta-stash">
    <summary>Stash scene<span>{stash.title}</span></summary>
    <dl>
      <dt>Scene</dt><dd>{stash.title} <span class="dim">(id {stash.id})</span></dd>
      <dt>Server</dt><dd>{stash.base}</dd>
      {#if stash.file}
        <dt>File</dt><dd>{stash.file.basename}</dd>
        <dt>Length</dt><dd title="{stash.file.durationMs} ms">{clock(stash.file.durationMs)}</dd>
        <dt>Frame rate</dt><dd>{fpsText(stash.file.fps)}</dd>
        <dt>Size</dt><dd title="{stash.file.size} bytes">{bytes(stash.file.size)}</dd>
      {/if}
      <dt>SHA-256</dt><dd>Stash keeps none, so a bean is matched by length and frame rate, and by size when the bean has one.</dd>
    </dl>
  </details>
{/if}

{#if pack}
  <details data-testid="meta-pack">
    <summary>Pack<span>{pack.name}</span></summary>
    <dl>
      <dt>File</dt><dd>{pack.name}</dd>
      {#if pack.manifest.title}<dt>Title</dt><dd>{pack.manifest.title}</dd>{/if}
      <dt>Manifest</dt><dd class="ok">Passed the check: {pack.format} {pack.manifest.version}</dd>
      {#if pack.manifest.created}<dt>Created</dt><dd>{pack.manifest.created}</dd>{/if}
      {#if pack.manifest.app}<dt>Written by</dt><dd>{[pack.manifest.app.name, pack.manifest.app.version].filter(Boolean).join(' ')}</dd>{/if}
      {#if pack.manifest.published}<dt>Published</dt><dd>version {pack.manifest.published.version}, {pack.manifest.published.date}</dd>{/if}
      {#if pack.manifest.video}<dt>Video</dt><dd>{pack.manifest.video.name}, {pack.manifest.video.durationMs ?? '?'} ms, {pack.manifest.video.width ?? '?'}x{pack.manifest.video.height ?? '?'}</dd>{/if}
    </dl>
    <ul class="m">
      {#each pack.files as f}<li>{f.name} <span class="dim">({f.role}, {bytes(f.size)}, SHA-256 {f.state})</span></li>{/each}
    </ul>
  </details>
{/if}

{#if bean}
  <details data-testid="meta-bean">
    <summary>Bean<span>{src.name}</span></summary>
    <dl>
      <dt>File</dt><dd>{src.name}</dd>
      {#if bean.label}<dt>Label</dt><dd>{bean.label}</dd>{/if}
      {#if bean.author}<dt>Author</dt><dd>{bean.author} <span class="dim">(unsigned)</span></dd>{/if}
      {#if bean.tool}<dt>Tool</dt><dd>{bean.tool}</dd>{/if}
      {#if bean.created}<dt>Created</dt><dd>{bean.created}</dd>{/if}
      <dt>SHA-256</dt><dd class="mono">{bean.fingerprint.sha256 ?? 'none'}</dd>
      <dt>Length</dt><dd title="{bean.fingerprint.durationMs} ms">{clock(bean.fingerprint.durationMs)}</dd>
      <dt>Frame rate</dt><dd>{fpsText(bean.fingerprint.fps)}</dd>
      <dt>Frames</dt><dd>{bean.fingerprint.frames ?? 'none'}</dd>
      <dt>Size</dt><dd>{bean.fingerprint.size != null ? bytes(bean.fingerprint.size) : 'none'}</dd>
      <dt>Match</dt><dd class:ok={match?.match} class:warn={match && !match.match}>{match ? (match.match ? `${match.match}, confidence ${match.confidence}` : 'none') : 'No video open.'}</dd>
    </dl>
  </details>
{:else if src}
  <details>
    <summary>Funscript<span>{src.name}</span></summary>
    <dl><dt>File</dt><dd>{src.name}</dd><dt>Import</dt><dd>One channel, no controls or sections. It has no fingerprint, so it is never checked against the video.</dd></dl>
  </details>
{/if}

{#each sums as d, i}
  <details data-testid="meta-doc">
    <summary>{sums.length > 1 ? `Document ${i + 1}` : 'Document'}{bean ? ` (${bean.documents[i].apply})` : ''}<span>{count(d.channels.reduce((n, c) => n + c.keys, 0), 'keyframe')}</span></summary>
    <dl>
      <dt>Version</dt><dd>{d.version}</dd>
      {#each Object.entries(d.meta) as [k, v]}<dt>{k}</dt><dd>{v}</dd>{/each}
      {#if d.durationMs != null}<dt>Length</dt><dd title="{d.durationMs} ms">{clock(d.durationMs)}</dd>{/if}
    </dl>
    <h3 class="dim">Channels</h3>
    <ul class="m">{#each d.channels as c}<li>{c.name}: {count(c.keys, 'keyframe')}{c.keys ? `, ${clock(c.t0)} to ${clock(c.t1)}` : ''}</li>{/each}</ul>
    <h3 class="dim">Layers</h3>
    {#if d.layerKinds.length}
      <ul class="m">
        {#each d.layerKinds as k}
          <li><b>{k.kind}</b> x{k.layers.length}: {#each k.layers as l, j}{j ? ', ' : ''}{l.label ?? l.id} <span class="dim">({l.channel}{l.enabled ? '' : ', off'})</span>{/each}</li>
        {/each}
      </ul>
    {:else}<p class="empty">None.</p>{/if}
    <h3 class="dim">Sections</h3>
    {#if d.sections.length}
      <ul class="m">{#each d.sections as s}<li>{s.name}{s.label ? ` "${s.label}"` : ''}: {span(s)}</li>{/each}</ul>
    {:else}<p class="empty">None.</p>{/if}
    <h3 class="dim">Controls</h3>
    {#if d.controls.length}
      <ul class="m">{#each d.controls as c}<li>{c.label ?? c.id} <span class="dim">({c.type}, default {String(c.default)}, binds {c.binds})</span></li>{/each}</ul>
    {:else}<p class="empty">None.</p>{/if}
    <h3 class="dim">Presets</h3>
    {#if d.presets.length}
      <ul class="m">{#each d.presets as p}<li>{p.label ?? p.id} <span class="dim">({count(p.controls, 'value')}{p.id === d.defaultPreset ? ', the default' : ''})</span></li>{/each}</ul>
    {:else}<p class="empty">None.</p>{/if}
  </details>
{/each}

{#if run && !run.error}
  <details open={run.skipped.length + run.dropped.length > 0} data-testid="meta-eval">
    <summary>Evaluation<span>{run.skipped.length + run.dropped.length ? `${run.skipped.length + run.dropped.length} left out` : 'Everything plays'}</span></summary>
    {#if run.skipped.length}
      <ul class="m warn">{#each run.skipped as s}<li>Skipped layer {s.id} (kind {s.kind}), document {s.document + 1}: this player does not know the kind.</li>{/each}</ul>
    {:else}<p class="empty">No layers skipped.</p>{/if}
    {#if run.dropped.length}
      <ul class="m warn">{#each run.dropped as s}<li>Dropped channel {s.channel} from document {s.document + 1}: the name is taken, or there are 16 channels already.</li>{/each}</ul>
    {:else}<p class="empty">No channels dropped.</p>{/if}
  </details>
{/if}
