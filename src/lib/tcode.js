// tcode.js -- a device bridge for OSR2, SR6 and other TCode devices, with every axis: over a serial port or UDP through
// Rust (src-tauri/src/tcode.rs), or over a WebSocket from the page. It has the calls of intiface.js's bridge.
// A move is "L05000I250": axis, place in four digits, ms. Moves of one tick go out as one line, so the axes start together.
// StopAll holds each moving axis where it is now, stops the vibration, then sends DSTOP, which older firmware does not know.
// beat() tells tcode.rs that the page is alive: it stops a device whose page has been silent for 1.2 s. Over a WebSocket there
// is no such watch, and the firmware has none: a stroke ends by itself, a vibration goes on (unwatched).
import { posOf } from './intiface.js';
import { lanHint } from './desktop.js';

/** TCode axis, the channel it plays, its name on screen. */
export const AXES = [['L0', 'stroke', 'Stroke'], ['L1', 'surge', 'Surge'], ['L2', 'sway', 'Sway'], ['R0', 'twist', 'Twist'], ['R1', 'roll', 'Roll'], ['R2', 'pitch', 'Pitch'], ['V0', 'vibrate', 'Vibration']];
const TOP = 9999, HOLD_MS = 100, OPEN_MS = 5000, ASK = 'D0\nD1\nD2\n', ANSWER_MS = 1000, SILENT_MS = 900;

/** What a device answered to D0, D1 and D2 -> {name, ids}: its first line that is not an axis, and the axes it lists. */
export function readAnswer(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), axis = /^([LRVA]\d)\b/;
  return { name: lines.find((l) => !axis.test(l) && !/^tcode/i.test(l))?.slice(0, 60) ?? '', ids: lines.map((l) => axis.exec(l)?.[1]).filter(Boolean) };
}

/** via: a serial port's name, 'udp' or 'ws'; host: host:port for the last two. invoke is Tauri's. */
export function tcodeBridge({ via, host, invoke, WebSocketImpl = globalThis.WebSocket, now = () => performance.now(), answerMs = ANSWER_MS }) {
  const ls = { devices: new Set(), closed: new Set() }, moves = new Map();
  const on = (set) => (cb) => { set.add(cb); return () => set.delete(cb); };
  let write = null, close = null, list = [], line = [], sent = null, beatAt = null;
  const lost = (why) => { if (!write) return; write = close = null; list = []; for (const cb of ls.closed) cb(why); };

  async function openSocket() {
    const url = `ws://${host}`, s = new WebSocketImpl(url);
    let text = '';
    await new Promise((ok, no) => {
      const t = setTimeout(() => { s.close(); no(new Error(`Nothing answered at ${url} within ${OPEN_MS / 1000} s.`)); }, OPEN_MS);
      s.onopen = () => { clearTimeout(t); ok(); };
      s.onerror = () => { clearTimeout(t); no(new Error(`Nothing answered at ${url}. Check the device is on, and its address and port.${lanHint}`)); };
    });
    s.onmessage = (e) => { if (typeof e.data === 'string') text += `${e.data}\n`; };
    s.onclose = () => lost('The TCode device closed the connection.');
    write = async (l) => { if (s.readyState !== 1) throw new Error('the connection is closed'); s.send(l); };
    close = async () => { s.onclose = null; s.close(); };
    s.send(ASK);
    await new Promise((ok) => setTimeout(ok, answerMs));
    return text;
  }
  /** One line a microtask: every move asked for since the last. */
  function put(cmd) {
    line.push(cmd);
    return (sent ??= Promise.resolve().then(() => { const l = line.join(' '); line = []; sent = null; if (!write) throw new Error('not connected'); return write(`${l}\n`); }));
  }
  const place = (id, p, ms) => `${id}${String(p).padStart(4, '0')}I${ms}`;

  return {
    kind: 'tcode',
    async start() {
      let text;
      if (via === 'ws') text = await openSocket();
      else {
        if (!via) throw new Error('No serial port is picked. Plug the device in, or pick Wi-Fi.');
        text = await invoke('tcode_open', { via, host });
        write = (l) => invoke('tcode_send', { line: l }).catch((e) => { lost(`The TCode device is gone (${e?.message ?? e}).`); throw e; });
        close = () => invoke('tcode_close');
      }
      const { name, ids } = readAnswer(text);
      list = [{
        index: 0, name: name || `TCode device on ${via === 'udp' || via === 'ws' ? host : via}`, answered: !!(name || ids.length), profile: 'osr2', gap_ms: 0, step_ms: 20, other: [],
        linear: AXES.map(([id, axis], feature) => ({ feature, id, axis, range: [0, TOP], ms: null })).filter((l) => !ids.length || ids.includes(l.id)),
      }];
    },
    async shutdown() {
      if (!write) return;
      await this.stopAll().catch(() => {});
      const c = close;
      write = close = null; list = [];
      await c();
    },
    scan: async () => {},
    devices: async () => list,
    linear(index, feature, position, ms) {
      const lin = list[0]?.linear.find((l) => l.feature === feature), t = now(), last = moves.get(feature);
      if (!lin) return Promise.reject(new Error(`no axis ${feature}`));
      moves.set(feature, { from: last ? posOf(last, t) : null, to: position, ms, at: t });
      return put(place(lin.id, position, ms));
    },
    unwatched: () => via === 'ws',
    ...(via !== 'ws' && { async beat() { if (write) { beatAt = now(); await invoke('tcode_send', { line: '' }); } return false; } }),
    async stopAll() {
      if (!write) return;
      const t = now();
      if (beatAt !== null && t - beatAt > SILENT_MS) moves.clear();   // tcode.rs may have stopped it since, so where it is is not known
      beatAt = null;
      for (const l of list[0].linear) {
        const m = moves.get(l.feature), p = l.id[0] === 'V' ? 0 : m && t < m.at + m.ms ? posOf(m, t) : null;
        if (p == null) continue;
        moves.set(l.feature, { from: p, to: p, ms: HOLD_MS, at: t });
        put(place(l.id, Math.round(p), HOLD_MS)).catch(() => {});
      }
      await sent;
      await put('DSTOP');
    },
    onDevices: on(ls.devices),
    onScanning: () => () => {},
    onClosed: on(ls.closed),
  };
}
