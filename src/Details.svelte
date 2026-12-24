<script>
  // The side panel's Details: the scripts that are open, what the one that plays does now and comes to, the moments, what
  // plays next, the script's own controls and what the files say.
  import Strip from './Strip.svelte';
  import Queue from './Queue.svelte';
  import Controls from './Controls.svelte';
  import Meta from './Meta.svelte';
  import { docsOf, evaluateSource, mapSource, matchReport } from './lib/load.js';
  import { chapterAt, heatBuckets, heatColor, hms, scriptStats } from './lib/play.js';
  /** open: it can be seen; closed it works nothing out. rows: load.js scriptRows; facts: of the video; K: the channel shown, named chan of names; ups: its speed now; next: the items that play after this one, of
   *  `left`; onpick(name): a script; onchannel(name); onseek(ms); onjump(n); onedit: the editor, or null where there is nothing to edit. */
  let { open, session, sources, src, rows, facts, match, docs, run, names, chan, K, t, pos, ups, dur, buckets, dev, offsetKeys, marks, chapters, hint, opts = $bindable(), next, left, onpick, onchannel, onseek, onjump, onedit } = $props();
  const matchWord = { exact: 'exact match', coarse: 'coarse match', perceptual: 'matched by shots', null: 'no match' };
  // every script's speeds over this film: each as it opens, at its own defaults
  const strips = $derived(!open ? [] : sources.map((s) => {
    try {
      const m = s.kind === 'bean' && facts ? matchReport(s.bean, facts) : null, c = evaluateSource(m?.match ? mapSource(s, m, facts.durationMs) : s, []).channels;
      return heatBuckets(c.stroke ?? Object.values(c)[0], dur, 300);
    } catch { return []; }
  }));
  const stats = $derived(open ? scriptStats(K) : null), chapter = $derived(chapterAt(chapters, t)), played = $derived(Math.round((t / dur) * 150) / 150);
  let listW = $state(0);
</script>

<div class="deck">
  <section>
    <h2>Scripts <b>{sources.length}</b>{#if onedit}<button title="Edit the pack's title, video, beans and funscripts, or make a pack from this video and its scripts" onclick={onedit} data-testid="edit-open">{session.pack ? 'Edit pack' : 'Make a pack'}</button>{/if}</h2>
    <div class="scripts" data-testid="scripts" bind:clientWidth={listW}>
      {#each rows as r, i (r.name)}
        <button class="script bare" aria-pressed={r.name === src.name} data-name={r.name} title="Play this script{hint('script')}" onclick={() => onpick(r.name)}>
          <span class="t">{r.label}</span>
          {#if r.match !== undefined}<span class="m" class:ok={r.match} class:warn={!r.match}>{matchWord[r.match]}</span>{/if}
          <span class="by">{[r.author, r.axes.join(', ')].filter(Boolean).join(' · ')}</span>
          {#if strips[i]?.length}<Strip strip={{ buckets: r.name === src.name ? buckets : strips[i], width: 100 }} w={Math.max(0, listW - 20)} h={24} progress={r.name === src.name ? played : 0} />{/if}
        </button>
      {/each}
    </div>
    {#if match}<p class="says" class:warn={!match.match} data-testid="match">{match.text}</p>{/if}
    {#if run?.error}<p class="says bad">{run.error}</p>{/if}
  </section>
  <Controls {docs} bind:opts />
  <section>
    <h2>Motion{#if names.length > 1}<select id="chan" aria-label="Channel" title="Channel shown over and in the timeline" value={chan} onchange={(e) => onchannel(e.currentTarget.value)}>
          {#each names as n}<option>{n}</option>{/each}
        </select>{:else if names.length}<b>{chan}</b>{/if}</h2>
    <div class="now">
      <div><span>Position</span><b data-testid="pos">{pos === null ? '–' : Math.round(pos / 10)}</b><i class="gauge" style:--at={(pos ?? 0) / 1000}></i></div>
      <div title="The script's speed here, % of the stroke a second"><span>Speed</span><b>{Math.round(ups)}</b><i class="gauge" style:--at={Math.min(1, ups / 500)} style:--c={heatColor(Math.max(1, ups))}></i></div>
    </div>
    {#if stats}<dl class="stats" data-testid="stats">
      <div title="From one turn to the next"><dt>Strokes</dt><dd>{stats.strokes.toLocaleString()}</dd></div>
      <div title="Strokes a minute, while it moves"><dt>A minute</dt><dd>{stats.perMin}</dd></div>
      <div title="The mean length of a stroke"><dt>Length</dt><dd>{stats.length}%</dd></div>
      <div title="Mean speed while it moves, % of the stroke a second"><dt>Mean speed</dt><dd>{stats.mean}</dd></div>
      <div title="Passed 5% of the moving time"><dt>Top speed</dt><dd>{stats.top}</dd></div>
      <div title="The share of the script's time in which it moves"><dt>Moving</dt><dd>{Math.round(stats.moving * 100)}%</dd></div>
    </dl>{/if}
    {#if dev.status === 'on'}<p class="says" title="Negative is earlier{offsetKeys && `. ${offsetKeys} step 10 ms`}">Device offset <b class="num" data-testid="offset">{dev.offsetMs > 0 ? '+' : ''}{dev.offsetMs} ms</b></p>{/if}
  </section>
  {#if chapters.length}<section data-testid="chapters">
    <h2>Chapters <b>{chapters.length}</b></h2>
    <div class="chapters">{#each chapters as c (c)}
      <button class="bare" class:here={c === chapter} aria-current={c === chapter} title="Go to its start" onclick={() => onseek(c.t0)} data-testid="chapter"><span class="n">{hms(c.t0)}</span><span class="t">{c.name}</span><span class="n">{hms(c.t1 - c.t0)}</span>{#if c === chapter}<i style:width="{((t - c.t0) / (c.t1 - c.t0)) * 100}%"></i>{/if}</button>
    {/each}</div>
  </section>{/if}
  {#if marks.length}<section>
    <h2>Moments <b>{marks.length}</b></h2>
    <div class="spots">{#each marks as m (m)}<button title="Go to this moment" onclick={() => onseek(m)} data-testid="spot">{hms(m)}</button>{/each}</div>
  </section>{/if}
  {#if next.length}<section data-testid="queue"><h2>Next <b>{left}</b></h2><Queue items={next} total={left} onpick={onjump} /></section>{/if}
  <section><Meta {session} {src} {docs} {match} {run} /></section>
</div>

<style>
  .now { display: grid; grid-template-columns: 1fr 1fr; gap: 1.2rem; }
  .now div { display: grid; grid-template-columns: 1fr auto; align-items: baseline; }
  .now span { font: 400 .68rem/1.5 var(--mono); text-transform: uppercase; color: var(--tx-mut); }
  .now b { font: 500 1.9rem/1.15 var(--mono); letter-spacing: -.03em; color: var(--tx-hi); }
  /* a bar of cells as far as the value is: the mask is drawn once, only its clip moves */
  .gauge { grid-column: 1 / -1; position: relative; height: 12px; margin-top: .3rem; box-shadow: inset 0 -1px var(--line-3); }
  .gauge::before { content: ''; position: absolute; inset: 0; background: var(--c, var(--highlight)); mask: var(--most) 0 100% / var(--cells); clip-path: inset(0 calc(100% - var(--at) * 100%) 0 0); }
  .stats { margin-top: 1rem; }
  .chapters { display: grid; margin-inline: -.6rem; }
  .chapters button { position: relative; display: grid; grid-template-columns: 4rem minmax(0, 1fr) auto; gap: .6rem; align-items: baseline; padding: .42rem .6rem; color: var(--tx); }
  .chapters button:hover { background: var(--bg-card); color: var(--tx-hi); }
  .chapters .here { background: var(--bg-card); color: var(--tx-hi); box-shadow: inset 2px 0 var(--highlight); }
  .chapters .n { font: 400 .72rem/1 var(--mono); color: var(--tx-mut); }
  .chapters .here .n:first-child { color: var(--tx-hi); }
  .chapters .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chapters i { position: absolute; left: 0; bottom: 0; height: 1px; background: var(--highlight); }
</style>
