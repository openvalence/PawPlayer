<script>
  // What another video in the pack's place comes to: a plain verdict, how sure it is and by what, and the offset the scripts
  // are moved by. While it is measured, or the video is re-encoded first, how far that is.
  import { drawBar } from './lib/dither.js';
  import { count } from './lib/play.js';
  import { verdict } from './lib/align.js';
  // map: the mapping (lib/edit.js setMap); onmap(map, key): changed, key names the edit so a run of nudges is one step to
  // undo; dropped: [{name, dropped, total}] of the scripts that lose points
  let { map, oldMs, newMs, frameMs, dropped = [], scripts = 0, onmap, onkeep, onagain, keepText } = $props();
  const v = $derived(verdict(map, oldMs, newMs)), lost = $derived(dropped.reduce((a, x) => a + x.dropped, 0));
  let el = $state(null);
  $effect(() => { if (el) drawBar(el, map.confidence, { w: 108, h: 12 }); });
  const to = (ms) => onmap({ ...map, offsetMs: Math.round(ms) }, 'offset');
  const STEPS = $derived([[-100, '\u2212100'], [-10, '\u221210', '['], [-frameMs, '\u22121 fr'], [frameMs, '+1 fr'], [10, '+10', ']'], [100, '+100']]);
</script>

<section class="swap {v.level}" aria-label="The new video against the old one" data-testid="edit-align" data-offset={map.offsetMs} data-confidence={map.confidence} data-level={v.level} data-same={map.same ?? null}>
  <div class="said" role="status">
    <h2 data-testid="edit-verdict">{v.head}</h2>
    <p class="mono">{#if map.found != null}<canvas bind:this={el} style:width="108px" style:height="12px" aria-hidden="true"></canvas><b>{Math.round(map.confidence * 100)}% sure</b>{/if}{#each v.facts as f}<span>{f}</span>{/each}{#if map.found != null && map.offsetMs !== map.found}<button class="bare" title="Set the offset back to the {map.found} ms the comparison found" onclick={() => to(map.found)} data-testid="edit-found">Use {map.found} ms</button>{/if}{#if map.failed}<button class="bare" title="Measure the shots of both videos again" onclick={onagain} data-testid="edit-again">Compare again</button>{/if}</p>
  </div>
  <div class="set">
    <span class="seg" role="group" aria-label="Scripts">
      <button aria-pressed={map.apply} title="Move every bean and funscript by the offset, and match the beans to the new video" onclick={() => onmap({ ...map, apply: true })} data-testid="edit-apply">Move the scripts</button>
      <button aria-pressed={!map.apply} title="Keep the times of the scripts as they are" onclick={() => onmap({ ...map, apply: false })} data-testid="edit-leave">Leave them</button>
    </span>
    <span class="nudge" role="group" aria-label="Offset">
      {#each STEPS.slice(0, 3) as [d, text, key]}<button title="{Math.abs(d) === frameMs ? 'One frame' : `${Math.abs(d)} ms`} earlier{key ? ` (${key})` : ''}" onclick={() => to(map.offsetMs + d)} data-testid="edit-nudge{text}">{text}</button>{/each}
      <label title="New video time minus old video time × scale, in ms"><input type="number" step="1" aria-label="Offset, ms" value={map.offsetMs} onchange={(e) => to(Number(e.currentTarget.value) || 0)} data-testid="edit-offset" /><span>ms</span></label>
      {#each STEPS.slice(3) as [d, text, key]}<button title="{Math.abs(d) === frameMs ? 'One frame' : `${Math.abs(d)} ms`} later{key ? ` (${key})` : ''}" onclick={() => to(map.offsetMs + d)} data-testid="edit-nudge{text}">{text}</button>{/each}
    </span>
    <button class="keep" title={keepText} onclick={onkeep} data-testid="edit-keep">Keep old video</button>
  </div>
  {#if map.apply}
    {#if lost}<p class="lost warn" data-testid="edit-dropped" title={dropped.map((x) => `${x.name}: ${x.dropped ? `${x.dropped} of ${x.total} points cut off` : `all ${x.total} points kept`}`).join('\n')}>{count(lost, 'point')} of the scripts {lost === 1 ? 'falls' : 'fall'} outside the new video and {lost === 1 ? 'is' : 'are'} cut off.</p>{/if}
  {:else if scripts && map.offsetMs}<p class="lost">The scripts keep their times, so by this offset they play {Math.abs(map.offsetMs)} ms too {map.offsetMs > 0 ? 'early' : 'late'}.</p>{/if}
</section>

<style>
  .swap { --c: var(--reality); display: grid; gap: .7rem 2rem; padding: .9rem 1rem 1rem; background: var(--bg-card); box-shadow: inset 4px 0 var(--c); }
  .swap.warn { --c: var(--warn); } .swap.bad { --c: var(--bad); }
  .swap.warn, .swap.bad { color: inherit; }
  h2 { font: 800 expanded clamp(1.05rem, 4.2cqi, 1.45rem)/1.2 Archivo, 'Arial Black', sans-serif; color: var(--tx-hi); }
  .said p { display: flex; flex-wrap: wrap; align-items: center; gap: .2rem 1.1rem; margin-top: .45rem; color: var(--tx-mut); }
  .said button { color: var(--highlight); }
  .said button:hover { color: var(--tx-hi); }
  .said canvas { color: var(--c); margin-right: -.4rem; }
  b { font-weight: 500; color: var(--tx-hi); }
  .set { display: flex; flex-wrap: wrap; gap: .5rem .9rem; align-items: center; }
  .nudge { display: inline-flex; }
  .nudge button:not(.bare) { padding: 0 .55rem; }
  label { display: inline-flex; align-items: center; background: var(--bg-sunken); border-bottom: 1px solid var(--line-4); color: var(--tx-mut); font-size: .8rem; padding-right: .6rem; }
  label:focus-within { border-color: var(--highlight); }
  label input { width: 5.4rem; padding: 0 .3rem; border: 0; text-align: right; }
  label input:focus-visible { outline: none; }
  .keep { margin-left: auto; }
  .seg button:not(.bare) { padding: 0 .75rem; }
  .lost { font-size: .9rem; color: var(--tx-mut); }
  .lost.warn { color: var(--warn); }
  @container (max-width: 40rem) { .nudge { order: 1; width: 100%; } .lost { order: 2; } .nudge button:not(.bare) { flex: 1; min-width: 0; padding: 0 .1rem; letter-spacing: 0; } }
  /* no room for the number between them: it has a line of its own */
  @container (max-width: 27rem) { .nudge { flex-wrap: wrap; } label { order: -1; flex: 1 1 100%; } label input { flex: 1; text-align: center; } label span { display: none; } }
</style>
