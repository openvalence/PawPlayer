// Device playback (src/lib/device.js) with Pawscript's fakeBridge and a simulated clock, and the Intiface Central bridge
// (src/lib/intiface.js) against a small fake Buttplug WebSocket server. Nothing here touches a real device or plays sound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devicePlayer, TEST_MS } from '../src/lib/device.js';
import { intifaceBridge } from '../src/lib/intiface.js';
import { underLimit } from '../src/lib/interp.js';
import { frameClock } from '../src/lib/clock.js';
import { fakeBridge } from '../packages/device/bridge.js';
import { pchipAt } from '../packages/device/feed.js';
import { fakeIntiface, STROKER } from '../e2e/fakeintiface.mjs';

// a seeded generator, so a failure is the same failure every run
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
/** A 10 minute stroke channel, [[ms, 0..1000]]: strokes 300 to 700 ms long between a low (100..300) and a high (700..900). */
function script(ms = 600000) {
  const r = rng(7), K = [];
  for (let t = 0, up = false; t <= ms; t += 300 + Math.round(r() * 400), up = !up) K.push([t, up ? 700 + r() * 200 : 100 + r() * 200]);
  return K;
}

/** The player as device.js sees it. The video's own clock runs at rate x (1 + drift) against the wall clock; its frames,
 *  30 a second, report the true media time and are shown up to 4 ms late, into the real frameClock. src names the source. */
function rig({ K = script(), rate = 1, drift = 0, profileId, store = { get: () => ({ profileId }), set() {} }, devices } = {}) {
  const v = { wall: 0, media: 0, playing: false, rate, nextFrame: 0, src: 'a', K }, c = frameClock(), r = rng(3);
  const F = fakeBridge({ scanDelayMs: 0, now: () => v.wall, ...(devices && { devices }) });
  const paused = [], tickers = [];
  const D = devicePlayer({
    transport: (t) => ({ src: v.src, playing: v.playing, rate: v.rate, mediaMs: c.now(t, v.rate, v.media, v.playing, true) }),
    channel: () => v.K,
    pause: () => { v.playing = false; paused.push(v.wall); },
    bridges: [{ id: 'fake', ok: true, make: () => F }],
    store,
    ticker: (ms) => { const k = { ms, on: true }; tickers.push(k); return () => { k.on = false; }; },
    now: () => v.wall,
  });
  const frame = 1000 / 30;
  const step = (dt = 5) => {   // dt of wall time, then one tick
    v.wall += dt;
    if (v.playing) v.media += dt * v.rate * (1 + drift);
    if (v.playing && v.wall >= v.nextFrame) { c.frame(Math.floor(v.media / frame) * frame, v.wall + r() * 4); v.nextFrame = v.wall + frame; }
    D.tick(v.wall);
  };
  return {
    v, c, F, D, paused, step, tickers, get K() { return v.K; },
    play() { v.playing = true; c.forget(); },
    pause() { v.playing = false; },
    seek(ms) { v.media = ms; c.jump(); },
    /** another source: the element pauses and starts over at 0 with the new script */
    swap(src, K2) { v.src = src; v.K = K2; v.media = 0; v.playing = false; c.jump(); },
  };
}
const settle = () => new Promise((ok) => setTimeout(ok, 5));
async function on(R) {
  await R.D.connect();
  await settle();   // the fake's scan finds its devices
  R.D.setEnabled(true);
  assert.equal(R.D.state.enabled, true, R.D.state.note);
}

/** The device's path rebuilt from the command log: each command moves it in a straight line from where it is to its
 *  position over its duration; a new command starts from wherever the last one had got to. -> at(wall) in 0..1. */
function path(log, steps = 10000) {
  const cmds = [];
  for (const c of log) {
    const prev = cmds.at(-1), to = c.position / steps;
    cmds.push({ t: c.t, ms: c.ms, to, from: prev ? along(prev, c.t) : to });
  }
  function along(c, x) { return x >= c.t + c.ms ? c.to : c.from + ((c.to - c.from) * (x - c.t)) / c.ms; }
  return (x) => {
    let a = 0, b = cmds.length;
    while (a < b) { const m = (a + b) >> 1; if (cmds[m].t <= x) a = m + 1; else b = m; }
    return a ? along(cmds[a - 1], x) : null;
  };
}

/** Plays the 10 minute script at `rate`, the video's clock off by `drift`, with two pauses and three seeks. The timer
 *  fires every 2 to 12 ms, and about one tick in a thousand stalls for 50 to 100 ms. -> the mean error of the device from the
 *  script in the first and the last minute of media, and each pause's wall time. */
async function syncRun(rate, drift) {
  const R = rig({ rate, drift }), S = R.K.map(([at, p]) => ({ at, pos: p / 10 })), r = rng(11);
  await on(R);
  R.play();
  const samples = [], pauses = [];
  let calm = 0, sampled = -Infinity;   // a sample counts once 1.5 s have passed since the last play or seek (the 300 ms move to the script, the first 1 s move)
  const events = new Map([[90000, 'pause'], [200000, 'back'], [260000, 'pause'], [330000, 'ahead'], [420000, 'back']].map(([m, e]) => [m / rate, e]));
  let resumeAt = null;
  while (R.v.media < 599000) {
    const due = [...events.keys()].find((w) => R.v.wall >= w);
    if (due !== undefined) {
      const e = events.get(due);
      events.delete(due);
      if (e === 'pause') { R.pause(); pauses.push(R.v.wall); resumeAt = R.v.wall + 3000; }
      if (e === 'back') { R.seek(R.v.media - 45000); calm = R.v.wall + 1500; }
      if (e === 'ahead') { R.seek(R.v.media + 30000); calm = R.v.wall + 1500; }
    }
    if (resumeAt !== null && R.v.wall >= resumeAt) { R.play(); resumeAt = null; calm = R.v.wall + 1500; }
    R.step(r() < 0.001 ? 50 + r() * 50 : 2 + r() * 10);
    if (R.v.playing && R.v.wall >= calm && R.v.wall - sampled >= 10) { sampled = R.v.wall; samples.push([R.v.wall, R.v.media]); }
  }
  const at = path(R.F.log);
  const err = (lo, hi) => {
    const e = samples.filter(([, m]) => m >= lo && m < hi).map(([w, m]) => Math.abs(at(w) - pchipAt(S, m) / 100));
    return e.reduce((a, b) => a + b, 0) / e.length;
  };
  return { first: err(1500, 60000), last: err(540000, 599000), pauses, at, log: R.F.log };
}

for (const [rate, drift] of [[1, 0.002], [1, -0.002], [2, 0.002], [2, -0.002]]) {
  test(`sync at ${rate}x, the video's clock ${drift > 0 ? '+' : ''}${drift * 100}% off the wall clock, a jittery timer: 10 minutes with pauses and seeks, the last minute no further off the script than the first`, async () => {
    const r = await syncRun(rate, drift);
    console.log(`  ${rate}x ${drift > 0 ? '+' : ''}${drift * 100}%: mean error ${(r.first * 100).toFixed(2)}% of the stroke in the first minute, ${(r.last * 100).toFixed(2)}% in the last (${r.log.length} commands)`);
    assert.ok(r.first < 0.1 && r.last < 0.1, 'it follows the script');
    assert.ok(r.last <= r.first * 1.2 + 0.002, `drift: ${r.first} then ${r.last}`);
    for (const p of r.pauses) {   // the first tick after a pause sends one stop move of 200 ms at most
      const sent = r.log.filter((c) => c.t > p && c.t < p + 3000);
      assert.equal(sent.length, 1, 'one stop move, then nothing while paused');
      assert.ok(sent[0].t - p <= 100 && sent[0].ms <= 200, `the stop went ${sent[0].t - p} ms after the pause and took ${sent[0].ms} ms`);
      assert.equal(r.at(sent[0].t + sent[0].ms), r.at(p + 2990), 'and it stays there');
    }
  });
}

test('nothing is sent before connect and on; a device that leaves turns playback off', async () => {
  const R = rig();
  R.play();
  for (let i = 0; i < 400; i++) R.step();
  await R.D.connect();
  await settle();
  assert.equal(R.D.state.deviceIndex, 0, 'the stroker is picked');
  for (let i = 0; i < 400; i++) R.step();
  assert.equal(R.F.log.length, 0, 'connected but not on: nothing moves');
  R.D.setEnabled(true);
  for (let i = 0; i < 400; i++) R.step();
  assert.ok(R.F.log.length > 0, 'on: it moves');
  const sent = R.F.log.length;
  R.F.drop(0);
  for (let i = 0; i < 400; i++) R.step();
  assert.equal(R.D.state.enabled, false);
  assert.equal(R.F.log.length, sent, 'nothing after it left');
  assert.match(R.D.state.note, /off: Fake stroker is gone/);
  assert.equal(R.D.state.warn, true);
});

test('a refused move turns playback off; stop all pauses, stops and turns it off', async () => {
  const R = rig();
  await on(R);
  R.play();
  for (let i = 0; i < 400; i++) R.step();
  R.D.stopAll();
  await settle();
  assert.equal(R.F.stops, 1);
  assert.equal(R.D.state.enabled, false);
  assert.deepEqual(R.paused, [R.v.wall], 'the video is paused');
  R.D.setEnabled(true);
  R.play();
  R.F.linear = () => Promise.reject(new Error('write timed out'));
  for (let i = 0; i < 400; i++) R.step();
  await settle();
  assert.equal(R.D.state.enabled, false);
  assert.match(R.D.state.note, /Fake stroker refused a move \(write timed out\)/);
});

test('offset, range and profile', async () => {
  const R = rig();
  R.D.nudge(-1); R.D.nudge(-1); R.D.nudge(1);
  assert.equal(R.D.state.offsetMs, -10);
  for (let i = 0; i < 60; i++) R.D.nudge(1);
  assert.equal(R.D.state.offsetMs, 500, 'held to 500 ms');
  R.D.set('range', [80, 82]);
  assert.deepEqual(R.D.state.range, [80, 85], 'at least 5% wide');
  R.D.set('profileId', 'nope');
  assert.equal(R.D.state.profileId, 'generic');
  R.D.set('range', [20, 40]);
  await on(R);
  R.play();
  for (let i = 0; i < 4000; i++) R.step();
  const p = R.F.log.slice(5).map((c) => c.position / 10000);
  assert.ok(Math.min(...p) >= 0.2 - 1e-9 && Math.max(...p) <= 0.4 + 1e-9, `inside the range: ${Math.min(...p)}..${Math.max(...p)}`);
});

const flat = (p, every = 600000) => Array.from({ length: 600000 / every + 1 }, (_, i) => [i * every, p]);
const ticks = (R, n) => { for (let i = 0; i < n; i++) R.step(); };

test('a new source while playing stops the device where it was; only a play moves it to the new script, over 300 ms', async () => {
  const R = rig({ K: flat(100), profileId: 'nucleus-capstan' });   // the Capstan: no speed clamp, the worst case
  await on(R);
  R.play();
  ticks(R, 400);
  const n = R.F.log.length;
  // a new src and its script while the element still reports playing for a few ticks, then paused at 0, as a <video> does
  R.v.src = 'b'; R.v.K = flat(900, 60); R.v.media = 0; R.c.jump();
  ticks(R, 3);
  R.pause();
  ticks(R, 400);
  assert.ok(R.F.log.slice(n).every((c) => c.position <= 1000), `nothing heads for the new spot: ${R.F.log.slice(n).map((c) => c.position)}`);
  R.play();
  ticks(R, 100);
  const go = R.F.log.slice(n).find((c) => c.position > 1000);
  assert.ok(go && go.ms >= 300, `the move to it takes ${go?.ms} ms`);
});

test('B while playing (a new script, same video) goes to it over 300 ms, not at the next point', async () => {
  const R = rig({ K: flat(100), profileId: 'nucleus-capstan' });
  await on(R);
  R.play();
  ticks(R, 400);
  const n = R.F.log.length;
  R.v.K = flat(900, 60);   // a point every 60 ms: without the cut, the next one would be reached in 60 ms or less
  ticks(R, 2);
  const go = R.F.log.slice(n);
  assert.ok(go.length && go[0].position === 9000 && go[0].ms >= 300, JSON.stringify(go));
});

test('a preview swapped while playing: a new script and a seek in one tick are one 300 ms move from where the device is', async () => {
  for (const profileId of ['nucleus-capstan', undefined]) {
    const R = rig({ K: flat(100), profileId });
    await on(R);
    R.play();
    ticks(R, 400);
    const n = R.F.log.length, t = R.v.wall;
    R.v.K = flat(900, 60); R.seek(1000);   // App.svelte openPreview: the session and the time, with no tick between
    ticks(R, 100);
    const go = R.F.log.slice(n), first = go[0];
    assert.ok(first?.ms >= 300, `the first move takes ${first?.ms} ms`);
    assert.ok(go.every((c) => c === first || c.t >= t + 250), 'nothing cuts into it');
    assert.equal(R.D.state.enabled, true, 'playback stays on');
  }
});

test('a change of range, direction or speed limit while playing is a 300 ms move, never a jump; paused it sends nothing', async () => {
  for (const [k, v, to] of [['range', [50, 100], 5500], ['invert', true, 9000]]) {
    const R = rig({ K: flat(100), profileId: 'nucleus-capstan' });
    await on(R);
    R.D.set(k, k === 'range' ? [0, 100] : false);
    ticks(R, 5);
    assert.equal(R.F.log.length, 0, 'paused');
    R.play();
    ticks(R, 400);
    const n = R.F.log.length;
    R.D.set(k, v);
    ticks(R, 2);
    const go = R.F.log.slice(n);
    assert.ok(go.length === 1 && go[0].position === to && go[0].ms >= 300, `${k}: ${JSON.stringify(go)}`);
  }
});

test('the speed limit holds every move, also on a profile with none of its own; at the top it is the profile\'s', async () => {
  for (const profileId of ['nucleus-capstan', 'generic']) {
    const R = rig({ profileId });
    R.D.set('speed', 60);
    await on(R);
    R.play();
    ticks(R, 6000);
    const at = path(R.F.log), max = Math.max(...R.F.log.slice(1).map((c) => (Math.abs(c.position / 100 - at(c.t - 1e-6) * 100) / c.ms) * 1000));
    assert.ok(max > 30 && max <= 62, `${profileId}: ${max} %/s`);   // rounding to steps and ms
    R.D.set('speed', 4000);
    assert.equal(R.D.state.speed, 0);
    R.D.set('speed', 1);
    assert.equal(R.D.state.speed, 40);
  }
});

test('the test: three slow moves inside the range, only with playback off; stop all and a refusal end it', async () => {
  const R = rig();
  R.D.test();
  assert.equal(R.D.state.testing, false, 'nothing connected');
  await R.D.connect();
  await settle();
  R.D.set('range', [20, 70]);
  R.D.test();
  assert.equal(R.D.state.testing, true);
  while (R.v.wall < TEST_MS + 200) R.step(100);
  assert.deepEqual(R.F.log.map((c) => [c.position, c.ms]), [[4000, 2500], [5000, 1200], [4000, 1200]]);
  assert.equal(R.D.state.testing, false);
  assert.deepEqual(R.tickers.filter((k) => k.on), [], 'and its timer is gone');
  R.D.test();
  R.step(100);
  R.D.stopAll();
  for (let i = 0; i < 60; i++) R.step(100);
  assert.equal(R.F.log.length, 4, 'stopped after its first move');
  assert.equal(R.F.stops, 1);
  // playback turned on during a test ends it, and starts slowly
  R.D.test();
  R.step(100);
  R.D.setEnabled(true);
  R.play();
  const n = R.F.log.length;
  ticks(R, 10);
  assert.ok(R.F.log[n].ms >= 1000, 'from an unknown position');
  assert.equal(R.D.state.testing, false);
  R.D.test();
  assert.equal(R.D.state.testing, false, 'not while it plays');
  R.D.setEnabled(false);
  R.F.linear = () => Promise.reject(new Error('gone quiet'));
  R.D.test();
  R.step(100);
  await settle();
  assert.equal(R.D.state.testing, false);
  assert.match(R.D.state.note, /refused a move \(gone quiet\)/);
});

test('each device keeps its own settings; a new one gets the profile its name says; the scan ends when the known one is found', async () => {
  let kept = {};
  const store = { get: () => structuredClone(kept), set: (v) => { kept = structuredClone(v); } };
  const lin = [{ feature: 0, range: [0, 10000], ms: null }];
  const devices = [{ index: 0, name: 'The Handy', gap_ms: 0, linear: lin, other: [] }, { index: 1, name: 'Kiiroo Keon', gap_ms: 0, linear: lin, other: [] }];
  let R = rig({ store, devices });
  await R.D.connect();
  await settle();
  assert.equal(R.D.state.profileId, 'handy');
  R.D.set('range', [10, 60]);
  R.D.select(1);
  assert.deepEqual([R.D.state.profileId, R.D.state.range], ['keon', [0, 100]]);
  R.D.set('invert', true);
  R.D.nudge(1);
  R.D.set('blurPause', true);
  R = rig({ store, devices });
  assert.equal(R.D.state.enabled, false);
  await R.D.connect();
  await settle();
  assert.equal(R.D.state.deviceIndex, 1, 'the one picked last');
  assert.deepEqual([R.D.state.profileId, R.D.state.invert, R.D.state.offsetMs, R.D.state.blurPause], ['keon', true, 10, true]);
  assert.equal(R.D.state.scanning, false);
  R.D.select(0);
  assert.deepEqual([R.D.state.profileId, R.D.state.range, R.D.state.invert, R.D.state.offsetMs], ['handy', [10, 60], false, 0]);
  // the focus: a pause only when it is chosen, and only while the device plays
  R.play();
  R.D.blurred();
  assert.equal(R.paused.length, 0, 'playback is off');
  R.D.setEnabled(true);
  R.D.blurred();
  assert.equal(R.paused.length, 1);
  R.D.set('blurPause', false);
  R.D.blurred();
  assert.equal(R.paused.length, 1);
});

test('paused, nothing is sent: seeks, frame steps and a new source', async () => {
  const R = rig();
  await on(R);
  for (const ms of [5000, 5033, 90000, 0]) { R.seek(ms); ticks(R, 50); }
  R.swap('b', script(30000));
  ticks(R, 200);
  assert.equal(R.F.log.length, 0);
  R.play();
  ticks(R, 400);
  R.pause();
  ticks(R, 2);
  const n = R.F.log.length;
  for (const ms of [1000, 1033, 50000]) { R.seek(ms); ticks(R, 50); }
  assert.equal(R.F.log.length, n, 'after the stop, nothing');
});

test('the 5 ms timer runs only while Play on is ticked; a connect that fails late leaves no timer or listener', async () => {
  const R = rig();
  await R.D.connect();
  await settle();
  assert.deepEqual(R.tickers.filter((k) => k.on), [], 'connected, Play off: no timer (this bridge has nothing to ping)');
  R.D.setEnabled(true);
  assert.deepEqual(R.tickers.filter((k) => k.on).map((k) => k.ms), [5]);
  R.D.stopAll();
  assert.deepEqual(R.tickers.filter((k) => k.on), []);
  R.D.setEnabled(true);
  await R.D.disconnect();
  assert.deepEqual(R.tickers.filter((k) => k.on), []);
  // a bridge that starts and then fails to list its devices
  const L = rig();
  L.F.devices = () => Promise.reject(new Error('the list failed'));
  await L.D.connect();
  assert.equal(L.D.state.status, 'off');
  assert.equal(L.D.state.note, 'the list failed');
  await L.F.start();
  await L.F.scan(true);
  await settle();
  assert.deepEqual(L.D.state.devices, [], 'its device events no longer reach the player');
});

test('[ and ] keep a warning; junk in the offset is refused', async () => {
  const R = rig();
  await on(R);
  R.F.drop(0);
  R.D.nudge(1);
  assert.equal(R.D.state.offsetMs, 10);
  assert.match(R.D.state.note, /is gone/);
  R.D.set('offsetMs', 'x');
  R.D.set('range', [NaN, 50]);
  assert.equal(R.D.state.offsetMs, 10);
  assert.deepEqual(R.D.state.range, [0, 100]);
});

// ---- the Intiface Central bridge ----

const until = async (f, ms = 2000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((ok) => setTimeout(ok, 5)); } };

test('Intiface: handshake, scan, a device added, moves, stop all in one burst holding a stroker, pings from tick(), removal and a dropped server', async () => {
  const srv = await fakeIntiface({ maxPing: 100 });
  let t = 0;
  const sent = [];   // what went into the socket, as it went
  class Spy extends WebSocket { send(d) { sent.push(Object.keys(JSON.parse(d)[0])[0]); super.send(d); } }
  const B = intifaceBridge({ url: srv.url, now: () => t, WebSocketImpl: Spy });
  const lists = [], scans = [], closed = [];
  B.onDevices((l) => lists.push(l));
  B.onScanning((s) => scans.push(s));
  B.onClosed((why) => closed.push(why));
  try {
    await B.start();
    assert.deepEqual(srv.got[0], { type: 'RequestServerInfo', Id: 1, ClientName: 'PawPlayer', MessageVersion: 3 });
    assert.equal(srv.got[1].type, 'RequestDeviceList');
    // MaxPingTime 100 ms: a Ping every 50 ms of the clock tick() is given
    for (const x of [40, 60, 100, 110]) B.tick(x);
    assert.deepEqual(sent.filter((m) => m === 'Ping').length, 2);
    await until(() => srv.got.filter((m) => m.type === 'Ping').length === 2);
    srv.reply.StartScanning = (b) => { setTimeout(() => { srv.send({ DeviceAdded: STROKER }); srv.send({ ScanningFinished: { Id: 0 } }); }, 10); return { Ok: { Id: b.Id } }; };
    await B.scan(true);
    await until(() => scans.length === 2);
    assert.deepEqual(scans, [true, false]);
    assert.deepEqual(await B.devices(), [{ index: 3, name: 'Fake stroker', gap_ms: 20, linear: [{ feature: 0, range: [0, 100], ms: null }, { feature: 'vibrate', axis: 'vibrate', range: [0, 20], ms: null, buzz: [{ Index: 0, steps: 20 }] }], other: ['Vibrate'] }]);
    await B.linear(3, 0, 50, 400);
    t = 1000;
    await B.linear(3, 0, 100, 1000);
    assert.deepEqual(srv.got.filter((m) => m.type === 'LinearCmd').map((m) => m.Vectors), [[{ Index: 0, Duration: 400, Position: 0.5 }], [{ Index: 0, Duration: 1000, Position: 1 }]]);
    t = 1300;   // 30% along 0.5 -> 1
    const stopping = B.stopAll();
    assert.deepEqual(sent.slice(-2), ['LinearCmd', 'StopAllDevices'], 'both in the socket before stopAll() returns');
    await stopping;
    const tail = srv.got.slice(-2);
    assert.deepEqual(tail[0].Vectors, [{ Index: 0, Duration: 100, Position: 0.65 }], 'held where it is');
    assert.equal(tail[1].type, 'StopAllDevices');
    srv.reply.LinearCmd = (b) => ({ Error: { Id: b.Id, ErrorMessage: 'Device not connected', ErrorCode: 3 } });
    await assert.rejects(B.linear(3, 0, 10, 100), /refused it: Device not connected/);
    srv.send({ DeviceRemoved: { Id: 0, DeviceIndex: 3 } });
    await until(() => lists.at(-1)?.length === 0);
    srv.drop();
    await until(() => closed.length === 1);
    assert.match(closed[0], /closed the connection/);
    await assert.rejects(B.linear(3, 0, 10, 100), /lists no device/);
  } finally { await srv.close(); }
});

test('Intiface: nothing at the address is said plainly', async () => {
  const srv = await fakeIntiface();
  const url = srv.url;
  await srv.close();
  await assert.rejects(intifaceBridge({ url }).start(), /Nothing answered at ws:\/\/127\.0\.0\.1:\d+\. Start the server in Intiface Central/);
});

test('device.js through the Intiface bridge: connect, scan, play, and Intiface stopping turns playback off', async () => {
  const srv = await fakeIntiface();
  srv.reply.StartScanning = (b) => { setTimeout(() => srv.send({ DeviceAdded: STROKER }), 5); return { Ok: { Id: b.Id } }; };
  let wall = 0;
  const tickers = [];
  const D = devicePlayer({
    transport: () => ({ playing: true, rate: 1, mediaMs: wall }), channel: () => script(20000),
    bridges: [{ id: 'intiface', ok: true, make: (s) => intifaceBridge({ url: s.url, now: () => wall }) }],
    store: { get: () => ({ url: srv.url }), set() {} }, ticker: (ms) => { tickers.push(ms); return () => {}; }, now: () => wall,
  });
  try {
    await D.connect();
    await until(() => D.state.deviceIndex === 3);
    assert.deepEqual(tickers, [100], 'connected: a 100 ms timer, for its pings');
    D.setEnabled(true);
    for (; wall < 3000; wall += 5) D.tick(wall);
    await until(() => srv.got.filter((m) => m.type === 'LinearCmd').length > 5);
    srv.drop();
    await until(() => D.state.status === 'off');
    assert.equal(D.state.enabled, false);
    assert.match(D.state.note, /Intiface Central closed the connection\. Connect again once it runs\./);
  } finally { await srv.close(); }
});

test('the plan the panel draws: range, direction and speed limit, and how many strokes the limit shortens', async () => {
  const K = [[0, 0], [1000, 1000], [2000, 0], [2200, 1000], [3200, 0]], R = rig({ K });   // one stroke at 500%/s, the others at 100
  assert.equal(R.D.plan(K), null, 'no device, no plan');
  await R.D.connect(); await settle();
  assert.equal(R.D.plan([]), null, 'no script, no plan');
  const at = (p, ms) => p.pts.find(([t]) => Math.abs(t - ms) < 1)[1];
  R.D.set('speed', 150);
  const cut = R.D.plan(K);
  assert.equal(cut.strokes, 4);
  assert.ok(cut.cut >= 1 && cut.cut < 4, `the fast stroke is shortened, not all: ${cut.cut}`);
  assert.ok(at(cut, 2200) < 0.35, `200 ms at 150%/s is 30% of the stroke: ${at(cut, 2200)}`);
  assert.ok(cut.want.find(([t]) => Math.abs(t - 2200) < 1)[1] > 0.95, 'what the script asked for is kept to draw');
  assert.ok(R.D.plan(K, 2).cut >= cut.cut, 'at 2x no fewer are shortened');
  R.D.set('range', [20, 60]);
  const r = R.D.plan(K);
  assert.ok(r.pts.every(([, p]) => p >= 0.199 && p <= 0.601), 'inside the range');
  R.D.set('invert', true);
  assert.ok(at(R.D.plan(K), 0) > 0.55, 'reversed: the bottom of the script is the top of the range');
  assert.equal(R.D.plan(K), R.D.plan(K), 'the same plan is not worked out twice');
});

test('the curve between points is one choice for every device, made without one; a device that plans its own motion gets the points alone', async () => {
  let kept = {};
  const store = { get: () => structuredClone(kept), set: (v) => { kept = structuredClone(v); } };
  const lin = [{ feature: 0, range: [0, 10000], ms: null }], K = [[0, 0], [400, 1000], [800, 0]];
  const devices = [{ index: 0, name: 'The Handy', gap_ms: 0, linear: lin, other: [] }, { index: 1, name: 'Capstan', gap_ms: 0, linear: lin, other: [] }];
  let R = rig({ store, devices });
  assert.ok(R.D.curve(K).length > 10, 'PCHIP at first');
  R.D.set('interp', 'linear');
  assert.deepEqual(R.D.curve(K), [[0, 0], [400, 1], [800, 0]]);
  assert.equal(R.D.curve(K), R.D.curve(K), 'made once');
  assert.equal(kept.per, undefined, 'nothing is kept for a device that is not there');
  R = rig({ store, devices });
  await R.D.connect();
  await settle();
  assert.deepEqual([R.D.state.interp, R.D.state.profileId, R.D.own()], ['linear', 'handy', false]);
  R.D.set('interp', 'makima');
  R.D.select(1);
  R.D.set('profileId', 'nucleus-capstan');
  assert.deepEqual([R.D.state.interp, R.D.own(), R.D.curve(K).length], ['makima', true, 3]);
  // from when each device had its own
  kept = { device: 'The Handy', per: { 'The Handy': { interp: 'step' } } };
  assert.equal(rig({ store, devices }).D.state.interp, 'step');
});

test('home: one slow move, never while the video plays; presets keep and give back the range, limit and strokes', async () => {
  const R = rig();
  R.D.home('top');
  await R.D.connect();
  await settle();
  assert.equal(R.F.log.length, 0);
  R.D.home('top');
  for (let i = 0; i < 940; i++) R.step();
  assert.deepEqual(R.F.log.map((c) => [c.position, c.ms]), [[10000, 4500]], 'playback off: one move of 4.5 s');
  assert.equal(R.D.state.testing, false);
  R.D.set('range', [20, 60]); R.D.set('speed', 120); R.D.set('stretch', 40);
  R.D.savePreset('  Mine ');
  R.D.usePreset('As scripted');
  assert.deepEqual([R.D.state.range, R.D.state.speed, R.D.state.stretch], [[0, 100], 0, 0]);
  R.D.usePreset('Mine');
  assert.deepEqual([R.D.state.range, R.D.state.speed, R.D.state.stretch], [[20, 60], 120, 40]);
  R.D.setEnabled(true);
  R.play();
  for (let i = 0; i < 400; i++) R.step();
  const n = R.F.log.length;
  R.D.home('bottom');
  assert.equal(R.F.log.length, n, 'it plays: no');
  R.pause();
  for (let i = 0; i < 60; i++) R.step();
  R.D.home('bottom');
  const m = R.F.log.at(-1);
  assert.ok(m.position === 2000 && m.ms >= 2000, `paused: slowly to the bottom of the range (${m.position}, ${m.ms} ms)`);
  R.D.dropPreset('Mine');
  assert.ok(!R.D.state.presets.some((p) => p.name === 'Mine'));
});

// ---- intensity, the soft start, the smooth limit and the beat ----

/** Every command as it moves the device: {t, ms, from, to in % of the stroke, speed in %/s}; the first has no `from`. */
function travel(log, steps = 10000) {
  const at = path(log, steps);
  return log.slice(1).map((c) => { const from = at(c.t - 1e-6) * 100, to = (c.position / steps) * 100; return { t: c.t, ms: c.ms, from, to, speed: (Math.abs(to - from) * 1000) / c.ms }; });
}
/** Strokes from end to end, `ms` each: 100 % of the stroke in 700 ms is 143 %/s. */
const strokes = (ms, lo = 0, hi = 1000, len = 600000) => Array.from({ length: Math.floor(len / ms) + 1 }, (_, i) => [i * ms, i % 2 ? hi : lo]);
/** A device that limits what it is sent by itself, as a Valence hub does, so nothing but device.js and the scheduler holds the speed. */
const HUB = [{ index: 0, name: 'Hub', gap_ms: 0, plans: true, linear: [{ feature: 0, range: [0, 10000], ms: null }], other: [] }];
const AXES_OF = [{ feature: 0, axis: 'stroke', range: [0, 10000], ms: null }, { feature: 1, axis: 'vibrate', range: [0, 10000], ms: null }];
const span = (l) => [Math.min(...l.map((c) => c.to)), Math.max(...l.map((c) => c.to))].map(Math.round);
const since = (R, t) => travel(R.F.log).filter((c) => c.t >= t);

test('intensity: strokes around the center, inside the range and under the speed limit, whatever it is set to', async () => {
  const R = rig({ K: strokes(700, 200, 800) });
  await on(R);
  R.play();
  ticks(R, 1000);
  const settled = (ms = 6000) => { ticks(R, 700); const t = R.v.wall; ticks(R, ms / 5); return since(R, t); };
  assert.deepEqual(span(settled()), [20, 80]);
  R.D.set('intensity', 50);
  assert.deepEqual(span(settled()), [35, 65]);
  R.D.set('center', 0);
  assert.deepEqual(span(settled()), [10, 40]);
  R.D.set('center', 100);
  assert.deepEqual(span(settled()), [60, 90]);
  R.D.set('invert', true);   // the center is a place on the device, whichever way the script runs
  assert.deepEqual(span(settled()), [60, 90]);
  R.D.set('invert', false); R.D.set('center', 50); R.D.set('range', [20, 60]);
  assert.deepEqual(span(settled()), [34, 46]);
  R.D.set('intensity', 400);
  assert.equal(R.D.state.intensity, 150, 'no further than that');
  const l = settled();
  assert.deepEqual(span(l), [22, 58]);
  R.D.set('speed', 60);
  const slow = settled();
  assert.ok(Math.max(...slow.map((c) => c.speed)) <= 62, `the limit holds over 100 %: ${Math.max(...slow.map((c) => c.speed))}`);
  R.D.set('intensity', 0);
  assert.deepEqual(span(settled()), [40, 40], 'at 0 it rests at the center');
  R.D.set('intensity', 'x');
  assert.equal(R.D.state.intensity, 0);
});

test('a new intensity adds no more than its pace to the speed, in the middle of a stroke, a hold or the first move, and is no cut', async () => {
  // long strokes, sub-steps and holds of 3 s
  const long = strokes(700, 0, 1000, 60000).concat([[60700, 1000], [63700, 1000], [63760, 1000], [64400, 0], [67400, 0]], strokes(700, 0, 1000, 60000).map(([t, p]) => [t + 68100, p]));
  for (const profileId of ['nucleus-capstan', 'generic-fast']) {
    const R = rig({ K: long, profileId, ...(profileId === 'nucleus-capstan' && { devices: HUB }) }), r = rng(21);
    await on(R);
    R.play();
    let fell = 0;
    while (R.v.media < 125000) {
      ticks(R, 1 + Math.floor(r() * 200));
      R.D.set('intensity', Math.round(r() * 20) * 5);
      fell++;
    }
    const l = travel(R.F.log).slice(1), most = Math.max(...l.map((c) => c.speed));
    console.log(`  ${profileId}: ${fell} changes of intensity, ${l.length} moves, the fastest ${most.toFixed(0)}%/s`);
    // the Capstan: a stroke of 143 %/s, a fall of the intensity, 200 %/s of at most half the stroke, or the 300 ms move. The
    // other one has its own limit, 400, which sub-steps sent a little late come near without any of this
    assert.ok(most <= (profileId === 'generic-fast' ? 402 : 335), `the fastest move is ${most} %/s`);
    assert.ok(l.every((c) => c.ms >= 40 || Math.abs(c.to - c.from) < 15), 'no short jump');
  }
});

test('a held intensity slider sends no more moves than the script does', async () => {
  const count = async (drag) => {
    const R = rig({ K: [[0, 1000], [600000, 1000]], profileId: 'nucleus-capstan', devices: HUB });
    await on(R); R.play(); ticks(R, 1000);
    const n = R.F.log.length;
    for (let i = 0; i < 125; i++) { if (drag) R.D.set(drag, drag === 'range' ? [i % 40, 100] : 30 + (i % 60)); ticks(R, 3); }   // 60 a second for 2 s
    return R.F.log.length - n;
  };
  assert.equal(await count(null), 0);
  for (const k of ['intensity', 'center', 'range']) assert.ok(await count(k) <= 22, `${k}: at most one move every 100 ms`);
});

test('the soft start grows the motion over its time after a start, a seek, a resume and a new script; not in a loop or a quiet part', async () => {
  const R = rig({ K: strokes(500), profileId: 'generic-fast' });
  R.D.set('soft', 4);
  await on(R);
  const grows = (what, at = R.v.wall) => {
    const l = since(R, at), w = (a, b) => { const [lo, hi] = span(l.filter((c) => c.t >= at + a && c.t < at + b)); return hi - lo; };
    const sizes = [w(1000, 1900), w(2200, 3100), w(3300, 4200), w(5600, 6500)];
    assert.ok(sizes[0] < 45 && sizes.every((x, i) => !i || x > sizes[i - 1]) && sizes[3] >= 80, `${what}: ${sizes}`);
  };
  let t = R.v.wall;
  const run = (what) => { t = R.v.wall; ticks(R, 1400); grows(what, t); };
  R.play(); run('a start');
  R.seek(90000); run('a seek');
  R.pause(); ticks(R, 100); R.play(); run('a resume');
  R.v.K = strokes(500, 0, 990); run('a new script');
  // a change of a setting is not a start
  R.D.set('range', [0, 95]); t = R.v.wall; ticks(R, 300);
  const [lo, hi] = span(since(R, t + 400));
  assert.ok(hi - lo > 80, `${lo} to ${hi}`);
  // the drawing has the growth in it
  R.seek(200000); ticks(R, 2);
  const p = R.D.plan(R.K).pts, size = (a, b) => { const l = p.filter(([x]) => x >= a && x <= b).map(([, y]) => y); return Math.max(...l) - Math.min(...l); };
  assert.ok(size(200300, 201200) < 0.4 && size(205000, 206000) > 0.8, 'the plan shows what is sent');

  // a quiet part does not use it up
  const Q = rig({ K: [[0, 500], [20000, 500], ...strokes(400, 0, 1000, 60000).map(([ms, y]) => [ms + 20400, y])] });
  Q.D.set('soft', 4); await on(Q); Q.play(); ticks(Q, 4080);
  t = Q.v.wall; ticks(Q, 1400);
  const first = span(since(Q, t).filter((c) => c.t < t + 1200));
  assert.ok(first[1] - first[0] < 45, `after 20 s of quiet it still starts small: ${first}`);

  // an A-B loop that goes round goes on at full size; the same jump by hand does not
  for (const loop of [{ t0: 30000, t1: 40000 }, undefined]) {
    const v = { t: 0, m: 30000 }, F = fakeBridge({ scanDelayMs: 0, now: () => v.t }), K = strokes(400);
    const D = devicePlayer({ transport: () => ({ src: 'a', playing: true, rate: 1, mediaMs: v.m, loop }), channel: (n) => (n === 'stroke' ? K : null), bridges: [{ id: 'f', ok: true, make: () => F }], store: { get: () => ({}), set() {} }, ticker: () => () => {}, now: () => v.t, first: { soft: 2 } });
    await D.connect(); await settle(); D.setEnabled(true);
    assert.equal(D.state.soft, 2, 'what a device starts with');
    for (; v.t < 20000; v.t += 5) { v.m += 5; if (v.m > 40000) v.m = 30000; D.tick(v.t); }
    const l = span(travel(F.log).filter((c) => c.t > 10600 && c.t < 11500));
    assert.equal(l[1] - l[0] > 80, loop !== undefined, `${loop?.t0}: ${l}`);
  }
});

test('everything at once, with no speed clamp: no move is faster than the script, or than the whole stroke in 300 ms', async () => {
  let worst = 0, moves = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const R = rig({ K: seed % 3 ? strokes(700) : strokes(700).filter((_, i) => i % 9 < 6), profileId: 'nucleus-capstan', devices: HUB }), r = rng(seed * 97);
    if (seed % 2) R.D.set('soft', 1 + (seed % 8));
    await on(R);
    R.play();
    const any = [
      () => R.D.set('intensity', Math.round(r() * 150)), () => R.D.set('intensity', Math.round(r() * 100)), () => R.D.set('center', Math.round(r() * 100)),
      () => { const a = Math.round(r() * 60); R.D.set('range', [a, a + 10 + r() * 40]); }, () => R.D.set('range', [0, 100]), () => R.D.set('invert', r() < 0.5),
      () => R.seek(r() * 500000), () => { R.pause(); ticks(R, Math.floor(r() * 80)); R.play(); }, () => { R.v.rate = [0.5, 1, 1.5][Math.floor(r() * 3)]; },
      () => R.D.set('stretch', Math.round(r() * 100)), () => { R.v.K = strokes(700, Math.round(r() * 300), 1000); }, () => R.D.set('gaps', r() < 0.5 ? 'slow' : 'none'),
    ];
    for (let i = 0; i < 300; i++) {
      any[Math.floor(r() * any.length)]();
      if (r() < 0.3) any[Math.floor(r() * any.length)]();   // two in one tick
      ticks(R, 1 + Math.floor(r() * r() * 400));
    }
    assert.equal(R.D.state.enabled, true);
    for (const c of travel(R.F.log)) { moves++; worst = Math.max(worst, c.speed); assert.ok(c.to >= 0 && c.to <= 100); }
  }
  console.log(`  ${moves} moves, the fastest ${worst.toFixed(0)}%/s`);
  assert.ok(worst <= 345, `${worst} %/s`);
});

test('the smooth limit: strokes that are too fast keep their middle, or become fewer; the limit holds all the same', async () => {
  const fast = strokes(200, 0, 1000, 60000);   // 500 %/s
  for (const [over, check] of [
    ['clip', () => true],
    ['short', (a) => Math.abs((a[0] + a[1]) / 2 - 50) < 3 && a[1] - a[0] > 20],
    ['fewer', (a) => a[1] - a[0] > 60],
  ]) {
    const R = rig({ K: fast });
    R.D.set('over', over); R.D.set('speed', 150);
    await on(R);
    const plan = R.D.plan(fast);
    assert.ok(plan.strokes === 300 && plan.cut > 200, `${over}: ${plan.cut} of ${plan.strokes} are not as the script has them`);
    R.play(); ticks(R, 2000);
    const l = since(R, 3000), at = path(R.F.log), y = Array.from({ length: 1000 }, (_, i) => at(4000 + i * 5) * 100), a = [Math.min(...y), Math.max(...y)];
    assert.ok(Math.max(...l.map((c) => c.speed)) <= 153, over);
    assert.ok(check(a), `${over}: it moves from ${a.map(Math.round)}`);
    // what is drawn is where the device goes
    if (over !== 'clip') { const off = y.map((p, i) => Math.abs(p - plan.pts.reduce((q, x) => (x[0] <= 4000 + i * 5 ? x : q))[1] * 100)); assert.ok(off.reduce((p, x) => p + x) / off.length < 14, over); }
  }
  assert.equal(underLimit(strokes(1000).map(([at, p]) => ({ at, pos: p / 10 })), 150, 'short').length, 601);
  const s = strokes(1000).map(([at, p]) => ({ at, pos: p / 10 }));
  assert.equal(underLimit(s, 150, 'short'), s, 'nothing too fast, nothing changed');
  // random scripts: in order, in the range, and every stroke at the limit or under it
  const r = rng(5), turns = (l) => l.filter((p, i) => !i || i === l.length - 1 || (p.pos - l[i - 1].pos) * (l[i + 1].pos - p.pos) <= 0);
  for (let n = 0; n < 200; n++) {
    let t = 0;
    const x = Array.from({ length: 60 }, () => ({ at: (t += 40 + Math.round(r() * 700)), pos: Math.round(r() * 100) }));
    for (const how of ['short', 'fewer']) {
      const o = underLimit(x, 200, how), T = turns(o);
      assert.ok(o.every((p, i) => p.pos >= 0 && p.pos <= 100 && (!i || p.at > o[i - 1].at)), how);
      assert.ok(T.every((p, i) => !i || (Math.abs(p.pos - T[i - 1].pos) * 1000) / (p.at - T[i - 1].at) < 206), how);
    }
  }
});

test('the beat: small taps on time with playback off, through the offset; it ends with stop all, playback, or by itself', async () => {
  const R = rig({ profileId: 'handy' });   // 100 ms latency
  await R.D.connect(); await settle();
  R.D.set('range', [20, 70]); R.D.set('stretch', 100); R.D.set('intensity', 10);
  R.play();
  R.D.beat();
  assert.equal(R.v.playing, false, 'the video waits');
  const began = R.D.state.beat;
  ticks(R, 1200);
  // the top of a tap, 60 % of the range, is reached 100 ms early: the device's own latency makes it on time
  const tops = () => { const l = R.F.log, at = path(l); return l.filter((c, i) => i && c.position > l[i - 1].position && at(c.t + c.ms) * 100 > 49.9).map((c) => c.t + c.ms - began); };
  let l = tops().filter((x) => x > 2000 && x < 6000);
  assert.equal(l.length, 4, `one a second: ${l}`);
  assert.ok(l.every((x) => Math.abs(((x + 100) % 1000) - 500) <= 6), `at the flash: ${l}`);
  for (let i = 0; i < 5; i++) R.D.nudge(-1);
  ticks(R, 800);
  l = tops().filter((x) => x > 7000 && x < 10000);
  assert.ok(l.length >= 3 && l.every((x) => Math.abs(((x + 150) % 1000) - 500) <= 6), `50 ms earlier: ${l}`);
  const all = travel(R.F.log).slice(1);
  assert.ok(all.every((c) => c.to >= 39.9 && c.to <= 50.1 && c.speed < 120), 'small and slow, whatever the script\'s settings are');
  R.D.test(); R.D.home('top');
  assert.equal(R.D.state.testing, false, 'nothing else meanwhile');
  await R.D.stopAll();
  assert.equal(R.D.state.beat, null);
  const n = R.F.log.length;
  ticks(R, 400);
  assert.equal(R.F.log.length, n, 'stopped');
  R.D.beat(); ticks(R, 100); R.D.setEnabled(true);
  assert.deepEqual([R.D.state.beat, R.D.state.enabled], [null, true]);
  R.D.beat();
  assert.equal(R.D.state.beat, null, 'not while playback is on');
  R.D.setEnabled(false);
  R.D.beat(); ticks(R, 90000 / 5 + 10);
  assert.equal(R.D.state.beat, null, 'it ends by itself');
  R.D.beat(); ticks(R, 10); R.F.drop(0);
  assert.equal(R.D.state.beat, null);
  assert.match(R.D.state.note, /is gone/);
  assert.deepEqual(R.tickers.filter((k) => k.on), []);
});

test('chosen, it connects again by itself, with playback off; a person who disconnects or picks another way ends that', async () => {
  const timers = [], F = fakeBridge({ scanDelayMs: 0 });
  let up = false, closed = null;
  F.onClosed = (cb) => { closed = cb; return () => {}; };
  const start = F.start;
  F.start = async () => { if (!up) throw new Error('Nothing answered.'); return start(); };
  const D = devicePlayer({ transport: () => null, channel: () => null, bridges: [{ id: 'fake', ok: true, make: () => F }, { id: 'b', ok: true, make: () => F }], store: { get: () => ({}), set() {} }, ticker: () => () => {}, later: (fn, ms) => { timers.push([fn, ms]); return timers.length; } });
  await D.connect();
  assert.equal(timers.length, 0, 'not chosen: once');
  D.set('auto', true);
  await D.connect();
  assert.deepEqual([D.state.status, D.state.retry, D.state.note], ['off', 3, 'Nothing answered.']);
  await timers.at(-1)[0](); await settle();
  assert.deepEqual([D.state.retry, D.state.note], [5, 'Nothing answered.'], 'said once');
  up = true;
  await timers.at(-1)[0](); await settle();
  assert.deepEqual([D.state.status, D.state.enabled, D.state.retry], ['on', false, 0]);
  D.setEnabled(true);
  closed('Intiface Central closed the connection.');
  assert.deepEqual([D.state.status, D.state.enabled, D.state.retry], ['off', false, 3]);
  await timers.at(-1)[0](); await settle();
  assert.deepEqual([D.state.status, D.state.enabled], ['on', false], 'connected, playback stays off');
  closed('x');
  D.set('kind', 'b');
  assert.equal(D.state.retry, 0);
  up = false;
  await D.connect();
  await D.disconnect();
  assert.equal(D.state.retry, 0);
  const said = D.state.log.map((l) => l.text).join('\n');
  assert.match(said, /Nothing answered\.\n[^]*Connected through fake\.\nFound Fake stroker\./);
  for (let i = 0; i < 20; i++) { D.set('auto', true); D.nudge(1); }
  for (let i = 0; i < 300; i++) D.setEnabled(true);
  assert.equal(D.state.log.length, 200, 'the last 200');
});

test('a video can keep a range and an intensity of its own; the device keeps its own beside it', async () => {
  let kept = {};
  const store = { get: () => structuredClone(kept), set: (v) => { kept = structuredClone(v); } };
  let R = rig({ store });
  await R.D.connect(); await settle();
  R.D.set('range', [10, 90]); R.D.set('intensity', 80);
  R.D.setOwn(true);
  assert.equal(R.D.state.own, false, 'no video, nothing to keep it for');
  R.D.video('a'); R.D.setOwn(true);
  R.D.set('range', [30, 60]); R.D.set('intensity', 40); R.D.set('speed', 100);
  assert.deepEqual([kept.per['Fake stroker'].range, kept.per['Fake stroker'].intensity, kept.per['Fake stroker'].speed], [[10, 90], 80, 100]);
  R.D.video('b');
  assert.deepEqual([R.D.state.own, R.D.state.range, R.D.state.intensity], [false, [10, 90], 80]);
  R = rig({ store });
  R.D.video('a');
  await R.D.connect(); await settle();
  assert.deepEqual([R.D.state.own, R.D.state.range, R.D.state.intensity, R.D.state.speed], [true, [30, 60], 40, 100], 'the next launch');
  R.D.setOwn(false);
  assert.deepEqual([R.D.state.own, R.D.state.range, R.D.state.intensity], [false, [10, 90], 80]);
  assert.deepEqual(kept.videos, {});
  // over 100 % is for now, and junk is the default
  R.D.set('intensity', 140);
  assert.equal(R.D.state.intensity, 140);
  R = rig({ store }); await R.D.connect(); await settle();
  assert.equal(R.D.state.intensity, 100);
  kept = { per: { 'Fake stroker': { intensity: 'x', center: null, soft: 99, over: 'toString', range: [90, 10] } }, videos: { a: { range: 'x' } } };
  R = rig({ store }); await R.D.connect(); await settle();
  assert.deepEqual([R.D.state.intensity, R.D.state.center, R.D.state.soft, R.D.state.over, R.D.state.range], [100, 50, 8, 'clip', [90, 95]]);
  R.D.video('a');
  assert.deepEqual([R.D.state.own, R.D.state.range], [true, [90, 95]]);
});

test('a vibrator through Intiface: strength from the script, its own amount, off at once on a pause, and the end of the script is off', async () => {
  const srv = await fakeIntiface(), VIBE = { Id: 0, DeviceIndex: 5, DeviceName: 'Fake vibrator', DeviceMessages: { ScalarCmd: [{ StepCount: 20, ActuatorType: 'Vibrate' }, { StepCount: 5, ActuatorType: 'Constrict' }, { StepCount: 20, ActuatorType: 'Vibrate' }], StopDeviceCmd: {} } };
  srv.reply.StartScanning = (b) => { setTimeout(() => srv.send({ DeviceAdded: VIBE }), 5); return { Ok: { Id: b.Id } }; };
  const v = { t: 0, m: 0, playing: false }, K = [...strokes(400, 0, 1000, 8000), [12000, 0], [12400, 1000], [12800, 0], [13200, 1000]];
  const D = devicePlayer({ transport: () => ({ src: 'a', playing: v.playing, rate: 1, mediaMs: v.m }), channel: (n) => (n === 'stroke' ? K : null), pause: () => { v.playing = false; },
    bridges: [{ id: 'intiface', ok: true, make: (s) => intifaceBridge({ url: s.url, now: () => v.t }) }], store: { get: () => ({ url: srv.url }), set() {} }, ticker: () => () => {}, now: () => v.t });
  const run = (ms) => { for (const end = v.t + ms; v.t < end;) { v.t += 5; if (v.playing) v.m += 5; D.tick(v.t); } }, got = () => srv.got.filter((m) => m.type === 'ScalarCmd').map((m) => m.Scalars[0].Scalar);
  const flush = async () => { const n = srv.got.length; await new Promise((ok) => setTimeout(ok, 30)); return n; };
  try {
    await D.connect();
    await until(() => D.state.deviceIndex === 5);
    assert.equal(D.state.axes.vibrate.fill, 'speed', 'it has nothing else to do');
    D.test(); run(2400); await flush();
    assert.deepEqual(got(), [0.3, 0, 0.3, 0], 'the test: two pulses');
    D.test(); run(200); D.setEnabled(true); run(50); await flush();
    assert.equal(got().at(-1), 0, 'a test cut short is off');
    v.playing = true; run(4000); await flush();
    assert.ok(got().at(-1) > 0.55, `250 %/s is about 60 %: ${got().at(-1)}`);
    assert.deepEqual(srv.got.at(-1).Scalars.map((s) => [s.Index, s.ActuatorType]), [[0, 'Vibrate'], [2, 'Vibrate']], 'every vibrator of it and nothing else');
    v.playing = false; run(5); await flush();
    assert.equal(got().at(-1), 0, 'off in the tick that sees the pause');
    const n = got().length; run(3000); await flush();
    assert.equal(got().length, n);
    D.set('vibrate', { amount: 50 }); v.playing = true; run(2000); await flush();
    assert.ok(got().at(-1) <= 0.5 && got().at(-1) > 0.2, 'its amount');
    D.set('intensity', 50); run(1500); await flush();
    assert.ok(got().at(-1) <= 0.25 && got().at(-1) > 0.1, 'and the intensity');
    run(2500); await flush();
    assert.equal(got().at(-1), 0, 'off where the script holds still');
    D.set('vibrate', { fill: 'follow' }); run(5000); await flush();
    assert.equal(got().at(-1), 0, 'off after the script, which ends at the top');
    v.m = 1000; run(1000);
    await D.stopAll(); await flush();
    assert.equal(srv.got.at(-1).type, 'StopAllDevices');
    assert.equal(srv.got.filter((m) => m.type === 'LinearCmd').length, 0);
  } finally { await srv.close(); }
});

test('Intiface: what is wrong is said: another program at the port, one client at a time, no address', async () => {
  const other = await fakeIntiface({ text: () => 'Hello, this is a print server.' });
  await assert.rejects(intifaceBridge({ url: other.url }).start(), /is not Intiface Central\. Check the address/);
  await other.close();
  const full = await fakeIntiface();
  full.reply.RequestServerInfo = () => { full.drop(); };
  await assert.rejects(intifaceBridge({ url: full.url }).start(), /closed the connection at once\. Another app/);
  await full.close();
  const bad = class { constructor() { throw new DOMException('no', 'SyntaxError'); } };
  await assert.rejects(intifaceBridge({ url: 'ws://a b', WebSocketImpl: bad }).start(), /not an address\. It is ws:\/\/host:port/);
  const D = devicePlayer({ transport: () => null, channel: () => null, bridges: [{ id: 'x', ok: true }], store: { get: () => ({}), set() {} } });
  for (const [k, v, to] of [['url', '10.0.0.5:12345', 'ws://10.0.0.5:12345'], ['url', ' wss://a:1 ', 'wss://a:1'], ['host', 'ws://sr6:81/ws', 'sr6:81/ws'], ['hub', 'http://hub:82', 'hub:82'], ['url', '', 'ws://127.0.0.1:12345']]) { D.set(k, v); assert.equal(D.state[k], to); }
});

test('a move that is refused stops what runs beside it; a connection left while it was being made does not come back', async () => {
  const R = rig();
  await on(R);
  R.play(); ticks(R, 300);
  R.F.linear = () => Promise.reject(new Error('no'));
  ticks(R, 60); await settle();
  assert.deepEqual([R.D.state.enabled, R.F.stops], [false, 1], 'stop all, once');
  const S = rig();
  let go;
  const start = S.F.start;
  S.F.start = async () => { await new Promise((ok) => { go = ok; }); return start(); };
  const c = S.D.connect();
  await S.D.disconnect();
  go(); await c; await settle();
  assert.deepEqual([S.D.state.status, S.F.running, S.D.state.devices], ['off', false, []]);
});

// ---- a page that hangs, a video that stands still ----

/** The rig with a device that stops where it is at a stop all, as every bridge's does; watch: and by itself after 1.2 s
 *  without a beat, as the built-in server does, which it then answers the next beat with. */
function stoppable(o, watch) {
  const R = rig(o), F = R.F;
  let heard = null, cut = false;
  const stay = (t) => { if (F.log.length) F.log.push({ t, position: path(F.log)(t) * 10000, ms: 1, held: true }); };
  F.stopAll = async () => { F.stops++; heard = null; stay(R.v.wall); };
  F.beat = async () => { F.beats++; heard = R.v.wall; const c = cut; cut = false; return c; };
  /** The page does nothing for ms; the video plays on. */
  R.hang = (ms) => {
    if (watch && heard !== null && ms > 1200) { stay(heard + 1200); cut = true; heard = null; }
    R.v.wall += ms;
    if (R.v.playing) R.v.media += ms * R.v.rate;
    R.v.nextFrame = R.v.wall;
  };
  return R;
}

test('a page that hangs: the device is stopped, rests while the ticks are on time again, and goes on slowly and small, without a jump', async () => {
  for (const watch of [false, true]) for (const ms of [1000, 5000, 60000]) for (const [when, before] of [['mid-stroke', 3000], ['the soft start', 500], ['the first move', 60]]) {
    const what = `${ms / 1000} s in ${when}${watch ? ', watched' : ''}`, R = stoppable({ K: strokes(700), devices: HUB, profileId: 'nucleus-capstan' }, watch);
    R.D.set('soft', 4); await on(R); R.play(); ticks(R, before + 37);
    const stops = R.F.stops;
    R.hang(ms); R.step();
    const back = R.v.wall;
    assert.equal(R.F.stops, stops + 1, `${what}: stopped in the first tick`);
    await settle(); R.step(); await settle();   // the bridge's answer to the beat
    ticks(R, 170);
    assert.equal(R.F.log.filter((c) => c.t >= back - 0.001 && !c.held).length, 0, `${what}: nothing for 0.9 s`);
    ticks(R, 1400);
    const go = travel(R.F.log).filter((c) => c.t > back + 1 && !c.held), soon = span(go.slice(1).filter((c) => c.t < go[0].t + go[0].ms + 700));
    assert.ok(go[0].ms >= 1000 && go[0].speed <= 41, `${what}: the way back is slow: ${JSON.stringify(go[0])}`);
    assert.ok(soon[1] - soon[0] < 45, `${what}: and small: ${soon}`);
    assert.ok(Math.max(...go.map((c) => c.speed)) <= 345, `${what}: ${JSON.stringify(go.filter((c, i) => c.speed > 345 || go[i + 1]?.speed > 345))}`);
    assert.ok(go.length > 5 && R.D.state.enabled, 'it goes on');
    assert.equal(R.D.state.log.filter((l) => /stood still/.test(l.text)).length, 1, `${what}: said once`);
    // stop all as the page comes back, before its first tick: no move of the lanes'
    R.hang(ms);
    const n = R.F.log.filter((c) => !c.held).length;
    R.D.stopAll(); ticks(R, 5);
    assert.equal(R.F.log.filter((c) => !c.held).length, n, what);
  }
});

test('a page that hangs during the test or the beat ends them; the beats run while one of the three does, every 200 ms', async () => {
  for (const [what, act] of [['test', (D) => D.test()], ['beat', (D) => D.beat()]]) for (const ms of [1000, 5000, 60000]) {
    const R = stoppable({});
    await R.D.connect(); await settle();
    ticks(R, 400);
    assert.equal(R.F.beats, 0, 'connected and nothing runs: not watched');
    act(R.D); ticks(R, 200);
    assert.ok(R.F.beats >= 5 && R.F.beats <= 6, `${what}: ${R.F.beats} beats in 1 s`);
    R.hang(ms); ticks(R, 1);
    assert.deepEqual([R.D.state.testing, R.D.state.beat, R.F.stops], [false, null, 1], what);
    assert.match(R.D.state.note, /stood still, so the device was stopped/);
    const n = R.F.log.length;
    ticks(R, 1000);
    assert.equal(R.F.log.length, n);
  }
  // the bridge says it was late, the page did not notice
  const R = stoppable({});
  await on(R); R.play(); ticks(R, 400);
  R.F.beat = async () => true;
  ticks(R, 41); await settle();
  assert.equal(R.F.stops, 1);
  assert.match(R.D.state.log.at(-1).text, /stood still, so the device was stopped/);
});

test('a video whose clock stands still while it plays is a pause: held where it is, then on slowly', async () => {
  for (const K of [strokes(700), [[0, 0], [8000, 1000], [16000, 0]]]) for (const ms of [1000, 5000, 60000]) {
    const v = { t: 0, m: 0, still: false }, F = fakeBridge({ scanDelayMs: 0, now: () => v.t, devices: [{ ...HUB[0], linear: AXES_OF }] });
    const D = devicePlayer({ transport: () => ({ src: 'a', playing: true, rate: 1, mediaMs: v.m }), channel: (n) => (n === 'stroke' ? K : n === 'vibrate' ? [[0, 700], [600000, 700]] : null), bridges: [{ id: 'f', ok: true, make: () => F }], store: { get: () => ({}), set() {} }, ticker: () => () => {}, now: () => v.t, first: { soft: 2 } });
    const run = (x) => { for (const end = v.t + x; v.t < end;) { v.t += 5; if (!v.still) v.m += 5; D.tick(v.t); } };
    await D.connect(); await settle(); D.setEnabled(true); run(4330);
    v.still = true; const from = v.t;
    run(ms + 200);
    const l = F.log.filter((c) => c.feature === 0), stop = travel(l).filter((c) => c.t > from + 850);
    assert.equal(stop.length, 1, `one stop: ${JSON.stringify(stop)}`);
    assert.ok(Math.abs(stop[0].to - stop[0].from) < 1, 'where it is');
    assert.equal(F.log.filter((c) => c.feature === 1).at(-1).position, 0, 'the vibration is off');
    v.still = false; const on = v.t; run(4000);
    const go = travel(F.log.filter((c) => c.feature === 0)).filter((c) => c.t > on);
    assert.ok(go[0].speed <= 41 && Math.max(...go.map((c) => c.speed)) <= 345, JSON.stringify(go[0]));
    assert.ok(F.log.filter((c) => c.feature === 1).at(-1).position > 0);
  }
});

test('a hang with a vibration on: off in the first tick after it, and back small', async () => {
  for (const ms of [1000, 5000, 60000]) {
    const v = { t: 0, m: 0 }, F = fakeBridge({ scanDelayMs: 0, now: () => v.t, devices: [{ ...HUB[0], linear: AXES_OF }] });
    const D = devicePlayer({ transport: () => ({ src: 'a', playing: true, rate: 1, mediaMs: v.m }), channel: (n) => (n === 'stroke' ? strokes(700) : n === 'vibrate' ? [[0, 700], [600000, 700]] : null), bridges: [{ id: 'f', ok: true, make: () => F }], store: { get: () => ({}), set() {} }, ticker: () => () => {}, now: () => v.t, first: { soft: 2 } });
    const run = (x) => { for (const end = v.t + x; v.t < end;) { v.t += 5; v.m += 5; D.tick(v.t); } };
    await D.connect(); await settle(); D.setEnabled(true); run(5000);
    v.t += ms; v.m += ms; run(5);
    assert.equal(F.stops, 1, 'the stop all, which turns a vibration off');
    const at = v.t; run(850);
    assert.equal(F.log.filter((c) => c.t >= at).length, 0);
    run(300);
    const b = F.log.filter((c) => c.feature === 1 && c.t > at);
    assert.ok(b.length && b.every((c) => c.position <= 1500), `back at a tenth: ${JSON.stringify(b)}`);
  }
});

test('a new device starts gently when that is asked for: Gentle on a stroker, half the intensity on a vibrator; one that is known does not', async () => {
  let kept = {};
  const store = { get: () => structuredClone(kept), set: (v) => { kept = structuredClone(v); } }, first = { soft: 2, over: 'short', gentle: true };
  const make = async (linear) => { const F = fakeBridge({ scanDelayMs: 0, devices: [{ ...HUB[0], name: linear.length > 1 ? 'S' : 'V', linear }] }); const D = devicePlayer({ transport: () => null, channel: () => null, bridges: [{ id: 'f', ok: true, make: () => F }], store, ticker: () => () => {}, first }); await D.connect(); await settle(); return D; };
  let D = await make(AXES_OF);
  assert.deepEqual([D.state.range, D.state.speed, D.state.soft, D.state.fresh], [[25, 75], 150, 4, true]);
  D.usePreset('As scripted'); D.setEnabled(true);
  D = await make(AXES_OF);
  assert.deepEqual([D.state.range, D.state.speed, D.state.fresh], [[0, 100], 0, false], 'as it was chosen');
  D = await make(AXES_OF.slice(1));
  assert.deepEqual([D.state.intensity, D.state.axes.vibrate.fill], [50, 'speed']);
});
