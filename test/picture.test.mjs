import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAIN, cleanPic, held, insideOf, place, ratioOf, zoomAt } from '../src/lib/picture.js';

const S = (pic = {}, o = {}) => ({ w: 1600, h: 900, ratio: 16 / 9, fit: 'contain', top: 0, pic: { ...PLAIN, ...pic }, ...o });
// where a point of the element (from its middle) comes to on the stage
const at = (s, x, y) => { const [, tx, ty] = /translate\((.*?)px, (.*?)px\)/.exec(place(s).transform).map(Number), k = Number(/scale\((.*?)\)/.exec(place(s).transform)[1]), a = (s.pic.turn * Math.PI) / 180, f = s.pic.flip ? -1 : 1;
  return [s.w / 2 + tx + f * k * (x * Math.cos(a) - y * Math.sin(a)), s.h / 2 + ty + k * (x * Math.sin(a) + y * Math.cos(a))].map((v) => Math.round(v) + 0); };

test('a plain picture needs nothing, and junk is plain', () => {
  assert.equal(place(S()), null);
  assert.deepEqual(cleanPic({ zoom: 'x', turn: 45, flip: 1, crop: NaN, brightness: 9 }), { ...PLAIN, brightness: 1.5 });
  assert.deepEqual(cleanPic(undefined), PLAIN);
});
test('a turn fits the other way, Fill covers, a mirror is of what is seen', () => {
  const s = S({ turn: 90 });
  assert.deepEqual([at(s, 800, 0), at(s, -800, 0)], [[800, 900], [800, 0]], 'its width is the height of the stage');
  assert.deepEqual(at(S({ turn: 90 }, { fit: 'cover' }), 0, 450), [0, 450]);
  assert.deepEqual(at(S({ turn: 90, flip: true }), 0, 450), [1053, 450]);
  assert.equal(ratioOf(16 / 9, S({ turn: 270, crop: 2 }).pic), 0.5);
});
test('borders cut off: what is inside fills the stage', () => {
  const s = S({ crop: 4 / 3 }, { w: 1200, h: 900 }); // 16:9 with black at the sides, in a 4:3 window
  assert.deepEqual(at(s, 450, 337.5), [1200, 900]);
  assert.equal(place(s).clip, 'inset(112.5px 150px)');
});
test('zoom keeps the point under the pointer, stays at the edges, and goes back to plain', () => {
  let s = S(); // the stage's point 1200, 300 is 400, -150 from the middle
  s = S(zoomAt(s, 2, 1200, 300));
  assert.deepEqual(at(s, 400, -150), [1200, 300]);
  s = S(zoomAt(s, 5, 1200, 300));
  assert.deepEqual(at(s, 400, -150), [1200, 300]);
  assert.deepEqual(held(s, 9, -9), { x: 2, y: -2, zoom: 5 });
  assert.deepEqual(zoomAt(s, 1), { zoom: 1, x: 0, y: 0 });
  // under a picture that sits high there is black until it is tall enough; it grows without a jump
  const tall = (zoom) => S({ zoom }, { h: 1200, top: 20 });
  assert.deepEqual(at(tall(1.0001), 0, -450)[1], 20);
  assert.ok(Math.abs(at(tall(1.333), 0, -450)[1]) <= 1 && at(tall(1.34), 0, 450)[1] >= 1200);
});
test('borders are found in what the frames had', () => {
  const l = (n, a, b) => Array.from({ length: n }, (_, i) => (i >= a && i < b ? 200 : 16));
  assert.equal(insideOf(l(180, 22, 158), l(320, 0, 320)), 320 / 136);
  assert.equal(insideOf(l(180, 1, 180), l(320, 0, 320)), 0);
  assert.equal(insideOf(l(180, 0, 0), l(320, 0, 0)), 0, 'black all over');
  assert.equal(insideOf(l(180, 40, 158), l(320, 0, 320)), 320 / 136, 'the narrower side counts');
});
