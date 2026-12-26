<script>
  // The Motion panel over the player's controls: the curve between a script's points, the lane of strokes ahead, the tube,
  // and this video's own timing for its script.
  import { INTERP, shape } from './lib/interp.js';
  import { AHEAD, SPANS, TALL } from './lib/prefs.js';
  /** dev, D: device.js's state and player; own: the device plans its own motion; set(name, value): a preference; hint(command):
   *  its key, for a tooltip; shift: ms the script comes later here, null where it cannot be kept; onshift(ms) */
  let { dev, D, own, prefs, set, hint, shift, onshift } = $props();
  // each choice as it moves: the same five points along its own curve
  const S = [[0, 5], [260, 80], [500, 90], [700, 10], [1000, 30]].map(([at, pos]) => ({ at, pos }));
  const line = (type) => shape(S, type, 20, 900).map((p, i) => `${i ? 'L' : 'M'}${2 + p.at * 0.052} ${22 - p.pos * 0.2}`).join('');
</script>

<div class="curve"><span id="interp">Between points</span>
  <span class="seg" role="group" aria-labelledby="interp">{#each Object.entries(INTERP) as [k, [name, what]]}<button aria-pressed={dev.interp === k} title={what} disabled={own} onclick={() => D.set('interp', k)} data-testid="interp-{k}"><svg viewBox="0 0 56 24" width="56" height="24" aria-hidden="true"><path d={line(k)} /></svg>{name}</button>{/each}</span>
  <p data-testid="interp-says">{own ? 'This device plans its own motion between points.' : `${INTERP[dev.interp][1]}.`}</p></div>
<label class="opt cut" title="When the strokes ahead show over the timeline{hint('ahead')}"><span>Motion ahead</span><select value={prefs.ahead} onchange={(e) => set('ahead', e.currentTarget.value)} data-testid="ahead-when">
  {#each Object.entries(AHEAD) as [k, name]}<option value={k}>{name}</option>{/each}</select></label>
<label class="opt" title="The timeline zooms in on the strokes around the playhead. Off, they have a lane over it"><span>Motion in the timeline</span><input type="checkbox" checked={prefs.lens} disabled={prefs.ahead === 'off'} onchange={(e) => set('lens', e.currentTarget.checked)} data-testid="lens" /></label>
<label class="opt" title="How much time the motion shows. The wheel over it does the same"><span>Motion length</span><select value={prefs.span} disabled={prefs.ahead === 'off'} onchange={(e) => set('span', Number(e.currentTarget.value))} data-testid="ahead-span">
  {#each SPANS as s}<option value={s}>{s} s</option>{/each}</select></label>
<div class="opt"><span id="tall">Motion height</span><span class="seg" role="group" aria-labelledby="tall">{#each Object.entries(TALL) as [k, name]}<button aria-pressed={prefs.tall === Number(k)} onclick={() => set('tall', Number(k))} data-testid="tall-{k}">{name}</button>{/each}</span></div>
<label class="opt" title="Cells under the line, denser near it"><span>Cells under the line</span><input type="checkbox" checked={prefs.cells} onchange={(e) => set('cells', e.currentTarget.checked)} data-testid="lane-cells" /></label>
<label class="opt" title="The stroke as a tube over the picture. Drag it, wheel to resize"><span>Position tube</span><input type="checkbox" checked={prefs.sim} onchange={(e) => set('sim', e.currentTarget.checked)} data-testid="sim-on" /></label>
{#if shift !== null}<div class="opt cut" title="Moves the script in this video only, and is kept with it. The device's own offset is in Device"><span>Script timing</span><span class="step"><button title="10 ms earlier" aria-label="10 ms earlier" onclick={() => onshift(shift - 10)} data-testid="shift-less">-10</button><button class="bare num at0" title="Back to 0" onclick={() => onshift(0)} data-testid="shift">{shift > 0 ? '+' : ''}{shift} ms</button><button title="10 ms later" aria-label="10 ms later" onclick={() => onshift(shift + 10)} data-testid="shift-more">+10</button></span></div>{/if}

<style>
  .seg svg { overflow: visible; }
  .seg path { fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linejoin: round; }
  .curve button { flex-direction: column; gap: .45rem; min-height: 4rem; }
  .cut { margin-top: .25rem; padding-top: .55rem; border-top: 1px solid var(--line-2); min-height: 2.9rem; }
  .step { display: flex; align-items: center; }
  .step .num { text-align: center; }
  .step .num:hover { color: var(--highlight); }
</style>
