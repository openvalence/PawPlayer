// intiface.js -- a device bridge over Buttplug's WebSocket protocol (message spec v3, JSON), for Intiface Central on the
// phone or on any PC. It has the calls of Pawscript's tauriBridge (packages/device/bridge.js), so device.js drives either:
//   start() / shutdown()                  open the socket and shake hands / stop every device and close it
//   scan(on), devices(), linear(index, feature, position, ms), stopAll(), onDevices(cb), onScanning(cb)
// plus onClosed(cb), for a socket that closed without shutdown() (Intiface stopped its server, the phone left the network),
// and tick(now), which device.js calls from its worker timer: a server that sets MaxPingTime stops every device and drops a
// client that misses a Ping, and a page's own timers are slowed to once a second while it is hidden. That time is the
// server's to set, 0 (none) at first, and a ScalarCmd has no duration: with none, unwatched(), a vibration outlasts a page
// that hangs. One that is gone closes the socket, and the server then stops every device.
// The vibrators of a device are one more output, axis 'vibrate': a strength in steps, sent to all of them as a ScalarCmd when
// it changes. It has no duration, so the strength is there at once; StopAllDevices stops it.
// A position is in the feature's steps, [0, StepCount], as toSteps() gives it; it goes out as LinearCmd's 0..1.
// StopAllDevices does nothing to a stroker in Buttplug, so stopAll() first holds each moving stroker where it is now, the
// way the embedded server (paw-buttplug) does: a position command to the point along the last move sent to it, over 100 ms.
// A first move from an unknown start has no such point and is left to finish; the scheduler already makes that one slow.
// Every message of a stop all is sent in one synchronous burst (the holds, then StopAllDevices), so a page that is closing
// has queued all of them on the socket before it goes.

import { lanHint } from './desktop.js';

export const INTIFACE_URL = 'ws://127.0.0.1:12345';
const BUZZ = 'vibrate', HOLD_MS = 100, OPEN_MS = 5000, REPLY_MS = 5000;

const deviceOf = (b) => {
  const m = b.DeviceMessages || {}, buzz = (m.ScalarCmd || []).flatMap((a, i) => (a.ActuatorType === 'Vibrate' && a.StepCount > 0 ? [{ Index: i, steps: a.StepCount }] : []));
  return {
    index: b.DeviceIndex,
    name: b.DeviceDisplayName || b.DeviceName,
    gap_ms: b.DeviceMessageTimingGap || 0,
    linear: [...(m.LinearCmd || []).map((a, i) => ({ feature: i, range: [0, a.StepCount], ms: null })), ...(buzz.length ? [{ feature: BUZZ, axis: 'vibrate', range: [0, Math.max(...buzz.map((x) => x.steps))], ms: null, buzz }] : [])],
    other: [...new Set([...(m.ScalarCmd || []).map((a) => a.ActuatorType), ...(m.RotateCmd ? ['Rotate'] : [])])],
  };
};
// where a move is at `t` (0..1), null inside a move from an unknown start
export const posOf = (m, t) => (t >= m.at + m.ms ? m.to : m.from == null ? null : m.from + ((m.to - m.from) * (t - m.at)) / m.ms);

export function intifaceBridge({ url = INTIFACE_URL, WebSocketImpl = globalThis.WebSocket, now = () => performance.now(), client = 'PawPlayer' } = {}) {
  let ws = null, greeted = false, id = 0, pingMs = 0, pingAt = 0, list = [];
  const wait = new Map(), moves = new Map(), strengths = new Map();
  const ls = { devices: new Set(), scanning: new Set(), closed: new Set() };
  const emit = (set, v) => { for (const cb of set) cb(v); };
  const setList = (l) => { list = l; strengths.clear(); for (const k of moves.keys()) if (!l.some((d) => k.startsWith(`${d.index}/`))) moves.delete(k); emit(ls.devices, l); };
  const on = (set) => (cb) => { set.add(cb); return () => set.delete(cb); };

  function send(type, body = {}) {
    return new Promise((ok, no) => {
      if (ws?.readyState !== 1) return no(new Error('Not connected to Intiface Central.'));
      const Id = ++id, t = setTimeout(() => { wait.delete(Id); no(new Error(`Intiface Central did not answer ${type} within ${REPLY_MS / 1000} s.`)); }, REPLY_MS);
      wait.set(Id, { ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } });
      ws.send(JSON.stringify([{ [type]: { Id, ...body } }]));
    });
  }
  function message(e) {
    let msgs;
    try { msgs = JSON.parse(e.data); } catch {
      if (!pingMs && !greeted) for (const w of wait.values()) w.no(new Error(`What answers at ${url} is not Intiface Central. Check the address and port.`));
      return;
    }
    for (const m of Array.isArray(msgs) ? msgs : []) {
      const [type, b] = Object.entries(m || {})[0] || [];
      if (!b) continue;
      const w = b.Id ? wait.get(b.Id) : null;
      if (w) {
        wait.delete(b.Id);
        if (type === 'Error') w.no(new Error(`Intiface Central refused it: ${b.ErrorMessage}`));
        else w.ok({ type, ...b });
      } else if (type === 'DeviceAdded') setList([...list.filter((d) => d.index !== b.DeviceIndex), deviceOf(b)].sort((x, y) => x.index - y.index));
      else if (type === 'DeviceRemoved') setList(list.filter((d) => d.index !== b.DeviceIndex));
      else if (type === 'ScanningFinished') emit(ls.scanning, false);
    }
  }
  /** One position command; sent before it returns (no await), so a burst of them leaves in order. */
  function move(index, feature, position, ms) {
    const lin = list.find((d) => d.index === index)?.linear.find((l) => l.feature === feature);
    if (!lin) return Promise.reject(new Error(`Intiface Central lists no device ${index} with a position axis ${feature}.`));
    if (lin.buzz) {
      const s = position / lin.range[1];
      if (strengths.get(index) === s) return Promise.resolve();
      strengths.set(index, s);
      return send('ScalarCmd', { DeviceIndex: index, Scalars: lin.buzz.map(({ Index }) => ({ Index, Scalar: s, ActuatorType: 'Vibrate' })) }).catch((e) => { strengths.delete(index); throw e; });
    }
    const to = position / lin.range[1], t = now(), k = `${index}/${feature}`, last = moves.get(k);
    moves.set(k, { from: last ? posOf(last, t) : null, to, ms: Math.max(1, ms), at: t });
    return send('LinearCmd', { DeviceIndex: index, Vectors: [{ Index: feature, Duration: ms, Position: to }] }).catch((e) => { moves.delete(k); throw e; });
  }
  function closed(why) {
    const was = ws;
    ws = null;
    for (const w of wait.values()) w.no(new Error(why));
    wait.clear();
    if (list.length) setList([]);
    if (was) emit(ls.closed, why);
  }

  return {
    kind: 'intiface',
    async start() {
      if (ws) return;
      let s;
      try { s = new WebSocketImpl(url); } catch (e) { throw e?.name === 'SyntaxError' ? new Error(`${url} is not an address. It is ws://host:port.`) : e; }
      greeted = false;
      await new Promise((ok, no) => {
        const t = setTimeout(() => { s.close(); no(new Error(`Intiface Central did not answer at ${url} within ${OPEN_MS / 1000} s.${lanHint}`)); }, OPEN_MS);
        s.onopen = () => { clearTimeout(t); ok(); };
        s.onerror = () => { clearTimeout(t); no(new Error(`Nothing answered at ${url}. Start the server in Intiface Central, and check the address and port.${lanHint}`)); };
      });
      ws = s;
      s.onmessage = message;
      s.onerror = null;
      s.onclose = () => ws === s && closed('Intiface Central closed the connection.');
      try {
        const info = await send('RequestServerInfo', { ClientName: client, MessageVersion: 3 });
        // a server that asks for pings drops a client that misses one
        greeted = true;
        pingMs = info.MaxPingTime > 0 ? info.MaxPingTime : 0; pingAt = now();
        setList((await send('RequestDeviceList')).Devices.map(deviceOf));
      } catch (e) {
        const shut = !ws && !greeted;
        ws = null; s.close();
        throw shut ? new Error('Intiface Central closed the connection at once. Another app may be connected to it: it takes one at a time.') : e;
      }
    },
    async shutdown() {
      if (!ws) return;
      await this.stopAll().catch(() => {});
      const s = ws;
      ws = null;
      s.close();
      setList([]);
    },
    scan: (on) => send(on ? 'StartScanning' : 'StopScanning').then(() => emit(ls.scanning, !!on)),
    devices: async () => list,
    linear: move,
    stopAll() {
      if (!ws) return Promise.resolve();
      const t = now(), out = [];
      strengths.clear();
      for (const [k, m] of [...moves]) {
        const p = t < m.at + m.ms ? posOf(m, t) : null;
        if (p == null) continue;
        const [index, feature] = k.split('/').map(Number);
        out.push(move(index, feature, Math.round(p * list.find((d) => d.index === index).linear[feature].range[1]), HOLD_MS).catch(() => {}));
      }
      out.push(send('StopAllDevices'));
      return Promise.all(out).then(() => {});
    },
    unwatched: () => !pingMs,
    tick(t) {
      if (ws && pingMs && t - pingAt >= pingMs / 2) { pingAt = t; send('Ping').catch(() => {}); }
    },
    onDevices: on(ls.devices),
    onScanning: on(ls.scanning),
    onClosed: on(ls.closed),
  };
}
