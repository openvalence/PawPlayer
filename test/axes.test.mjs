// More than a stroke: the interpolation types (lib/interp.js), a device with every axis (lib/device.js lanes), the TCode
// bridge (lib/tcode.js), the Valence bridge (lib/valence.js) and scripts split over one file per axis (lib/load.js).
// Every device here is a fake inside this file; nothing opens a port or a socket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shape, makimaSlopes, wander, quietParts, INTERP, reshape } from '../src/lib/interp.js';
import { devicePlayer, PARK_AFTER } from '../src/lib/device.js';
import { tcodeBridge, readAnswer, AXES } from '../src/lib/tcode.js';
import { valenceBridge, segmentStream, blocked } from '../src/lib/valence.js';
import { loadFunscript, joinAxes } from '../src/lib/load.js';
import { fakeBridge } from '../packages/device/bridge.js';
import { createLocalHub } from '../packages/valence-client/localhub.js';

const S = [[0, 10], [400, 90], [900, 20], [2000, 20], [2300, 80], [2700, 0]].map(([at, pos]) => ({ at, pos }));
const settle = (ms = 5) => new Promise((ok) => setTimeout(ok, ms));

test("every interpolation keeps the script's points, in order and inside 0 to 100", () => {
  for (const type of Object.keys(INTERP)) {
    const out = shape(S, type, 40, 400);
    for (const p of S) assert.ok(out.some((o) => o.at === p.at && o.pos === p.pos && !o.sub), `${type} lost the point at ${p.at}`);
    assert.ok(out.every((o, i) => o.pos >= 0 && o.pos <= 100 && (!i || o.at > out[i - 1].at)), type);
    assert.deepEqual(shape([], type, 40), []);
    assert.equal(shape(S.slice(0, 1), type, 40).length, 1);
  }
  assert.equal(shape(S, 'linear', 40), S);
  assert.ok(shape(S, 'makima', 40).length > 40);
  assert.deepEqual(makimaSlopes([0, 1, 2, 3].map((i) => ({ at: i * 100, pos: i * 10 }))).map((x) => +x.toFixed(9)), [0.1, 0.1, 0.1, 0.1], 'a straight line stays one');
});
test('step waits at a point, then moves as fast as the limit lets it and arrives on time', () => {
  assert.deepEqual(shape(S.slice(0, 2), 'step', 40, 400), [{ at: 0, pos: 10 }, { at: 200, pos: 10 }, { at: 400, pos: 90 }]);
  assert.deepEqual(shape(S.slice(0, 2), 'step', 40, 100), S.slice(0, 2), 'no time to wait: the whole gap');
});
test('quiet parts: 15 s or more with no move on any axis, never the end', () => {
  const stroke = [[20000, 0], [21000, 900], [22000, 0], [60000, 5], [61000, 900], [300000, 900]];
  assert.deepEqual(quietParts({ stroke }), [{ a: 0, b: 20000 }, { a: 22000, b: 60000 }]);
  assert.deepEqual(quietParts({ stroke, roll: [[30000, 0], [31000, 500]] }), [{ a: 0, b: 20000 }, { a: 31000, b: 60000 }]);
  assert.deepEqual(quietParts({}), []);
});

// ---- a device with every axis ----
const K = Array.from({ length: 61 }, (_, i) => [i * 500, i % 2 ? 900 : 100]);
async function many({ channels, device: extra } = {}) {
  const v = { t: 0, media: 0, playing: false, channels }, kept = {};
  const F = fakeBridge({ scanDelayMs: 0, now: () => v.t, devices: [{ index: 0, name: 'Six', gap_ms: 0, step_ms: 20, profile: 'osr2', other: [], linear: AXES.map(([, axis], feature) => ({ feature, axis, range: [0, 10000], ms: null })), ...extra }] });
  const D = devicePlayer({
    transport: () => ({ src: 'a', playing: v.playing, rate: 1, mediaMs: v.media }), channel: (n) => v.channels[n] ?? null, pause() {},
    bridges: [{ id: 'fake', ok: true, make: () => F }], store: { get: () => kept, set: (k) => Object.assign(kept, k) }, ticker: () => () => {}, now: () => v.t,
  });
  await D.connect(); await settle();
  D.setEnabled(true);
  assert.equal(D.state.enabled, true, D.state.note);
  const run = (ms) => { for (const end = v.t + ms; v.t < end;) { v.t += 5; if (v.playing) v.media += 5; D.tick(v.t); } };
  const of = (axis) => F.log.filter((c) => c.feature === AXES.findIndex((a) => a[1] === axis) && c.position != null);
  return { v, D, F, run, of, kept };
}

test('each scripted axis moves on its own channel; one with no script stays still until it is given motion', async () => {
  const R = await many({ channels: { stroke: K, twist: K.map(([t, p]) => [t, 1000 - p]) } });
  assert.equal(R.D.state.profileId, 'osr2', 'the connection says which profile');
  R.v.playing = true; R.run(6000);
  assert.ok(R.of('stroke').length > 50 && R.of('twist').length > 50);
  assert.equal(R.of('roll').length, 0);
  R.D.set('roll', { fill: 'follow', amount: 40 }); R.D.set('pitch', { fill: 'wander' });
  R.run(6000);
  const roll = R.of('roll').slice(5).map((c) => c.position);
  assert.ok(Math.min(...roll) >= 3000 && Math.max(...roll) <= 7000, 'the amount is its travel around the middle');
  assert.ok(R.of('pitch').length > 20);
  assert.deepEqual(R.kept.per.Six.axes.roll, { amount: 40, invert: false, fill: 'follow' }, 'kept for this device');
  R.D.set('roll', { amount: 0 }); R.run(4000);
  assert.equal(R.of('roll').at(-1).position, 5000, 'off, it goes to its middle');
  assert.ok(R.of('roll').at(-1).ms >= 2000, 'slowly');
});
test('a vibration is off when the video pauses, and an axis nobody moved sends nothing', async () => {
  const R = await many({ channels: { stroke: K, vibrate: [[0, 800], [30000, 800]] } });
  R.run(3000);
  assert.equal(R.F.log.length, 0, 'paused, nothing is sent');
  R.v.playing = true; R.run(3000);
  assert.equal(R.of('vibrate').at(-1).position, 8000);
  R.v.playing = false; R.run(100);
  assert.equal(R.of('vibrate').at(-1).position, 0);
  assert.equal(R.of('surge').length, 0);
});
test('after a pause the stroke parks once, where it was told to, and only after it has played', async () => {
  const R = await many({ channels: { stroke: K } });
  R.D.set('park', 'bottom');
  R.run(PARK_AFTER * 2);
  assert.equal(R.F.log.length, 0, 'it has not played yet');
  R.v.playing = true; R.run(4300); R.v.playing = false; R.run(PARK_AFTER - 200);
  const n = R.of('stroke').length;
  R.run(10000);
  assert.equal(R.of('stroke').length, n + 1);
  assert.equal(R.of('stroke').at(-1).position, 0);
  assert.ok(R.of('stroke').at(-1).ms >= 2000);
  R.v.playing = true; R.run(2000);
  assert.ok(R.of('stroke').length > n + 5, 'and it plays on');
});

// ---- TCode ----
const DEVICE = 'SR6 Alpha\nTCode v0.3\nL0 0 9999 Up\nL1 0 9999 Forward\nR0 0 9999 Twist\nV0 0 9999 Vibe1\n';
function fakePort(answer = DEVICE) {
  const calls = [], P = { calls, dead: false, get lines() { return calls.filter(([c]) => c === 'tcode_send').map(([, a]) => a.line); } };
  P.invoke = async (c, a) => { calls.push([c, a]); if (P.dead) throw 'it was unplugged or switched off'; return c === 'tcode_open' ? answer : undefined; };
  return P;
}
test('TCode: the device says its name and axes; the moves of one tick are one line', async () => {
  assert.deepEqual(readAnswer(DEVICE), { name: 'SR6 Alpha', ids: ['L0', 'L1', 'R0', 'V0'] });
  let t = 0;
  const P = fakePort(), B = tcodeBridge({ via: 'COM5', invoke: P.invoke, now: () => t });
  await B.start();
  const [d] = await B.devices();
  assert.equal(d.name, 'SR6 Alpha');
  assert.deepEqual(d.linear.map((l) => l.axis), ['stroke', 'surge', 'twist', 'vibrate']);
  await Promise.all([B.linear(0, 0, 9999, 200), B.linear(0, 3, 42, 100)]);
  assert.deepEqual(P.lines, ['L09999I200 R00042I100\n']);
  t = 300;
  await B.linear(0, 0, 0, 200);   // from a place it knows: a first move has none, and is left to DSTOP
  t = 400;
  await B.stopAll();
  assert.equal(P.lines[2], 'L05000I100 V00000I100\n', 'what moves is held half way, the twist had arrived');
  assert.equal(P.lines[3], 'DSTOP\n');
  await B.shutdown();
  assert.equal(P.calls.at(-1)[0], 'tcode_close');
});
test('TCode: a device that says nothing gets every axis; one that goes away is said', async () => {
  const P = fakePort(''), B = tcodeBridge({ via: 'udp', host: 'tcode.local:8000', invoke: P.invoke }), gone = [];
  B.onClosed((why) => gone.push(why));
  await B.start();
  const [d] = await B.devices();
  assert.equal(d.linear.length, AXES.length);
  assert.equal(d.answered, false);
  P.dead = true;
  await assert.rejects(B.linear(0, 0, 1, 100));
  assert.match(gone[0], /unplugged/);
  await assert.rejects(tcodeBridge({ via: '', invoke: P.invoke }).start(), /No serial port/);
});
test('TCode over a WebSocket sends the same lines', async () => {
  const sent = [];
  class Sock { constructor(url) { this.url = url; this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen(); }); } send(l) { sent.push(l); if (l.startsWith('D0')) this.onmessage?.({ data: DEVICE }) ?? setTimeout(() => this.onmessage({ data: DEVICE })); } close() { this.readyState = 3; } }
  const B = tcodeBridge({ via: 'ws', host: 'fake:80', WebSocketImpl: Sock, answerMs: 20 });
  await B.start();
  assert.equal((await B.devices())[0].name, 'SR6 Alpha');
  await B.linear(0, 0, 5000, 250);
  assert.equal(sent.at(-1), 'L05000I250\n');
});

// ---- Valence ----
const catalogBytes = new Uint8Array(readFileSync(new URL('../packages/valence-client/test/fixtures/neutrino-catalog.bin', import.meta.url)));
test("Valence: against the client's own virtual hub, which grants no motion, the reason is said", async () => {
  const hub = createLocalHub({ catalogBytes, identity: { hub_name: 'Bench' } });
  const B = valenceBridge({ host: 'virtual', fetch: async () => { throw new Error('no page'); }, WebSocketImpl: hub.WebSocket });
  await assert.rejects(B.start(), /watch, not move/);
  assert.deepEqual(await B.devices(), []);
});
test('Valence: a move is one timed segment on the stream its catalog names, and a hub that is not ready is not moved', async () => {
  const { decodeCatalog } = await import('../packages/valence-client/catalog.js');
  const catalog = decodeCatalog(catalogBytes), st = segmentStream(catalog), out = [], on = {};
  assert.equal(st.ch, 0x2101);
  const s = {
    catalog, state: { safety: null, identity: { hub_name: 'Bench' } }, on: (k, f) => (on[k] ??= []).push(f), connect: () => setTimeout(() => on.live.forEach((f) => f())), close() {},
    hubNowUs: () => 1000, publish: async () => [{ channel: st.ch, scheduleLatencyUs: 20000 }], publishSegment: (ch, rec, o) => out.push({ ch, rec, ...o }),
  };
  let t = 0;
  const B = valenceBridge({ host: 'bench', fetch: async () => null, session: () => s, now: () => t });
  await B.start();
  assert.equal((await B.devices())[0].name, 'Bench');
  await B.linear(0, 0, 7500, 300, 1.5);
  assert.deepEqual(out[0], { ch: st.ch, rec: { target_norm: 0.75, duration_ms: 300, end_vel_norm: 1.5 }, anchor: 21000 });
  s.state.safety = { homeRequired: true };
  await assert.rejects(B.linear(0, 0, 0, 300, 0), /not homed/);
  assert.equal(out.length, 1);
  assert.equal(blocked({ paused: true, homeRequired: true }), 'it is paused: resume it in Phosphor');
});

// ---- scripts with more than one axis ----
const fun = (...pos) => JSON.stringify({ actions: pos.map((p, i) => ({ at: i * 500, pos: p })) });
test('scene.roll.funscript joins scene.funscript; one with no scene.funscript stays its own', () => {
  const [a, r, x] = [['scene.funscript', fun(0, 100)], ['Scene.R1.funscript', fun(50, 60)], ['other.twist.funscript', fun(1, 2)]].map((f) => loadFunscript(...f));
  const one = joinAxes([a, r, x]);
  assert.deepEqual(one.map((s) => [s.name, Object.keys(s.doc.channels)]), [['scene.funscript', ['stroke', 'roll']], ['other.twist.funscript', ['twist']]]);
  assert.equal(joinAxes([a, r, x], one)[0], one[0], 'the same files are the same source');
  assert.deepEqual(Object.keys(a.doc.channels), ['stroke'], 'the file itself is as it was');
});
test('a funscript that holds every axis in one file is read, 1.1 and 2.0', () => {
  const actions = [{ at: 0, pos: 20 }, { at: 100, pos: 30 }];
  assert.deepEqual(loadFunscript('a.funscript', JSON.stringify({ actions, axes: [{ id: 'R0', actions }, { id: 'Q9', actions }, null] })).doc.channels.twist, [[0, 200], [100, 300]]);
  assert.deepEqual(Object.keys(loadFunscript('a.funscript', JSON.stringify({ actions, channels: { pitch: { actions } } })).doc.channels), ['stroke', 'pitch']);
});

test('strokes for a device: stretched to the ends, halved, and gaps filled, in order and inside 0 to 100', () => {
  const S = (...p) => p.map(([at, pos]) => ({ at, pos })), of = (s) => s.map((p) => [p.at, Math.round(p.pos)]);
  const s = S([0, 40], [500, 60], [1000, 40], [1500, 60], [2000, 40], [2500, 60], [3000, 40], [12000, 40], [12500, 60]);
  assert.equal(reshape(s, {}), s, 'nothing asked for, nothing changed');
  assert.deepEqual(of(reshape(s, { stretch: 100 })).slice(0, 3), [[0, 0], [500, 100], [1000, 0]]);
  assert.deepEqual(of(reshape(s, { stretch: 50 })).slice(0, 2), [[0, 20], [500, 80]]);
  assert.deepEqual(of(reshape(s.slice(0, 7), { strokes: 'half' })), [[0, 40], [1000, 60], [2000, 40], [3000, 60]], 'as deep, half as often');
  const g = reshape(s, { gaps: 'slow' }), inGap = g.filter((p) => p.at > 3000 && p.at < 12000);
  assert.deepEqual(of(inGap), [[5250, 75], [7500, 25], [9750, 75]]);
  assert.deepEqual(g.at(-2), { at: 12000, pos: 40 }, 'the script goes on where it was');
  assert.deepEqual(reshape(S([0, 0], [500, 100], [5000, 100], [5500, 0]), { gaps: 'slow' }).length, 4, 'a short hold stays');
  for (const o of [{ stretch: 100, strokes: 'half', gaps: 'steady' }, { strokes: 'half' }]) {
    const r = reshape(s, o);
    assert.ok(r.every((p, i) => p.pos >= 0 && p.pos <= 100 && (!i || p.at > r[i - 1].at)), JSON.stringify(r));
  }
});
test('TCode: a beat is an empty line to tcode.rs, a WebSocket has none; after a silence nothing is held where it may no longer be', async () => {
  let t = 0;
  const P = fakePort(), B = tcodeBridge({ via: 'COM5', invoke: P.invoke, now: () => t });
  await B.start();
  assert.deepEqual([B.unwatched(), await B.beat(), P.lines], [false, false, ['']]);
  await B.linear(0, 0, 0, 100); t = 200;
  await B.beat(); await B.linear(0, 0, 9999, 4000); t = 1000;
  await B.stopAll();
  assert.equal(P.lines.at(-2), 'L02000I100 V00000I100\n', 'on time: held on its way');
  await B.beat(); await B.linear(0, 0, 0, 100); t = 1200; await B.linear(0, 0, 9999, 4000); t = 2500;
  await B.stopAll();
  assert.deepEqual(P.lines.slice(-2), ['V00000I100\n', 'DSTOP\n'], 'late: tcode.rs may have stopped it on the way');
  const W = tcodeBridge({ via: 'ws', host: 'x' });
  assert.deepEqual([W.unwatched(), W.beat], [true, undefined]);
});
