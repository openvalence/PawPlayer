<script>
  // What was watched and what is in the library, in numbers. The time is counted while a video plays (lib/report.js), so the
  // page says since when; what has no date to count from says from which version.
  import Pic from './Pic.svelte';
  import { weeksOf, topBy, spell, loadWatched, clearWatched } from './lib/report.js';
  import { cell as cellSize, dithered } from './lib/look.js';
  import { count, hms } from './lib/play.js';
  let { deck, watched: kept, oninfo, onfilter } = $props();
  // Clear asks once more in its own place, and forgets that after 4 s
  let cleared = $state(false), sure = $state(false);
  const watched = $derived(cleared ? loadWatched() : kept);
  function clear() { if (!sure) { sure = true; setTimeout(() => (sure = false), 4000); return; } clearWatched(); cleared = true; sure = false; }
  const each = $derived([...new Map(deck.map((r) => [r.item.key, r])).values()]);
  const weeks = $derived(weeksOf(watched)), most = $derived(Math.max(...weeks.map((w) => w.ms)));
  const total = $derived(Object.values(watched.days).reduce((a, b) => a + b, 0));
  const date = (ms, o = { day: 'numeric', month: 'long', year: 'numeric' }) => new Date(ms).toLocaleDateString(undefined, o);
  const fresh = $derived(each.filter((r) => !r.st?.played && !r.st?.plays && !r.card.seen));
  const tops = $derived([
    ['Most time played', 'Since the date above', topBy(each, (r) => watched.items[r.item.key]), spell],
    ['Played most often', 'Counted since December 2026', topBy(each, (r) => r.st?.plays), (v) => count(v, 'time')],
    ['Fastest', 'Average speed of the script, % of the stroke a second', topBy(each, (r) => r.card.speed), (v) => String(Math.round(v))],
    ['Longest', '', topBy(each, (r) => r.card.length), (v) => hms(Math.round(v / 1000) * 1000)],
  ].filter(([, , rows]) => rows.length));

  // a column of cells a week, as high as its time against the week with the most; a week with any time has one cell at least
  let el, w = $state(0), at = $state(null);
  const H = 150;
  $effect(() => {
    const flat = !dithered(), dpr = devicePixelRatio || 1, cd = Math.max(2, Math.round(cellSize() * dpr)), dot = flat ? cd : cd - Math.max(1, Math.round(dpr));
    if (!(w > 0)) return;
    el.width = Math.round(w * dpr); el.height = Math.round(H * dpr);
    const g = el.getContext('2d'), css = getComputedStyle(el), slot = el.width / weeks.length, ny = Math.floor(el.height / cd), nx = Math.max(1, Math.floor((slot * 0.72) / cd));
    weeks.forEach((k, i) => {
      const x0 = Math.round(i * slot), up = k.ms && most ? Math.max(1, Math.round((k.ms / most) * ny)) : 0;
      g.fillStyle = css.getPropertyValue(i === weeks.length - 1 ? '--highlight' : '--reality');
      for (let j = 0; j < up; j++) for (let c = 0; c < nx; c++) g.fillRect(x0 + c * cd, el.height - (j + 1) * cd, dot, dot);
      if (up) return;
      g.fillStyle = css.getPropertyValue(k.before ? '--line-2' : '--line-4'); // nothing played, or not counted yet: its floor
      for (let c = 0; c < nx; c += k.before ? 2 : 1) g.fillRect(x0 + c * cd, el.height - cd, dot, dot);
    });
  });
  const said = $derived(at === null ? null : weeks[at]);
</script>

<div class="stats0" data-testid="stats-page">
  <div class="top0"><h2>Statistics</h2>{#if watched.since}<button class:sure title="Forget the time played, of every item and week" onclick={clear} data-testid="stats-clear">{sure ? 'Press again to clear' : 'Clear the time played'}</button>{/if}</div>
  <div class="tiles">
    <div><b>{spell(weeks.at(-1).ms)}</b><span>played this week</span></div>
    <div><b data-testid="stats-total">{spell(total)}</b><span>{watched.since ? `played since ${date(watched.since)}` : 'played. Counting starts with the next video'}</span></div>
    <div><b>{spell(each.reduce((n, r) => n + (r.card.length ?? 0), 0))}</b><span>in {count(each.length, 'item')}</span></div>
    <div><button class="bare" disabled={!fresh.length} title="Show the items not played yet" onclick={() => onfilter({ watched: 'new' })} data-testid="stats-new"><b>{fresh.length.toLocaleString()}</b><span>not played yet</span></button></div>
  </div>

  <section>
    <h3>Time played a week</h3>
    <p aria-live="polite">{said ? `Week of ${date(said.from)}: ${said.before ? 'not counted yet' : spell(said.ms)}` : most ? `The most in a week is ${spell(most)}` : 'Nothing is counted yet'}</p>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="chart" bind:clientWidth={w} onpointermove={(e) => { const r = e.currentTarget.getBoundingClientRect(); at = Math.min(weeks.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * weeks.length))); }} onpointerleave={() => (at = null)}>
      {#if at !== null}<span class="on" style:left="{(at / weeks.length) * 100}%" style:width="{(0.76 / weeks.length) * 100}%"></span>{/if}
      <canvas bind:this={el} style:width="{w}px" style:height="{H}px" aria-hidden="true"></canvas>
    </div>
    <div class="axis num"><span>{date(weeks[0].from, { day: 'numeric', month: 'short' })}</span><span>{date(weeks[13].from, { day: 'numeric', month: 'short' })}</span><span>This week</span></div>
    <table class="unseen"><caption>Time played a week</caption><tbody>{#each weeks.filter((k) => !k.before) as k}<tr><th>{date(k.from)}</th><td>{spell(k.ms)}</td></tr>{/each}</tbody></table>
  </section>

  <div class="tops">
    {#each tops as [name, note, rows, say] (name)}
      <section>
        <h3>{name}</h3><p>{note}</p>
        {#each rows as r (r.item.key)}
          <button class="bare best" title="Info" onclick={() => oninfo(r.item)}><span class="pic"><Pic item={r.item} strip={r.card.strip} /></span><span class="t">{r.card.title}</span><span class="num">{say(r.v)}</span><i style:width="{(r.v / rows[0].v) * 100}%"></i></button>
        {/each}
      </section>
    {/each}
  </div>
</div>

<style>
  .top0 { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  .sure { color: var(--bad); --tick: var(--bad); }
  .stats0 { padding-bottom: 2rem; }
  h2 { margin: 1rem 0 1.2rem; font-size: clamp(1.7rem, 3.6vw, 3rem); line-height: 1.08; font-weight: 500; letter-spacing: -.01em; color: var(--tx-hi); }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 1.4rem 2rem; padding-bottom: 1.6rem; }
  .tiles b { display: block; font-size: 1.9rem; line-height: 1.2; font-weight: 500; color: var(--tx-hi); }
  .tiles span { color: var(--tx-mut); }
  .tiles button:not(:disabled):hover :is(b, span) { color: var(--highlight); }
  .tiles button:disabled { opacity: 1; }
  section { padding: 1.2rem 0; border-top: 1px solid var(--line-2); }
  h3 { font-size: 1.15rem; font-weight: 500; color: var(--tx-hi); }
  p { min-height: 1.45em; margin: .1rem 0 .8rem; color: var(--tx-mut); font-size: .92rem; }
  .chart { position: relative; }
  canvas { position: relative; display: block; }
  .on { position: absolute; inset: 0 auto 0 0; background: var(--bg-card); }
  .axis { display: flex; justify-content: space-between; margin-top: .5rem; color: var(--tx-mut); }
  .tops { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(24rem, 100%), 1fr)); gap: 0 2.5rem; }
  .best { position: relative; display: grid; grid-template-columns: 72px minmax(0, 1fr) auto; align-items: center; gap: .9rem; width: 100%; padding: .4rem 0 .5rem; color: var(--tx-hi); }
  .best:hover .t { color: var(--highlight); }
  .pic { position: relative; width: 72px; height: 40px; overflow: hidden; background: var(--bg-sunken); }
  .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .best i { position: absolute; left: 0; bottom: 0; height: 3px; background: var(--reality); mask: var(--most) 0 0 / var(--cells); -webkit-mask: var(--most) 0 0 / var(--cells); }
</style>
