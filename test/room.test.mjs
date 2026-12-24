import test from 'node:test';
import assert from 'node:assert/strict';
import { pictureRoom } from '../src/lib/room.js';

const at = (w, h, o = {}) => pictureRoom({ w, h, ratio: 16 / 9, foot: 220, head: 80, lane: true, ...o });
test('the spare height goes under the picture until the controls fit there', () => {
  assert.deepEqual(at(1280, 720), { top: 0, foot: false, head: false }, 'nothing spare');
  assert.deepEqual(at(1700, 640), { top: 0, foot: false, head: false }, 'wider than the picture');
  assert.deepEqual(at(1280, 860), { top: 0, foot: false, head: false }, '140 px spare, all under it');
  assert.deepEqual(at(1280, 940), { top: 0, foot: true, head: false }, 'the controls fit');
  assert.deepEqual(at(1280, 1020), { top: 80, foot: true, head: true }, 'and the title');
  assert.deepEqual(at(1280, 1320), { top: 300, foot: true, head: true }, 'in the middle when there is plenty');
  assert.deepEqual(at(1280, 860, { lane: false }), { top: 70, foot: false, head: false }, 'no strokes to show: in the middle');
  assert.deepEqual(at(1280, 860, { ratio: 0 }), { top: 0, foot: false, head: false }, 'no picture yet, or it fills the window');
  for (let h = 700, last = 0; h < 1500; h++) { const { top } = at(1280, h); assert.ok(top - last <= 1 && top >= last, `no jump at ${h}`); last = top; }
});
