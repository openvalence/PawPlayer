<script>
  // The stroke as a tube over the picture: filled as far as the device, or the script with none, is now. A drag moves it,
  // the wheel makes it taller or shorter. place: {x, y (0..1 of the room it can move in), h (css px)}.
  let { at, place, onplace } = $props();
  let from = null, el;
  const lim = (v, a, b) => Math.min(b, Math.max(a, v));
  function move(e) {
    if (!from) return;
    const room = el.offsetParent, w = room.clientWidth - el.offsetWidth, h = room.clientHeight - el.offsetHeight;
    onplace({ ...place, x: lim(from.x + (e.clientX - from.cx) / w, 0, 1), y: lim(from.y + (e.clientY - from.cy) / h, 0, 1) });
  }
</script>

<div class="tube" bind:this={el} role="presentation" title="Drag to move, wheel to resize" data-testid="sim" data-at={at}
  style:height="{place.h}px" style:width="{Math.round(place.h / 5)}px" style:left="calc({place.x} * (100% - {Math.round(place.h / 5)}px))" style:top="calc({place.y} * (100% - {place.h}px))"
  onpointerdown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); from = { ...place, cx: e.clientX, cy: e.clientY }; }}
  onpointermove={move} onpointerup={() => (from = null)} onpointercancel={() => (from = null)}
  onwheel={(e) => onplace({ ...place, h: lim(place.h - Math.sign(e.deltaY) * 20, 100, 420) })}>
  <i style:clip-path="inset({(1 - at) * 100}% 0 0)"></i><b style:top="{(1 - at) * 100}%"></b>
</div>

<style>
  .tube { position: absolute; z-index: 1; background: rgb(8 9 11 / .6); box-shadow: inset 0 0 0 1px var(--line-4); cursor: grab; touch-action: none; }
  .tube:active { cursor: grabbing; }
  i { position: absolute; inset: 3px; background: linear-gradient(var(--highlight), var(--reality)); mask: var(--most) 0 100% / var(--cells); }
  b { position: absolute; left: -4px; right: -4px; height: 3px; margin-top: -1px; background: var(--tx-hi); }
</style>
