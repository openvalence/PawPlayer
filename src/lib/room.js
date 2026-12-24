// room.js -- where the picture sits when the window is taller than it. The spare height goes under the picture first, as far
// as the controls need it, so they and the motion ahead lie on the black there and cover as little of it as they can.
// With no motion ahead on screen (lane false) the picture is in the middle.

/** w, h: the stage; ratio: the picture's width by height; foot, head: the height the controls and the title take, px.
 *  -> top: px from the stage's top to the picture; foot, head: whether each lies clear of it. */
export function pictureRoom({ w, h, ratio, foot, head, lane }) {
  const spare = ratio ? Math.max(0, h - w / ratio) : 0;
  const below = lane ? Math.max(spare / 2, Math.min(spare, foot)) : spare / 2, top = spare - below;
  return { top: Math.round(top), foot: !!spare && below >= foot, head: !!spare && top >= head };
}
