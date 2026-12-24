<script>
  // The player in small, made of its own parts over a made-up script, so a choice in Settings shows as it will be. Nothing in it can be used.
  import Title from './Title.svelte';
  import Scope from './Scope.svelte';
  import Strip from './Strip.svelte';
  import Glyph from './Glyph.svelte';
  import Bar from './Bar.svelte';
  import { BAR } from './lib/prefs.js';
  let { prefs } = $props();
  // strokes that get faster, a stop, then the fastest
  const PTS = [];
  for (let i = 0, t = 0; i < 40; i++) { const ms = Math.max(170, 900 - i * 45); for (let k = 0; k < 8; k++) PTS.push([t + (ms * k) / 8, 0.5 - 0.42 * Math.cos((i + k / 8) * Math.PI)]); t += ms; }
  const SPEEDS = Array.from({ length: 120 }, (_, i) => (i > 34 && i < 42 ? 0 : Math.max(20, 60 + i * 3.4 + 60 * Math.sin(i / 5))));
  const GLYPH = { loop: 'loop', mark: 'mark', subs: 'subs', shot: 'shot', top: 'top' };
  let w = $state(0);
</script>

<div class="mock" aria-hidden="true" inert>
  <div class="head"><Title text="Night Shift" sizes={[24]} share={0.36} speeds={SPEEDS} /><button>Details</button></div>
  {#if prefs.ahead !== 'off'}<div class="lane" style:height="{Math.round(prefs.tall * 0.72)}px"><Scope pts={PTS} t={2500} span={prefs.span * 1000} now={0.12} cells={prefs.cells} label="" /></div>{/if}
  <div class="strip" bind:clientWidth={w}><Strip strip={{ width: 100, buckets: SPEEDS }} {w} h={34} progress={0.36} /><i></i></div>
  <div class="bar0"><button class="go"><Glyph name="play" /></button><span class="num"><b>0:32</b> / {prefs.left ? '−0:58' : '1:30'}</span>
    {#each Object.keys(BAR) as k (k)}{#if prefs.bar.includes(k)}{#if k === 'volume'}<Bar value={0.7} w={60} />{:else if GLYPH[k]}<Glyph name={GLYPH[k]} size={15} />{:else if k === 'seek'}<Glyph name="seekb" size={15} /><Glyph name="seekf" size={15} />{/if}{/if}{/each}
    <span class="gap"></span>{#if prefs.bar.includes('speed')}<span class="num">1x</span>{/if}{#if prefs.bar.includes('script')}<span class="word0">Script</span>{/if}{#if prefs.bar.includes('motion')}<button>Motion</button>{/if}<button>Options</button></div>
</div>

<style>
  .mock { overflow: hidden; margin-bottom: 1.1rem; padding: .9rem 1rem .8rem; color: var(--tx); border: 1px solid var(--line-2);
    background: radial-gradient(120% 140% at 8% 60%, color-mix(in oklab, var(--highlight) 34%, transparent), transparent 55%), radial-gradient(90% 120% at 95% 10%, color-mix(in oklab, var(--reality) 34%, transparent), transparent 60%), var(--bg-sunken); }
  .head { display: flex; align-items: center; gap: 1rem; }
  .head > :global(.room) { flex: 1; }
  button:not(.bare) { min-height: 1.7rem; padding: 0 .7rem; font-size: .62rem; }
  .bar0 .go { width: 2rem; height: 2rem; padding: 0; }
  .lane { margin-top: .5rem; }
  .strip { position: relative; margin-top: .4rem; }
  .strip i { position: absolute; left: 36%; top: -2px; bottom: 0; width: 2px; background: var(--tx-hi); }
  .bar0 { display: flex; align-items: center; gap: .7rem; margin-top: .5rem; font-size: .8rem; white-space: nowrap; }
  .bar0 .num { color: var(--tx-mut); } .bar0 b { font-weight: 500; color: var(--tx-hi); }
  .bar0 > :global(*) { flex: none; }
  .bar0 .gap { flex: 1; }
  @media (max-width: 700px) { .word0 { display: none; } }
</style>
