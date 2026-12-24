import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandOf, padReader, HOLD_MS, REPEAT_MS } from '../src/lib/pad.js';

const pad = (down = [], axes = [0, 0], o = {}) => ({ connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: 0 })), ...o });
test('a button is one press however long it is held; a direction repeats; the stick counts as one', () => {
  const read = padReader();
  assert.deepEqual(read([pad([0])], 0), ['a']);
  assert.deepEqual(read([pad([0])], 5000), []);
  assert.deepEqual(read([pad()], 5010), []);
  assert.deepEqual(read([pad([0, 14])], 5020), ['a', 'ArrowLeft']);
  assert.deepEqual(read([pad([14])], 5020 + HOLD_MS - 1), []);
  assert.deepEqual(read([pad([14])], 5020 + HOLD_MS), ['ArrowLeft']);
  assert.deepEqual(read([pad([14])], 5020 + HOLD_MS + REPEAT_MS), ['ArrowLeft']);
  assert.deepEqual(read([pad([], [-0.9, 0.7])], 5020 + HOLD_MS + REPEAT_MS + 1), [], 'the stick takes over the same way');
  assert.deepEqual(read([pad([], [0.1, 0.7])], 6000), ['ArrowDown']);
  assert.deepEqual(read([null, pad([5], [0, 0], { mapping: '' }), pad([5], [0, 0], { connected: false })], 6100), []);
});
test('a trigger half way, and Back, are stop all', () => {
  const read = padReader(), p = pad();
  p.buttons[7].value = 0.6;
  assert.deepEqual(read([p], 0), ['Pause']);
  assert.deepEqual(read([pad([7, 8])], 10), [], 'still down');
});
test('the right stick is the intensity, and repeats while it is held', () => {
  const read = padReader();
  assert.deepEqual(read([pad([], [0, 0, 0, -0.9])], 0), ['Shift+ArrowUp']);
  assert.deepEqual(read([pad([], [0, 0, 0, -0.9])], HOLD_MS), ['Shift+ArrowUp']);
  assert.deepEqual(read([pad([], [0, 0, 0.9, 0.2])], HOLD_MS + 10), []);
  assert.deepEqual(read([pad([], [0, 0, 0, 0.9])], HOLD_MS + 20), ['Shift+ArrowDown']);
});

test('the right stick is the intensity at first, and can be given another command as a button can', () => {
  assert.deepEqual(['Shift+ArrowUp', 'Shift+ArrowDown'].map((n) => commandOf({}, n)), ['harder', 'softer']);
  assert.equal(commandOf({ 'Shift+ArrowUp': 'zoomIn' }, 'Shift+ArrowUp'), 'zoomIn');
});
