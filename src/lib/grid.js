// grid.js -- where the cards of the library's grid are, no DOM: rows of `cols` cards, `rh` high, in blocks that each can have
// a heading. Only the blocks and the rows on screen are drawn, so everything here is worked out from the numbers.

/** The groups (library.js groupsOf) as blocks with their place: [{name, rows, y, head, h, from}], from the number of the first
 *  card. head: a heading's height. */
export function blocksOf(groups, cols, rh, head) {
  let y = 0, from = 0;
  return groups.map((g) => {
    const top = g.name ? head : 0, b = { ...g, y, head: top, h: top + Math.ceil(g.rows.length / cols) * rh, from };
    y += b.h;
    from += g.rows.length;
    return b;
  });
}
export const heightOf = (blocks) => (blocks.length ? blocks.at(-1).y + blocks.at(-1).h : 0);
/** The blocks between y0 and y1, each with the rows of cards to draw: [{block, first, cards}], first a card's number in its block. */
export function onScreen(blocks, cols, rh, y0, y1) {
  const out = [];
  for (const b of blocks) {
    if (b.y + b.h <= y0) continue;
    if (b.y >= y1) break;
    const a = Math.max(0, Math.floor((y0 - b.y - b.head) / rh)) * cols, z = Math.max(0, Math.ceil((y1 - b.y - b.head) / rh)) * cols;
    out.push({ block: b, first: a, cards: b.rows.slice(a, z) });
  }
  return out;
}
/** What is at y: {n: the number of the first card of that row, part: how far into the row}, 0 on a heading. */
export function atY(blocks, cols, rh, y) {
  const b = blocks.findLast((x) => x.y <= y) ?? blocks[0];
  if (!b) return { n: 0, part: 0 };
  const into = Math.max(0, y - b.y - b.head), row = Math.min(Math.floor(into / rh), Math.ceil(b.rows.length / cols) - 1);
  return { n: b.from + Math.max(0, row) * cols, part: (into % rh) / rh };
}
/** Where card n is, `part` into its row. */
export function yOf(blocks, cols, rh, { n, part }) {
  const b = blocks.findLast((x) => x.from <= n);
  return b ? b.y + b.head + (Math.floor((n - b.from) / cols) + part) * rh : 0;
}
