<script>
  // The pack over time, on one axis: the video as a strip of film, and under it each script with its speeds where it plays.
  // While another video takes the pack's place, the old one's film lies over the new one's and their shots are joined: a cut
  // that is in both is a line, straight up when the two lie right. The old film is dragged to set the offset by hand.
  import { tick } from 'svelte';
  import { drawFilmStrip, lineUp } from './lib/align.js';
  import { motionOf } from './lib/edit.js';
  import { count, hms } from './lib/play.js';
  import { bytes } from './lib/fmt.js';
  import Strip from './Strip.svelte';
  import Glyph from './Glyph.svelte';
  // t: the playhead, ms in the new video; dur, oldDur: ms; films: {now, was} and ver, raised as frames arrive; map: the mapping,
  // null for none; pull: ms the old film is dragged off its place now; rows: [{e: the entry, off, scale, badge, match, why}]
  let { t, dur, oldDur, film, was = null, ver = 0, map = null, pull = $bindable(0), rows, others = [], picked, facts, oldFacts, scenes = true, onseek, onpull, onpick, onname, onbean, onmove, onremove, onreplace, head } = $props();
  const off = $derived((map?.offsetMs ?? 0) + pull), sc = $derived(map?.scale ?? 1);
  const longest = $derived(Math.max(0, ...rows.map((r) => (motionOf(r.e)?.dur ?? 0) * r.scale + r.off)));
  const lo = $derived(was ? Math.min(0, off) : 0), hi = $derived(Math.max(dur, was ? oldDur * sc + off : 0, Math.min(longest, dur * 1.2)) || 1);
  const X = (ms) => ((ms - lo) / (hi - lo)) * 100;
  let w = $state(0), now = $state(null), then = $state(null);
  const msPx = $derived((hi - lo) / w);
  $effect(() => { ver; if (now && w) drawFilmStrip(now, film, dur, 46, msPx, was ? map?.found ?? 0 : 0); });
  $effect(() => { ver; if (then && w) drawFilmStrip(then, was, oldDur, 46, msPx / sc); });
  // the shots are paired where the comparison put them, so a hand set offset shows as lines that lean; with no such place, by
  // where they are now, so a cut lights up as it meets one
  const pairs = $derived(map?.old && map.new ? lineUp(map.old, map.new, { offsetMs: map.found ?? off, scale: sc }) : null);
  const H = 30;

  // ---- a press on a track goes there; a drag on the old film moves it ----
  let from = null, pulling = $state(false);
  const msOf = (e, el) => { const r = el.getBoundingClientRect(); return lo + ((e.clientX - r.left) / r.width) * (hi - lo); };
  function down(e, old) {
    if (e.button) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    from = { x: e.clientX, old, el, ms: (hi - lo) / el.clientWidth, off: map?.offsetMs ?? 0, at: msOf(e, el) };
    if (!old) onseek(from.at);
  }
  function move(e) {
    if (!from) return;
    if (!from.old) { onseek(msOf(e, from.el)); return; }
    const d = (e.clientX - from.x) * from.ms;
    if (!pulling && Math.abs(e.clientX - from.x) < 4) return;
    pulling = true;
    // it catches at the offset found, at none, and with neither where the cut under the pointer meets one of the new video's
    const near = [0, map.found], cuts = map.old?.shots.cuts.slice(1) ?? [];
    if (map.found == null && cuts.length) { const g = (from.at - from.off) / sc, c = cuts.reduce((a, b) => (Math.abs(b - g) < Math.abs(a - g) ? b : a)); near.push(...map.new.shots.cuts.slice(1).map((n) => n - c * sc)); }
    const want = from.off + d, hit = near.filter((n) => n != null && Math.abs(n - want) < 5 * from.ms).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
    pull = Math.round((hit ?? want) - from.off);
  }
  function up(e, cancelled) {
    if (!from) return;
    const f = from, by = pull;
    from = null; pull = 0;
    if (pulling && !cancelled && by) onpull(f.off + by);
    else if (f.old && !pulling && !cancelled) onseek(msOf(e, f.el));
    pulling = false;
  }

  // ---- the order of the scripts: the grip is dragged, or moved by the arrows ----
  let list, dragging = $state('');
  const kin = (name) => { const k = rows.find((r) => r.e.name === name)?.e.kind; return rows.filter((r) => r.e.kind === k).map((r) => r.e.name); };
  function shift(name, d, focus) {
    const k = kin(name), i = k.indexOf(name) + d;
    if (i < 0 || i >= k.length) return;
    onmove(name, i);
    if (focus) tick().then(() => list.querySelector(`[data-name="${CSS.escape(name)}"] .grip`)?.focus());
  }
  function dragRow(e) {
    if (!dragging) return;
    const k = kin(dragging), i = k.indexOf(dragging), mid = (n) => { const r = list.querySelector(`[data-name="${CSS.escape(n)}"]`).getBoundingClientRect(); return r.top + r.height / 2; };
    if (k[i - 1] && e.clientY < mid(k[i - 1])) shift(dragging, -1); else if (k[i + 1] && e.clientY > mid(k[i + 1])) shift(dragging, 1);
  }
  const stem = (n) => n.replace(/\.[^./]*$/, '');
  /** A name typed over: Enter or leaving it keeps it, Esc puts it back. */
  const field = (el, [value, commit]) => {
    const keys = (e) => { if (e.key === 'Enter') el.blur(); else if (e.key === 'Escape') { e.stopPropagation(); el.value = value; el.blur(); } };
    const done = () => { if (el.value.trim() !== value) commit(el.value); el.value = value; };
    el.value = value;
    el.addEventListener('keydown', keys); el.addEventListener('blur', done);
    return { update: ([v, c]) => { value = v; commit = c; if (document.activeElement !== el) el.value = v; } };
  };
  const first = $derived(rows.find((r) => r.e.kind === 'bean')?.e);
</script>

<svelte:window onpointermove={dragRow} onpointerup={() => (dragging = '')} onpointercancel={() => (dragging = '')} />

{#snippet edges()}
  {#if lo < 0}<i class="out" style:left="0" style:width="{X(0)}%"></i>{/if}
  {#if hi > dur && (map || !was)}<i class="out r" style:left="{X(dur)}%" style:right="0"></i>{/if}
{/snippet}

<section class="tracks" style:--x="{(w * X(t)) / 100}px" data-testid="edit-tracks" bind:this={list}>
  {#if scenes}
    {#if was}
      <div class="line">
        <div class="id"><span class="t">Old video</span><span class="mono" title={oldFacts}>{oldFacts}</span></div>
        <!-- the slider a keyboard uses is the offset, over the tracks -->
        <div class="tk reel pull" class:pulling role="presentation" title="Drag to move the old video against the new one" onpointerdown={(e) => down(e, true)} onpointermove={move} onpointerup={(e) => up(e)} onpointercancel={(e) => up(e, true)} data-testid="edit-rail-old">
          <span class="rail" style:left="{X(off)}%" style:width="{X(oldDur * sc + off) - X(off)}%"><canvas bind:this={then}></canvas></span>
          {@render edges()}<i class="ph"></i>
        </div>
      </div>
      <div class="line join" aria-hidden="true">
        <div class="id"></div>
        <svg class="tk" viewBox="0 0 100 {H}" preserveAspectRatio="none" style:height="{H}px" data-testid="edit-links">
          {#if pairs}
            {#each pairs.shots as s}
              {@const a = Math.max(0, s.nw[0])}
              {@const b = Math.min(dur, s.nw[1])}
              {#if b > a}<path class={s.alike ? 'alike' : s.alike === false ? 'unlike' : 'blank'} d="M{X(s.old[0] * sc + off + a - s.nw[0])} 0L{X(s.old[1] * sc + off + b - s.nw[1])} 0L{X(b)} {H}L{X(a)} {H}Z" />{/if}
            {/each}
            {#each pairs.cuts as [a, b]}{#if b !== null}<path class="cut" d="M{X(a * sc + off)} 0L{X(b)} {H}" />{:else}<path class="cut lone" d="M{X(a * sc + off)} 0v{H / 3}" />{/if}{/each}
            {#each pairs.extra as b}<path class="cut lone" d="M{X(b)} {H}v-{H / 3}" />{/each}
          {/if}
        </svg>
      </div>
    {/if}
    <div class="line">
      <div class="id"><span class="t">{was ? 'New video' : 'Video'}</span><span class="mono" title={facts} data-testid="edit-video">{facts}</span></div>
      <div class="tk reel" role="slider" tabindex="0" aria-label="Seek" aria-valuemin="0" aria-valuemax={Math.round(dur / 1000)} aria-valuenow={Math.round(t / 1000)} aria-valuetext={hms(t)} bind:clientWidth={w}
        onpointerdown={(e) => down(e)} onpointermove={move} onpointerup={(e) => up(e)} onpointercancel={(e) => up(e, true)} data-testid="edit-rail">
        <span class="rail" style:left="{X(0)}%" style:width="{X(dur) - X(0)}%"><canvas bind:this={now}></canvas></span><i class="ph head"></i>
      </div>
    </div>
  {/if}
  {@render head()}
  {#each rows as { e, off: so, scale: ss, badge, match, why } (e.id ?? e.name)}
    {@const m = motionOf(e)}
    <div class="line srow" class:on={picked === e.name} class:held={dragging === e.name} data-testid={e.kind === 'bean' ? 'edit-bean' : 'edit-script'} data-name={e.name} data-match={match === undefined ? null : String(match)}>
      <div class="id">
        <button class="bare grip" title="Drag to reorder, or press Up and Down. The first bean is the one a player opens on" aria-label="Order of {e.bean?.label ?? e.name}" disabled={kin(e.name).length < 2} onpointerdown={(x) => { if (!x.button) dragging = e.name; }} onclick={(x) => x.currentTarget.focus()}
          onkeydown={(x) => { const d = { ArrowUp: -1, ArrowDown: 1 }[x.key]; if (d) { x.preventDefault(); x.stopPropagation(); shift(e.name, d, true); } }}><Glyph name="grip" /></button>
        <div class="names0">
          {#if e.bean}
            {#if e.bean.signature}<span class="t still" title="Signed, so nothing in it can be edited">{e.bean.label ?? stem(e.name)}</span>
            {:else}<input class="q t" type="text" maxlength="64" placeholder={stem(e.name)} title="Name of the bean in the script list, 64 characters at most" aria-label="Label of {e.name}" use:field={[e.bean.label ?? '', (v) => onbean(e.name, 'label', v)]} data-testid="edit-label" />{/if}
            <span class="by">by {#if e.bean.signature}{e.bean.author ?? 'nobody named'}{:else}<input class="q" type="text" maxlength="64" placeholder="nobody named" title="Author of the bean, 64 characters at most" aria-label="Author of {e.name}" use:field={[e.bean.author ?? '', (v) => onbean(e.name, 'author', v)]} data-testid="edit-author" />{/if}</span>
          {/if}
          <span class="by mono" class:t0={!e.bean}><input class="q" type="text" title="File name in the pack{e.kind === 'funscript' ? '. A .roll, .twist or other axis before the end makes it that axis' : ''}" aria-label="File name of {e.name}" use:field={[stem(e.name), (v) => onname(e.name, v)]} data-testid="edit-name" /><span class="dim">{e.name.slice(stem(e.name).length)}</span></span>
        </div>
      </div>
      <div class="tk" role="presentation" onpointerdown={(x) => { onpick(e.name); down(x); }} onpointermove={move} onpointerup={(x) => up(x)} onpointercancel={(x) => up(x, true)}>
        <p class="mono">
          {#if e.error}<span class="bad">{e.error}</span>
          {:else if m}<span>{m.axes.join(', ')}</span>{#if m.stats}<span>average {m.stats.mean}</span><span>top {m.stats.top}</span><span>{m.stats.perMin} strokes/min</span>{/if}<span class="x">{count(m.points, 'point')}</span>{/if}
        </p>
        <span class="bed">
          {#if m && w}<span class="strip0" style:left="{X(so)}%"><Strip strip={{ buckets: m.buckets, width: 100 }} w={Math.max(1, (w * m.dur * ss) / (hi - lo))} h={33} data-testid="edit-strip" /></span>{/if}
          {@render edges()}<i class="ph"></i>
        </span>
      </div>
      <div class="end">
        {#if badge}<span class="badge {match ? 'ok' : 'warn'}" title={why}>{badge}<span class="unseen" data-testid="edit-match">{why}</span></span>{/if}
        {#if e === first}<span class="badge" title="A player opens the pack on the first bean">plays first</span>{:else if e.bean && !e.error}<button class="bare do" title="Move it to the top, so a player opens the pack on it" onclick={() => onmove(e.name, 0)} data-testid="edit-first">Play first</button>{/if}
        <span class="do2"><button class="bare do" title="Pick a {e.kind === 'bean' ? '.bean' : '.funscript'} file to take its place" onclick={() => onreplace(e.name)} data-testid="edit-replace">Replace</button>
        <button class="bare do" title="Take it out of the pack" aria-label="Remove {e.name}" onclick={() => onremove(e.name)} data-testid="edit-remove">Remove</button></span>
      </div>
    </div>
  {/each}
  {#if others.length}<p class="rest mono" title="Copied into the new pack as they are">Also in the pack: {others.map((e) => `${e.name}${e.size != null ? ` ${bytes(e.size)}` : ''}`).join(', ')}</p>{/if}
  {#if pulling}<p class="tip mono" role="status">{off > 0 ? '+' : ''}{off} ms</p>{/if}
</section>

<style>
  .tracks { --side: 16.5rem; --end: 9.5rem; position: relative; display: grid; user-select: none; }
  .line { display: grid; grid-template-columns: var(--side) minmax(0, 1fr) var(--end); gap: 0 1rem; align-items: center; }
  .id { display: flex; flex-direction: column; min-width: 0; }
  .srow .id { flex-direction: row; align-items: center; gap: .5rem; }
  .id > .mono { color: var(--tx-mut); font-size: .68rem; line-height: 1.5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .t { color: var(--tx-hi); }
  .tk { position: relative; min-width: 0; touch-action: none; }
  .reel { height: 46px; background: var(--bg-sunken); overflow: hidden; cursor: pointer; }
  .reel:not(.pull):focus-visible { outline-offset: 2px; }
  .rail { position: absolute; top: 0; bottom: 0; background: var(--line-1); }
  .rail canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .pull { cursor: grab; } .pulling { cursor: grabbing; }
  .pull:hover .rail, .pulling .rail { box-shadow: inset 0 0 0 1px var(--highlight); }
  .pull .rail { z-index: 0; }
  .ph { position: absolute; z-index: 2; top: 0; bottom: 0; left: 0; width: 1px; transform: translateX(var(--x)); background: var(--tx-hi); pointer-events: none; }
  .ph.head { width: 3px; margin-left: -1px; }
  /* outside the new video: what is there is cut off */
  .out { position: absolute; z-index: 1; top: 0; bottom: 0; pointer-events: none; background: color-mix(in srgb, var(--bg) 66%, transparent); border-right: 1px solid var(--bad); }
  .out::after { content: ''; position: absolute; inset: 0; background: var(--bad); mask: var(--thin) 0 0 / var(--cells); -webkit-mask: var(--thin) 0 0 / var(--cells); }
  .out.r { border-right: 0; border-left: 1px solid var(--bad); }
  .join svg { display: block; width: 100%; }
  path { vector-effect: non-scaling-stroke; }
  .alike { fill: var(--reality); opacity: .22; } .unlike { fill: var(--bad); opacity: .32; } .blank { fill: var(--line-2); opacity: .5; }
  .cut { fill: none; stroke: var(--reality); stroke-width: 2; } .cut.lone { stroke: var(--warn); }
  .srow { padding: .55rem 0; border-top: 1px solid var(--line-1); }
  .srow.on { background: linear-gradient(var(--highlight) 0 0) 0 0 / 2px 100% no-repeat, var(--bg-card); }
  .srow.held { background: var(--bg-raised); }
  .grip { flex: none; padding: .5rem .1rem .5rem .5rem; line-height: 0; color: var(--line-4); cursor: grab; touch-action: none; }
  .grip:hover:not(:disabled), .grip:focus-visible { color: var(--tx-hi); }
  .grip:disabled { opacity: .35; }
  .names0 { display: grid; min-width: 0; flex: 1; }
  .by { display: flex; align-items: baseline; gap: .3rem; min-width: 0; font-size: .8rem; line-height: 1.5; color: var(--tx-mut); }
  .by.mono { gap: 0; font-size: .68rem; }
  .by.t0 { font-size: .8rem; color: var(--tx-hi); }
  .still { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* a name reads as text and is a field once pointed at */
  .q[type=text] { field-sizing: content; min-width: 2ch; max-width: 100%; min-height: 0; padding: 0; margin: 0; border: 0; background: none; color: inherit; font: inherit; line-height: 1.5; text-overflow: ellipsis; box-shadow: 0 1px 0 transparent; }
  .q::placeholder { color: var(--tx-mut); }
  .q:hover { box-shadow: 0 1px 0 var(--line-4); }
  .q:focus, .q:focus-visible { outline: none; box-shadow: 0 1px 0 var(--highlight); color: var(--tx-hi); }
  .srow .tk { cursor: pointer; }
  .tk p { display: flex; flex-wrap: wrap; gap: 0 1rem; min-height: 1.15rem; font-size: .68rem; color: var(--tx-mut); }
  .bed { position: relative; display: block; height: 33px; overflow: hidden; box-shadow: 0 1px 0 var(--line-1); }
  .strip0 { position: absolute; top: 0; }
  .end { display: flex; flex-direction: column; align-items: flex-end; gap: .15rem; font: 500 .66rem/1.5 var(--mono); letter-spacing: .03em; text-transform: uppercase; }
  .badge { color: var(--tx-mut); white-space: nowrap; }
  .badge.ok { color: var(--reality); } .badge.warn { color: var(--warn); }
  .do { color: var(--tx-mut); }
  .do:hover, .do:focus-visible { color: var(--tx-hi); }
  .do2 { display: flex; gap: .8rem; }
  .rest { padding: .8rem 0 0; font-size: .68rem; color: var(--tx-mut); overflow-wrap: anywhere; }
  .tip { position: absolute; left: calc(var(--side) + 1rem); top: 3.4rem; z-index: 3; padding: .3rem .6rem; background: var(--highlight); color: var(--bg); pointer-events: none; }
  @media (max-width: 900px) {
    .tracks { --side: 11rem; --end: 8rem; }
    .x { display: none; }
  }
  @media (max-width: 700px) {
    .line { grid-template-columns: minmax(0, 1fr) auto; gap: .3rem .8rem; }
    .line > .tk { grid-column: 1 / -1; }
    .line > .end { grid-column: 2; grid-row: 1; }
    .join .id { display: none; }
    .srow .tk { order: 3; }
    .srow p { padding-left: .6rem; }
    .tip { left: 0; }
  }
</style>
