import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS, REPEATS, bound, grouped, keyLabel, keyName, keyOf, rebind } from '../src/lib/keys.js';
import { DEFAULTS, loadPrefs, prefsFrom, prefsText, savePrefs } from '../src/lib/prefs.js';
import { LOOK } from '../src/lib/look.js';
import { toVtt, subsText, subsLabel, audioList, pickAudio } from '../src/lib/tracks.js';

test('keys: no two commands share one at first, and a command given a key takes it', () => {
  const ids = Object.keys(COMMANDS);
  assert.equal(bound({}).size, ids.length);
  assert.ok([...REPEATS].every((id) => ids.includes(id)));
  const own = rebind({}, 'mute', 'f');
  assert.deepEqual(own, { mute: 'f', full: '' });
  assert.equal(bound(own).get('f'), 'mute');
  assert.equal(bound(own).has('m'), false);
  assert.deepEqual(rebind(rebind(own, 'mute', 'm'), 'full', 'f'), {}, 'back to the first keys, nothing is kept');
  for (const k of ['Escape', 'Shift+Escape', 'Pause', 'Tab', 'Shift+Shift', 'Ctrl+Control']) assert.equal(rebind({}, 'play', k), null, k);
  assert.equal(keyOf({ play: '' }, 'play'), '');
});
test('keys: one a person gave stays theirs when a new command starts with it', () => {
  const own = { play: 's' }; // s is Small in the corner at first
  assert.equal(bound(own).get('s'), 'play');
  assert.equal(keyOf(own, 'mini'), '');
});
test('keys: every command is in one group of the sheet', () => {
  assert.deepEqual(grouped().flatMap(([, ids]) => ids).sort(), Object.keys(COMMANDS).sort());
});
test('keys: names', () => {
  assert.equal(keyName({ key: 'O', ctrlKey: true }), 'Ctrl+o');
  assert.equal(keyName({ key: 'ArrowLeft', shiftKey: true }), 'Shift+ArrowLeft');
  assert.deepEqual([' ', 'Shift+ArrowLeft', 'Ctrl+o', '[', 'F5', 'Ctrl+,', ''].map(keyLabel), ['Space', 'Shift+Left', 'Ctrl+O', '[', 'F5', 'Ctrl+,', '']);
});
test('settings: kept, and junk is the default', () => {
  const m = new Map(), store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  assert.deepEqual(loadPrefs(store), DEFAULTS);
  const mine = { ...DEFAULTS, end: 'next', step: 10, look: { ...LOOK, theme: 'custom', low: '#112233', dither: false, cell: 4 }, card: ['length', 'tags'], keys: { play: 'k' } };
  savePrefs(mine, store);
  assert.deepEqual(loadPrefs(store), mine);
  savePrefs({ end: 'toString', step: 7, look: { theme: 'toString', low: 'red', cell: 3.5, scale: 1000, dither: 'no' }, card: ['nope'], keys: { nope: 'k', play: 3 } }, store);
  assert.deepEqual(loadPrefs(store), { ...DEFAULTS, card: [] });
});
test('settings: a file of them, and one that is not', () => {
  const mine = { ...DEFAULTS, cue: { size: 'xl', at: 'top', ink: 'warm', back: 'edge' }, leave: 'mini', mini: { at: 'tl', w: 500 }, deck: 500, pad: { a: 'loop', l3: 'mark', n: '' } };
  assert.deepEqual(prefsFrom(prefsText(mine)), mine);
  assert.deepEqual(prefsFrom('{"format":"pawplayer-settings","prefs":{"cue":{"size":"toString"},"mini":{"at":"x","w":1},"deck":-3,"pad":{"a":"nope","zz":"play"}}}'), { ...DEFAULTS, mini: { at: 'br', w: 240 } });
  for (const t of ['', 'null', '{}', '{"format":"pawplayer-settings"}']) assert.throws(() => prefsFrom(t), /not a file of PawPlayer settings/);
});
test('subtitles: .srt as WebVTT, the encodings and the names', () => {
  assert.equal(toVtt('\uFEFF1\r\n0:00:01,500 --> 00:00:03,000 X1:40\r\n{\\an8}Hi, 1,234\r\n'), 'WEBVTT\n\n1\n00:00:01.500 --> 00:00:03.000\nHi, 1,234\n');
  assert.equal(toVtt('WEBVTT\n\nx'), 'WEBVTT\n\nx');
  assert.equal(subsText(new Uint8Array([0x63, 0xe9])), 'cé');
  assert.equal(subsText(new TextEncoder().encode('cé')), 'cé');
  assert.equal(subsText(new Uint8Array([0xff, 0xfe, 0x63, 0, 0xe9, 0])).replace('\uFEFF', ''), 'cé');
  assert.deepEqual(['a.en.srt', 'a.pt-BR.vtt', 'a.srt', 'a.xq.srt'].map(subsLabel), ['English', 'Brazilian Portuguese', 'a.srt', 'a.xq.srt']);
});
test('audio tracks: labels, and one on at a time', () => {
  const v = { audioTracks: [{ label: 'SoundHandler', language: 'eng', enabled: true }, { label: 'Commentary', language: 'und', enabled: false }] };
  assert.deepEqual(audioList(v), [{ i: 0, label: 'Track 1 · English', on: true }, { i: 1, label: 'Commentary', on: false }]);
  pickAudio(v, 1);
  assert.deepEqual(v.audioTracks.map((t) => t.enabled), [false, true]);
  assert.deepEqual(audioList({}), []);
});
