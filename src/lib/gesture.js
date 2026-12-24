// gesture.js -- what a pointer does on the picture besides a click. A mouse drags a zoomed picture. One finger drawn up or
// down changes something by the half it is on, two fingers zoom. A drag is not a click: eaten() says that the click
// after it is none.
const SLOP = { mouse: 4, touch: 14 };

/** node: what takes the pointers. on.pan(dx, dy): css px since the last call, only while on.zoomed(); on.slide(side, dy, first): a finger's way up (+), side -1 for the
 *  left half and 1 for the right; on.pinch(by, x, y): the zoom times `by` around a point of the node; on.done(): any of them ended. */
export function gestures(node, on) {
  const down = new Map();
  let doing = '', ate = false, span = 0;
  const far = () => { const [a, b] = down.values(); return Math.hypot(a.x - b.x, a.y - b.y); };
  const mid = (r) => { const [a, b] = down.values(); return [(a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top]; };
  const start = (e) => {
    if (e.button) return;
    if (!down.size) { doing = ''; ate = false; }
    down.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    if (down.size === 2) { doing = 'pinch'; ate = true; span = far(); }
  };
  const move = (e) => {
    const p = down.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y, wayX = e.clientX - p.x0, wayY = e.clientY - p.y0, touch = e.pointerType === 'touch';
    if (!doing) {
      if (Math.hypot(wayX, wayY) < SLOP[touch ? 'touch' : 'mouse']) return;
      doing = on.zoomed() ? 'pan' : touch && Math.abs(wayY) > Math.abs(wayX) ? 'slide' : 'none';
      if (doing === 'none') return;
      ate = true;
      node.setPointerCapture(e.pointerId);
      if (doing === 'slide') on.slide(p.x0 - node.getBoundingClientRect().left < node.clientWidth / 2 ? -1 : 1, 0, true);
    }
    p.x = e.clientX; p.y = e.clientY;
    if (doing === 'pan') on.pan(dx, dy);
    else if (doing === 'slide') on.slide(p.x0 - node.getBoundingClientRect().left < node.clientWidth / 2 ? -1 : 1, -dy, false);
    else if (doing === 'pinch' && down.size === 2) { const now = far(); if (now > 0 && span > 0) on.pinch(now / span, ...mid(node.getBoundingClientRect())); span = now; }
  };
  const end = (e) => { if (down.delete(e.pointerId) && !down.size && ate) on.done(); };
  const all = { pointerdown: start, pointermove: move, pointerup: end, pointercancel: end };
  for (const [k, f] of Object.entries(all)) node.addEventListener(k, f);
  return { eaten: () => ate, destroy: () => { for (const [k, f] of Object.entries(all)) node.removeEventListener(k, f); } };
}
