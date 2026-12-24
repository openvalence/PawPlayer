// valence.js -- a device bridge for a Valence hub (Nucleus), on Valence's own JS client, imported by path. Quick on purpose:
// large changes are coming to Valence, so this is one stroke axis on the hub's timed segments and nothing else.
// The hub plans the motion, so it gets the script's own points with the speed each ends at (scheduler.js endVel).
// Homing and clearing an e-stop or a pause are done in Phosphor: this never sends either, it says which one is in the way.
import { createSession, setHttpGet, acquireToken, CH_SAFETY, PRIORITY } from '../../packages/valence-client/index.js';
import { RATE_LIMITED } from '../../packages/valence-client/credentials.js';
import { getInstanceId } from '../../packages/valence-client/identity.js';
import { posOf } from './intiface.js';

const TOP = 10000, HOLD_MS = 100, LIVE_MS = 8000;
const MS = { ms: 1, s: 1e-3, us: 1e3 };

/** The hub's c2h stream of timed segments: {ch, rateHz, rec(norm, ms, endVel)}, or null. Found by its fields' roles. */
export function segmentStream(entries) {
  const role = (e, r) => e.layout?.find((f) => f.role === r);
  const e = (entries ?? []).find((x) => x.dirName === 'c2h' && role(x, 'input.target') && role(x, 'input.duration'));
  if (!e) return null;
  const target = role(e, 'input.target'), dur = role(e, 'input.duration'), vel = role(e, 'input.end_velocity');
  const unit = MS[dur.unitIdName ?? dur.unit] ?? 1;
  return {
    ch: e.id, rateHz: e.maxRateHz || 20,
    rec: (norm, ms, endVel) => ({
      ...Object.fromEntries(e.layout.map((f) => [f.name, 0])),
      [target.name]: Math.min(1, Math.max(0, norm)), [dur.name]: ms * unit, ...(vel && { [vel.name]: Math.min(30, Math.max(-30, endVel || 0)) }),
    }),
  };
}
/** What keeps the hub from moving, in words; '' for nothing. */
export const blocked = (s) => (!s ? '' : s.estopLatched ? 'its e-stop is on: release it in Phosphor' : s.paused ? 'it is paused: resume it in Phosphor' : s.homeRequired ? 'it is not homed: home it in Phosphor' : '');

/** host: 'address' or 'address:port' (82). fetch: one CORS does not stop, for the hub's control token. session: for tests. */
export function valenceBridge({ host, fetch, WebSocketImpl, session = createSession, now = () => performance.now() }) {
  const closed = new Set();
  let s = null, st = null, lead = 0, dev = null, last = null;
  const [address, port] = String(host).split(':');
  setHttpGet(async (url) => { const r = await fetch(url).catch(() => null); return r?.status === 429 ? RATE_LIMITED : r?.ok ? r.text() : null; });

  function put(norm, ms, endVel) {
    const why = blocked(s?.state.safety);
    if (!s || why) throw new Error(why || 'not connected');
    s.publishSegment(st.ch, st.rec(norm, ms, endVel), { anchor: (s.hubNowUs() + lead) >>> 0 });
  }
  return {
    kind: 'valence',
    async start() {
      if (!address) throw new Error("Type the hub's address first.");
      const x = session({ host: address, port: +port || 82, clientKind: 'player', clientName: 'PawPlayer', instanceId: getInstanceId(), token: () => acquireToken({ host: address, port: +port || 82 }),
        autoReconnect: false, subscriptions: [[CH_SAFETY, 0, PRIORITY.critical]], ...(WebSocketImpl && { WebSocketImpl }) });
      try {
        await new Promise((ok, no) => {
          const t = setTimeout(() => no(new Error(`No Valence hub answered at ${host} within ${LIVE_MS / 1000} s.`)), LIVE_MS), end = (f) => (v) => { clearTimeout(t); f(v); };
          x.on('live', end(ok));
          x.on('close', end(() => no(new Error(`No Valence hub at ${host}, or it refused the connection.`))));
          x.connect();
        });
        st = segmentStream(x.catalog);
        if (!st) throw new Error('This hub takes no timed motion.');
        const g = (await x.publish([[st.ch, st.rateHz, 2 * st.rateHz]])).find((y) => y.channel === st.ch);
        if (!g) throw new Error('The hub lets PawPlayer watch, not move it. Allow control for it in Phosphor.');
        lead = g.scheduleLatencyUs || 0;
        const id = x.state.identity ?? {};
        dev = { index: 0, name: id.hub_name || id.product || 'Valence hub', profile: 'nucleus-capstan', plans: true, gap_ms: 0, lead_ms: Math.round(lead / 1000), linear: [{ feature: 0, axis: 'stroke', range: [0, TOP], ms: null }], other: [] };
        s = x;
        x.on('close', () => { if (s !== x) return; s = null; for (const cb of closed) cb('The Valence hub closed the connection.'); });
      } catch (e) { x.close?.(); throw e; }
    },
    async shutdown() { if (!s) return; await this.stopAll(); const x = s; s = null; x.close(); },
    scan: async () => {},
    devices: async () => (s ? [dev] : []),
    async linear(index, feature, position, ms, endVel) {
      const t = now(), to = position / TOP;
      put(to, ms, endVel);
      last = { from: last ? posOf(last, t) : null, to, ms, at: t };
    },
    /** The move that runs is replaced by one that ends where the carriage is now. */
    async stopAll() {
      const t = now(), p = last && t < last.at + last.ms ? posOf(last, t) : null;
      if (p == null || !s) return;
      last = { from: p, to: p, ms: HOLD_MS, at: t };
      try { put(p, HOLD_MS, 0); } catch { /* it is stopped already: that is why it refuses */ }
    },
    onDevices: () => () => {},
    onScanning: () => () => {},
    onClosed: (cb) => { closed.add(cb); return () => closed.delete(cb); },
  };
}
