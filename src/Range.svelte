<script>
  // The two ends of the stroke, as lines across what lies in it (the scope): each is dragged up and down. Two native range
  // inputs, upright and unseen, lie over it; only their thumbs take the pointer, so each end is focused and moved by the
  // arrows by itself. What is outside the range is dimmed. The center, what the intensity scales the strokes around, is a
  // third one, a grip at the left edge: % of the range from its bottom.
  let { lo, hi, center = 50, gap = 5, onchange, oncenter, label, children } = $props();   // 0..100; onchange([lo, hi]), oncenter(%)
  const mid = $derived(lo + ((hi - lo) * center) / 100);
  const at = (v) => `calc(${PAD}px + (100% - ${2 * PAD}px) * ${1 - v / 100})`;   // where a native 16 px thumb has its middle
  const PAD = 8;
</script>

<div class="range">
  {@render children?.()}
  <i class="out" style:height={at(hi)}></i><i class="out low" style:top={at(lo)}></i>
  <i class="mid" style:top={at(mid)}></i>
  <b style:top={at(hi)}><span class="mono">{hi}</span></b><b class="low" style:top={at(lo)}><span class="mono">{lo}</span></b>
  <input type="range" min="0" max="100" value={lo} aria-label="{label}, bottom" title="{label}, bottom" oninput={(e) => { onchange([Math.min(e.currentTarget.valueAsNumber, hi - gap), hi]); e.currentTarget.value = lo; }} />
  <input type="range" min="0" max="100" value={hi} aria-label="{label}, top" title="{label}, top" oninput={(e) => { onchange([lo, Math.max(e.currentTarget.valueAsNumber, lo + gap)]); e.currentTarget.value = hi; }} />
  <input class="grip" type="range" min="0" max="100" value={mid} aria-label="Center of the strokes" title="Center the intensity scales the strokes around. Right-click for the middle" aria-valuetext="{center}% of the range" oncontextmenu={(e) => { e.preventDefault(); oncenter(50); }}
    oninput={(e) => { oncenter(Math.min(100, Math.max(0, ((e.currentTarget.valueAsNumber - lo) * 100) / (hi - lo)))); e.currentTarget.value = mid; }} />
</div>

<style>
  .range { position: relative; padding: 8px 0; overflow-x: clip; }  /* the thumbs are 100vw wide */
  .out { position: absolute; left: 0; right: 0; top: 0; background: rgb(8 9 11 / .7); pointer-events: none; }
  .out.low { bottom: 0; }
  b { position: absolute; left: 0; right: 0; height: 2px; margin-top: -1px; background: var(--highlight); pointer-events: none; }
  b span { position: absolute; right: 0; bottom: 0; min-width: 2.4rem; padding: .2rem .35rem; background: var(--highlight); color: var(--bg); font-size: .68rem; font-weight: 500; line-height: 1; text-align: center; }
  b.low span { bottom: auto; top: 0; }
  input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; pointer-events: none; appearance: none; background: none; writing-mode: vertical-lr; direction: rtl; }
  input::-webkit-slider-thumb { appearance: none; pointer-events: auto; width: 100vw; height: 16px; cursor: ns-resize; }
  .mid { position: absolute; left: 0; right: 0; height: 1px; background: repeating-linear-gradient(90deg, var(--tx-mut) 0 2px, transparent 2px 7px); pointer-events: none; }
  .mid::before { content: ''; position: absolute; left: 0; top: -5px; width: 7px; height: 11px; background: var(--tx-hi); }
  input.grip { right: auto; width: 24px; }
  input.grip::-webkit-slider-thumb { width: 24px; }
  .range:has(.grip:hover) .mid::before, .range:has(.grip:focus-visible) .mid::before { background: var(--highlight); }
  .range:has(input:focus-visible) { outline: 2px solid var(--highlight); outline-offset: 2px; }
</style>
