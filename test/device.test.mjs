// Device playback (src/lib/device.js) with Pawscript's fakeBridge and a simulated clock, and the Intiface Central bridge
// (src/lib/intiface.js) against a small fake Buttplug WebSocket server. Nothing here touches a real device or plays sound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devicePlayer, TEST_MS } from '../src/lib/device.js';
import { intifaceBridge } from '../src/lib/intiface.js';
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
    assert.deepEqual(await B.devices(), [{ index: 3, name: 'Fake stroker', gap_ms: 20, linear: [{ feature: 0, range: [0, 100], ms: null }], other: ['Vibrate'] }]);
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
