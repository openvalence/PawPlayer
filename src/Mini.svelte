<script>
  // The video small in a corner of the window while the library or Stash is over the player. This lies on the picture: a press on it goes
  // back to the whole player, a drag takes it to another corner, the wheel sizes it. What shows here still plays, so the device goes on.
  import Glyph from './Glyph.svelte';
  import { MINI } from './lib/prefs.js';
  /** box: the element that moves; at: prefs.mini; onplace(at); share: 0..1 played. */
  let { box, title, running, share, at, onplace, onplay, onfull, onclose, hint } = $props();
  let from = null, dragged = false;
  function move(e) {
    if (!from) return;
    const dx = e.clientX - from.x, dy = e.clientY - from.y;
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    dragged = true;
    box.style.translate = `${dx}px ${dy}px`;
  }
  function up(e) {
    if (!from) return;
    from = null;
    if (!dragged) { if (e.type === 'pointerup') onfull(); return; }
    const r = box.getBoundingClientRect(), room = box.offsetParent.getBoundingClientRect(), to = (r.top + r.height / 2 < room.top + room.height / 2 ? 't' : 'b') + (r.left + r.width / 2 < room.left + room.width / 2 ? 'l' : 'r');
    box.style.translate = '';
    onplace({ ...at, at: to }, r);
  }
  // the arrows take it to a corner too
  function key(e) {
    const to = { ArrowUp: `t${at.at[1]}`, ArrowDown: `b${at.at[1]}`, ArrowLeft: `${at.at[0]}l`, ArrowRight: `${at.at[0]}r` }[e.key];
    if (!to) return;
    e.preventDefault();
    e.stopPropagation();
    onplace({ ...at, at: to }, box.getBoundingClientRect());
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="mini0" data-testid="mini" onwheel={(e) => { e.preventDefault(); onplace({ ...at, w: Math.min(MINI[1], Math.max(MINI[0], at.w - Math.sign(e.deltaY) * 32)) }); }}
  onpointerdown={(e) => { if (e.button || e.target.closest('.row')) return; from = { x: e.clientX, y: e.clientY }; dragged = false; e.currentTarget.setPointerCapture(e.pointerId); }}
  onpointermove={move} onpointerup={up} onpointercancel={up}>
  <button class="bare full" title="Back to the player{hint('mini')}. Drag to another corner, wheel to resize" aria-label="Back to the player" onclick={(e) => !e.detail && onfull()} onkeydown={key} data-testid="mini-full"></button>
  <div class="row">
    <button class="icon" title={running ? 'Pause' : 'Play'} aria-label={running ? 'Pause' : 'Play'} onclick={onplay} data-testid="mini-play"><Glyph name={running ? 'pause' : 'play'} /></button>
    <span>{title}</span>
    <button class="icon" title="Close the video" aria-label="Close the video" onclick={onclose} data-testid="mini-close"><Glyph name="close" /></button>
  </div>
  <i style:width="{share * 100}%"></i>
</div>

<style>
  .mini0 { position: absolute; inset: 0; touch-action: none; }
  .full { position: absolute; inset: 0; width: 100%; }
  .full:focus-visible { outline-offset: -3px; }
  .row { position: absolute; inset: auto 0 0 0; display: flex; align-items: center; gap: .3rem; padding: 1.6rem .3rem .35rem; background: linear-gradient(transparent, rgb(0 0 0 / .85) 60%); opacity: 0; transition: opacity .12s; pointer-events: none; }
  .row span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .85rem; color: var(--tx-hi); }
  .mini0:hover .row, .mini0:focus-within .row { opacity: 1; }
  .mini0:hover .row button, .mini0:focus-within .row button { pointer-events: auto; }
  i { position: absolute; left: 0; bottom: 0; height: 2px; background: var(--highlight); pointer-events: none; }
  @media (pointer: coarse) { .row { opacity: 1; } .row button { pointer-events: auto; } }
</style>
