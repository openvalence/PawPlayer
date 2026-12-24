<script>
  // The subtitles over the picture. The browser reads the WebVTT and says which cues are due (a <track> that it does not show itself);
  // they are drawn here, so their size, color and place are Options' choice and they stay clear of the controls.
  /** film: the <video>; vtt: the text; delay: ms they come later, less what the film starts at (a transcode); look: prefs.cue; bottom, top: css px kept free of them. */
  let { film, vtt, delay = 0, look, bottom, top } = $props();
  let shown = $state.raw([]), track = $state.raw(null), was = [];
  const FAR = 1e7; // a cue moved before the start is never due
  $effect(() => {
    const el = document.createElement('track'), url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' })), due = () => { shown = [...(el.track.activeCues ?? [])]; };
    Object.assign(el, { kind: 'subtitles', src: url });
    el.onload = () => { was = [...el.track.cues].map((c) => [c, c.startTime, c.endTime]); track = el.track; };
    film.append(el);
    el.track.mode = 'hidden';
    el.track.oncuechange = due;
    return () => { el.track.oncuechange = null; el.remove(); URL.revokeObjectURL(url); shown = []; track = null; };
  });
  $effect(() => {
    if (!track) return;
    const s = delay / 1000;
    for (const [c, a, b] of was) { const gone = b + s <= 0; c.startTime = gone ? FAR : Math.max(0, a + s); c.endTime = gone ? FAR + 1 : b + s; }
    shown = [...(track.activeCues ?? [])];
  });
  const fill = (n, c) => { n.replaceChildren(c.getCueAsHTML()); };
</script>

<div class="subs" data-size={look.size} data-ink={look.ink} data-back={look.back} style={look.at === 'top' ? `top: ${top}px` : `bottom: ${bottom}px`}>
  {#each shown as c (c)}<p data-testid="cue"><span use:fill={c}></span></p>{/each}
</div>

<style>
  .subs { --size: 4.1; position: absolute; left: 4%; right: 4%; display: grid; gap: .3em; justify-items: center; text-align: center; font-size: max(13px, calc(var(--size) * 1cqmin)); line-height: 1.42; font-weight: 500; pointer-events: none; transition: bottom .15s, top .15s; }
  [data-size=s] { --size: 3.1; } [data-size=l] { --size: 5.4; } [data-size=xl] { --size: 7.4; }
  .subs { color: var(--tx-hi); } [data-ink=warm] { color: color-mix(in oklab, var(--warn) 70%, var(--tx-hi)); } [data-ink=theme] { color: color-mix(in oklab, var(--highlight) 55%, var(--tx-hi)); }
  span { white-space: pre-line; overflow-wrap: anywhere; }
  [data-back=box] span { padding: .08em .4em; background: rgb(0 0 0 / .68); box-decoration-break: clone; -webkit-box-decoration-break: clone; }
  [data-back=edge] span { paint-order: stroke fill; -webkit-text-stroke: .16em rgb(0 0 0 / .9); }
  [data-back=none] span { text-shadow: 0 .06em .16em #000; }
</style>
