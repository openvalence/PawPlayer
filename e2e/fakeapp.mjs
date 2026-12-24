// fakeapp.mjs -- the desktop app's commands answered without the app, for a page in a headless browser: the files a test
// names are read and played by ranges from a small server here, as src-tauri/src/media.rs does it, and the editor's dialogs,
// save and re-encode, the Stash connection and its http plugin answer too. Save writes a real pack (fixture.mjs writeZip) over
// the made-up path, in memory; the real writer is src-tauri/src/edit.rs, which e2e/edit.desktop.e2e.mjs covers.
//   const app = await fakeApp({ files: {'C:\\Library\\a.paw': buffer}, items, pick: {video: [path]} });
//   await app.install(page);  window.fake in the page: {calls, pick, saveAs, hold, encode, emit(event, payload)}
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { writeZip } from './fixture.mjs';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const base = (p) => p.split(/[\\/]/).pop();

export async function fakeApp({ files, items = [], state = {}, pick = {}, encode = null, stash = { url: '', apiKey: '' } }) {
  const disk = new Map(Object.entries(files)), given = []; // given: the bytes of every file handed over, by id
  const app = { disk, plans: [], failSave: '', stash };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': '*' };
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const say = (code, body) => { res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    const f = /^\/f\/(\d+)\/(\d+)-(\d+)$/.exec(u.pathname), h = /^\/sha\/(\d+)\/(\d+)-(\d+)$/.exec(u.pathname);
    if (h) return say(200, sha(given[+h[1]].subarray(+h[2], +h[3])));
    if (f) {
      const b = given[+f[1]].subarray(+f[2], +f[3]), r = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
      const a = r ? +r[1] : 0, z = r && r[2] ? Math.min(+r[2], b.length - 1) : b.length - 1;
      res.writeHead(r ? 206 : 200, { ...cors, 'Content-Type': u.searchParams.get('type') ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': z - a + 1, ...(r && { 'Content-Range': `bytes ${a}-${z}/${b.length}` }) });
      return res.end(b.subarray(a, z + 1));
    }
    const arg = JSON.parse(Buffer.concat(chunks).toString() || 'null');
    if (u.pathname === '/files') {
      const out = { files: [], missing: [] };
      for (const p of arg) {
        if (!disk.has(p)) { out.missing.push(p); continue; }
        const id = given.push(disk.get(p)) - 1;
        out.files.push({ id, name: base(p), size: disk.get(p).length, url: `${app.url}/f/${id}`, path: p });
      }
      return say(200, out);
    }
    if (u.pathname === '/save') {
      app.plans.push(arg);
      if (app.failSave) return say(500, app.failSave);
      const src = arg.src && disk.get(arg.src), dir = new Map();
      if (src) for (let i = 0; ;) { // the pack's own entries, read back from its local headers
        if (src.readUInt32LE(i) !== 0x04034b50) break;
        const n = src.readUInt16LE(i + 26), x = src.readUInt16LE(i + 28), size = Number(src.readBigUInt64LE(i + 34 + n)), at = i + 30 + n + x;
        dir.set(src.toString('utf8', i + 30, i + 30 + n), src.subarray(at, at + size));
        i = at + size;
      }
      let video = '';
      const entries = arg.entries.map((e) => {
        const data = e.text !== undefined ? Buffer.from(e.videoSha ? e.text.replace('0'.repeat(64), video) : e.text) : e.path ? disk.get(e.path) : dir.get(e.from);
        if (e.role === 'video') video = sha(data);
        return { name: e.name, role: e.role, data };
      });
      const manifest = { ...arg.manifest, files: entries.map((e) => ({ name: e.name, role: e.role, size: e.data.length, sha256: sha(e.data) })) };
      const pack = writeZip([{ name: 'paw.json', data: Buffer.from(JSON.stringify(manifest)) }, ...entries]);
      disk.set(arg.dest, pack);
      return say(200, { path: arg.dest, size: pack.length, notes: [] });
    }
    say(404, null);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  app.url = `http://127.0.0.1:${server.address().port}`;
  app.close = () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); });
  app.install = (page) => page.addInitScript(inPage, { url: app.url, items, state, pick, encode, stash });
  return app;
}

/** Runs in the page before the app. */
function inPage({ url, items, state, pick, encode, stash }) {
  const cbs = new Map(), heard = new Map(), http = new Map();
  let next = 1;
  const fake = (window.fake = { calls: [], pick, saveAs: null, hold: 0, encode, unsaved: false, stash, items, emit: (event, payload) => { for (const [id, l] of heard) if (l.event === event) cbs.get(l.handler)?.({ event, id, payload }); } });
  const post = async (path, body) => { const r = await fetch(url + path, { method: 'POST', body: JSON.stringify(body) }), j = await r.json(); if (!r.ok) throw j; return j; };
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  let stop = false;
  const steps = async (ms, on) => { stop = false; for (let i = 0; i <= 20; i++) { if (stop) return false; on(i / 20); await wait(ms / 20); } return true; };
  const picture = async (id) => {
    let s = 7; for (const c of String(id)) s = (s * 31 + c.charCodeAt(0)) | 0;
    const r = () => { s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) | 0; s ^= s >>> 13; return (s >>> 0) / 4294967296; };
    const P = [['#0b1026', '#2b3a8c', '#c2578a', '#ffd9a0'], ['#07141a', '#0f5c63', '#5fd3b0', '#f4f1c9'], ['#160a1f', '#5b1f78', '#ff5c8a', '#ffc46b'], ['#1a0c08', '#8a2f1c', '#f0803c', '#ffe3a8']], p = P[Math.floor(r() * 4)], c = new OffscreenCanvas(640, 360), g = c.getContext('2d');
    g.fillStyle = p[0]; g.fillRect(0, 0, 640, 360);
    for (let i = 0; i < 9; i++) { const x = r() * 640, y = r() * 360, R = 60 + r() * 230, f = g.createRadialGradient(x, y, 0, x, y, R); f.addColorStop(0, p[1 + (i % 3)] + 'cc'); f.addColorStop(1, p[1] + '00'); g.fillStyle = f; g.fillRect(0, 0, 640, 360); }
    return (await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer();
  };
  const cmd = {
    launch: () => ({ files: [], missing: [] }),
    library_scan: () => ({ folders: ['C:\\Library'], offline: [], items: fake.items }),
    library_index: () => ({ state }),
    thumb: (a) => picture(a.id),
    files: (a) => post('/files', a.paths),
    file_read: async ({ id, start, end }) => (start === end ? new ArrayBuffer(0) : (await fetch(`${url}/f/${id}/${start}-${end}`)).arrayBuffer()),
    file_sha256: async ({ id, start, end }) => (await fetch(`${url}/sha/${id}/${start}-${end}`)).json(),
    edit_pick: (a) => fake.pick[a.kind] ?? [],
    edit_save_as: () => fake.saveAs,
    edit_unsaved: (a) => { fake.unsaved = a.unsaved; if (a.close) fake.closed = true; },
    edit_save: async ({ plan }) => {
      if (fake.hold) { const total = 1.6 * 2 ** 30; if (!(await steps(fake.hold, (p) => fake.emit('edit-progress', p < 0.8 ? { p, step: 'copy', name: plan.entries[0].name, done: p * total, total } : { p, step: 'check', name: plan.entries[0].name, done: p * total, total })))) throw 'Cancelled. Nothing was saved.'; }
      return post('/save', plan);
    },
    edit_cancel: () => { stop = true; },
    encode_info: () => fake.encode?.info ?? { ffmpeg: false },
    encode_start: async () => {
      if (!(await steps(fake.encode.ms ?? 200, (p) => fake.emit('encode-progress', { p, speed: 5.7 })))) throw 'Cancelled.';
      if (fake.encode.fail) throw fake.encode.fail;
      return { path: fake.encode.path, encoder: fake.encode.info.encoder, codec: fake.encode.info.codec };
    },
    encode_cancel: () => { stop = true; },
    stash_get: () => fake.stash,
    stash_set: (a) => { fake.stash = { url: a.url, apiKey: a.apiKey }; },
    'plugin:event|listen': (a) => { const id = next++; heard.set(id, a); return id; },
    'plugin:event|unlisten': (a) => { heard.delete(a.eventId); },
    'plugin:http|fetch': (body, o) => { const id = next++; http.set(id, { ...JSON.parse(decodeURIComponent(o.headers['client-config'])), body }); return id; },
    'plugin:http|fetch_send': async ({ rid }) => {
      const q = http.get(rid), r = await fetch(q.url, { method: q.method, headers: q.headers.filter(([k]) => !/^(origin|user-agent)$/i.test(k)), ...(q.method === 'POST' && { body: q.body }) });
      http.set(rid, new Uint8Array(await r.arrayBuffer()));
      return { status: r.status, statusText: r.statusText, url: q.url, headers: [...r.headers], rid };
    },
    'plugin:http|fetch_read_body': async ({ rid }) => { // the bytes with a 0 after them, then a 1: the end
      const b = http.get(rid);
      http.set(rid, null);
      if (!b?.length) return new Uint8Array([1]).buffer;
      const out = new Uint8Array(b.length + 1);
      out.set(b);
      return out.buffer;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback: (cb) => { const id = next++; cbs.set(id, cb); return id; }, unregisterCallback: (id) => cbs.delete(id),
    invoke: async (name, a, o) => { if (!/^(plugin:|file_|thumb)/.test(name)) fake.calls.push(name); return (await cmd[name]?.(a, o)) ?? null; },
  };
}
