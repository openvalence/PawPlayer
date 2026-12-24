// fakestash.mjs -- a small fake of Stash v0.32.1 for the tests, never the real one: /graphql (version, findTags, findScenes
// and the Paw plugin's runPluginOperation, modes bean and has), /scene/{id}/stream with byte ranges, /scene/{id}/stream.mp4
// as a live transcode, /scene/{id}/funscript, /scene/{id}/screenshot (one pixel). It checks the API key the way Stash's session.go does (the ApiKey header,
// else ?apikey=), answers CORS like Stash's cors.AllowAll, and records every request in `requests`. Set `plugin = false`
// on the returned object to act as if the plugin is not installed, `transcode = false` for a /stream.mp4 of a
// badStream scene that does not decode either, and `hasDelay` (ms) to hold mode has answers; `stopped` counts the
// plugin runs whose request went before the answer. The tag write-back's calls (findScene, the name lookups by alias,
// tagCreate, studioCreate, performerCreate and sceneUpdate) work on the scenes given, and every mutation is recorded in
// `mutations` as {op, input}. `down = true` drops every connection, as a Stash that is not running does.
import { createServer } from 'node:http';

export const TAG_ID = '7';

/** scenes: [{id, title, tags: ['Paw'], studio: name, performers: [name], interactive, badStream, files: [{basename, duration, frame_rate, size}]}];
 *  pluginFiles: {sceneId: files, or a string the plugin fails with}; funscripts: {sceneId: text}; video: the bytes /stream
 *  serves, except for a badStream scene, which gets bytes no browser decodes; frag: the fragmented MP4 /stream.mp4 sends.
 *  known: {tag, studio, performer}: names Stash has that no scene uses. */
export async function startFakeStash({ apiKey = 'test-key', scenes, pluginFiles = {}, funscripts = {}, video, frag, tag = 'Paw', port = 0, known = {}, screenshot = null }) {
  const fake = { requests: [], plugin: true, transcode: true, down: false, hasDelay: 0, stopped: 0, mutations: [] };
  // Stash's tags, studios and performers: lowercase name -> {id, name}
  const reg = { tag: new Map([[tag.toLowerCase(), { id: TAG_ID, name: tag }]]), studio: new Map(), performer: new Map() };
  let next = 1000;
  const ent = (kind, name) => { const k = name.toLowerCase(); if (!reg[kind].has(k)) reg[kind].set(k, { id: String(next++), name }); return reg[kind].get(k); };
  for (const s of scenes) { (s.tags ?? []).forEach((n) => ent('tag', n)); if (s.studio) ent('studio', s.studio); (s.performers ?? []).forEach((n) => ent('performer', n)); }
  for (const k of ['tag', 'studio', 'performer']) (known[k] ?? []).forEach((n) => ent(k, n));
  const byId = (kind, id) => [...reg[kind].values()].find((x) => x.id === id);
  const meta = (s) => ({ tags: (s.tags ?? []).map((n) => ent('tag', n)), studio: s.studio ? ent('studio', s.studio) : null, performers: (s.performers ?? []).map((n) => ent('performer', n)) });
  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

  function graphql({ query, variables = {} }) {
    if (/runPluginOperation/.test(query)) {
      if (!fake.plugin) return { errors: [{ message: 'internal system error', path: ['runPluginOperation'] }] };
      const { mode, scene_id, scene_ids } = variables.args ?? {};
      if (mode === 'has') { // {id: count of beans}; a scene the plugin fails on fails the whole run, as a Python exception would
        const bad = scene_ids.find((id) => typeof pluginFiles[id] === 'string');
        if (bad) return { errors: [{ message: pluginFiles[bad], path: ['runPluginOperation'] }] };
        return { data: { runPluginOperation: Object.fromEntries(scene_ids.map((id) => [id, (pluginFiles[id] ?? []).filter((f) => f.kind === 'bean').length])) } };
      }
      if (mode !== 'bean') return { errors: [{ message: `unknown mode ${mode}` }] };
      const files = pluginFiles[scene_id] ?? [];
      if (typeof files === 'string') return { errors: [{ message: files, path: ['runPluginOperation'] }] };
      return { data: { runPluginOperation: { scene_id, files } } };
    }
    const create = /(tag|studio|performer)Create/.exec(query);
    if (create) {
      fake.mutations.push({ op: create[0], input: { name: variables.name } });
      if (reg[create[1]].has(variables.name.toLowerCase())) return { errors: [{ message: `${create[1]} with name '${variables.name}' already exists` }] };
      return { data: { [create[0]]: { id: ent(create[1], variables.name).id } } };
    }
    if (/sceneUpdate/.test(query)) {
      const { id, ...input } = variables.input;
      fake.mutations.push({ op: 'sceneUpdate', input: variables.input });
      const s = scenes.find((x) => x.id === id);
      if (!s) return { errors: [{ message: 'scene not found' }] };
      if ('tag_ids' in input) s.tags = input.tag_ids.map((i) => byId('tag', i).name);
      if ('studio_id' in input) s.studio = input.studio_id ? byId('studio', input.studio_id).name : undefined;
      if ('performer_ids' in input) s.performers = input.performer_ids.map((i) => byId('performer', i).name);
      return { data: { sceneUpdate: { id } } };
    }
    if (/findScene\(/.test(query)) {
      const s = scenes.find((x) => x.id === variables.id);
      return { data: { findScene: s ? meta(s) : null } };
    }
    if (/query Lookup/.test(query)) { // aliased finds by name, matched ignoring case as Stash's SQLite LIKE does
      const data = {};
      for (const [, alias, kind, v] of query.matchAll(/(\w+): find(Tag|Studio|Performer)s\(\w+: \{ name: \{ value: \$(\w+)/g)) {
        const hit = reg[kind.toLowerCase()].get(variables[v].toLowerCase());
        data[alias] = { [`${kind.toLowerCase()}s`]: hit ? [hit] : [] };
      }
      return { data };
    }
    if (/query Names/.test(query)) { const all = (k) => [...reg[k].values()].sort((a, b) => a.name.localeCompare(b.name)); return { data: { findTags: { tags: all('tag') }, findStudios: { studios: all('studio') }, findPerformers: { performers: all('performer') } } }; }
    if (/findTags/.test(query)) return { data: { findTags: { tags: variables.name === tag ? [{ id: TAG_ID }] : [] } } };
    if (/findScenes/.test(query)) {
      const f = variables.filter ?? {}, sf = variables.scene_filter ?? {}, q = (f.q ?? '').toLowerCase();
      const on = (kind, c, names) => !c || c.value[c.modifier === 'INCLUDES_ALL' ? 'every' : 'some']((id) => (names ?? []).includes(byId(kind, id)?.name));
      let list = scenes.filter((s) => on('tag', sf.tags, s.tags) && on('studio', sf.studios, [s.studio]) && on('performer', sf.performers, s.performers) && (!sf.interactive || s.interactive) && (!sf.play_count || !s.play_count));
      if (q) list = list.filter((s) => `${s.title} ${s.files[0]?.basename}`.toLowerCase().includes(q));
      const by = { title: (a, b) => a.title.localeCompare(b.title), duration: (a, b) => a.files[0].duration - b.files[0].duration }[f.sort];
      if (by) list = [...list].sort((a, b) => by(a, b) * (f.direction === 'DESC' ? -1 : 1));
      const per = f.per_page ?? 25, page = f.page ?? 1;
      const out = per === -1 ? list : list.slice((page - 1) * per, page * per);
      return { data: { findScenes: { count: list.length, scenes: out.map(({ tags, badStream, performers, studio, ...s }) => ({ ...s, tags: (tags ?? []).map((name) => ({ name })), studio: studio ? { name: studio } : null, performers: (performers ?? []).map((name) => ({ name })), created_at: '2026-12-01T12:00:00Z' })) } } };
    }
    if (/version/.test(query)) return { data: { version: { version: 'v0.32.1' } } };
    return { errors: [{ message: 'Cannot query field on type Query' }] };
  }

  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (fake.down) return req.socket.destroy();
    let body = '';
    for await (const c of req) body += c;
    fake.requests.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers: req.headers, body: body ? JSON.parse(body) : null });
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, HEAD', 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '' });
      return res.end();
    }
    if (apiKey && (req.headers.apikey ?? u.searchParams.get('apikey')) !== apiKey) return json(res, 401, { message: 'Unauthorized' });
    if (u.pathname === '/graphql' && req.method === 'POST') {
      const q = JSON.parse(body);
      if (fake.hasDelay && q.variables?.args?.mode === 'has') {
        let gone = false;
        res.on('close', () => { gone = !res.writableFinished; if (gone) fake.stopped++; });
        await new Promise((ok) => setTimeout(ok, fake.hasDelay));
        if (gone) return; // the player stopped asking; Stash would kill the plugin here
      }
      return json(res, 200, graphql(q));
    }
    if (/^\/scene\/\d+\/screenshot$/.test(u.pathname)) { // a 1x1 PNG, or the JPEG screenshot(id) gives
      if (screenshot) { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(screenshot(+u.pathname.split('/')[2])); }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    }
    const m = /^\/scene\/(\d+)\/(stream|stream\.mp4|funscript)$/.exec(u.pathname);
    if (m && m[2] === 'funscript') {
      if (!funscripts[m[1]]) return json(res, 404, { message: 'no funscript' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(funscripts[m[1]]);
    }
    const scene = m && scenes.find((s) => s.id === m[1]);
    if (scene) {
      res.setHeader('Cache-Control', 'no-store'); // transcode can change between loads, so Chromium must not reuse a body
      if (m[2] === 'stream.mp4' && fake.transcode) {
        // a live transcode: 200 to any Range, no length, no ranges; half the fragments now and the rest never, the way a
        // long film is still being transcoded while it plays, so the element only knows the length of what arrived
        res.writeHead(200, { 'Content-Type': 'video/mp4' });
        res.write(frag.subarray(0, frag.length >> 1));
        return;
      }
      const bytes = scene.badStream ? Buffer.alloc(4096, 0x5a) : video;
      const r = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? ''), n = bytes.length;
      if (!r) { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': n, 'Accept-Ranges': 'bytes' }); return res.end(bytes); }
      const a = +r[1], b = r[2] ? Math.min(+r[2], n - 1) : n - 1;
      res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${n}`, 'Accept-Ranges': 'bytes' });
      return res.end(bytes.subarray(a, b + 1));
    }
    json(res, 404, { message: 'not found' });
  });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); });
  return fake;
}

/** The fake library the tests use: the fixture clip three times over (two beans, a funscript only, nothing), tagged Paw;
 *  an untagged 23.976 fps film (Stash says 23.98) whose direct stream the browser cannot play, with a 24000/1001 bean; and
 *  26 untagged fillers, the plugin failing on the last one. 30 scenes, so the full list has two pages. */
export function fakeLibrary(fx) {
  const file = (basename) => ({ basename, duration: 4.004, frame_rate: 29.97, size: fx.video.length, width: 320, height: 180 });
  const scenes = [
    { id: '1', title: 'Fixture clip', tags: ['Paw', 'Test pattern'], studio: 'Fixture Studio', performers: ['Fixture Fox'], interactive: true, files: [file('clip.mp4')] },
    { id: '2', title: 'Funscript only', tags: ['Paw'], interactive: true, files: [file('other.mp4')] },
    { id: '3', title: 'Nothing here', tags: ['Paw'], interactive: false, files: [file('bare.mp4')] },
  ];
  scenes.push({ id: '127', title: 'Film at 23.976 fps', interactive: false, badStream: true, files: [{ ...file('film.mkv'), frame_rate: 23.98 }] });
  for (let i = 1; i <= 26; i++) scenes.push({ id: String(100 + i), title: `Filler ${String(i).padStart(2, '0')}`, interactive: false, files: [file(`filler${i}.mp4`)] });
  const pluginFiles = {
    1: [
      { name: 'clip.bean', kind: 'bean', size: fx.bean.length, doc: JSON.parse(fx.bean) },
      { name: 'clip.nohash.bean', kind: 'bean', size: fx.coarse.length, doc: fx.coarse },
    ],
    127: [{ name: 'film.bean', kind: 'bean', doc: film(fx.coarse) }],
    126: 'Traceback (most recent call last): KeyError: files',
  };
  function film(text) { const b = JSON.parse(text); b.fingerprint = { ...b.fingerprint, fps: [24000, 1001] }; delete b.fingerprint.frames; return b; }
  const funscripts = { 1: fx.files[3].data.toString(), 2: fx.files[3].data.toString() };
  return { scenes, pluginFiles, funscripts, video: fx.video, frag: fx.frag };
}

/** Opens or closes the Stash panel: on the library its button is in the Sources list, on the player it is the / key. */
export async function stashPanel(page) {
  if (await page.isVisible('[data-testid=stash]')) return page.click('[data-testid=stash-close]');
  if (await page.evaluate(() => document.querySelector('main.screen:not(.mini)')?.checkVisibility())) {
    return page.keyboard.press('/');
  }
  if (await page.isVisible('[data-testid=lib-sources]')) await page.click('[data-testid=lib-sources]');
  await page.click('[data-testid=stash-open]');
}
/** Gives the Stash panel an address and a key and waits until it says it is connected and lists the scenes. */
export async function connectStash(page, url, key = 'test-key') {
  if (!(await page.isVisible('#stash-url'))) await page.click('[data-testid=stash-conn]');
  await page.fill('#stash-url', url);
  await page.fill('#stash-key', key);
  await page.click('[data-testid=stash-connect]');
  await page.waitForFunction((u) => document.querySelector('[data-testid=stash-conn]')?.dataset.state === 'ok' && document.querySelector('[data-testid=stash-conn]').textContent.includes(u), new URL(url).host);
  if (await page.isVisible('[data-testid=stash-list]')) await page.click('[data-testid=stash-list]');
}
/** The video loaded and paused at the start: one that opens plays by itself. */
export const still = async (page) => {
  await page.waitForFunction(() => { const v = document.querySelector('video.film'); return v?.checkVisibility() && v.readyState >= 2; }, null, { timeout: 20000 });
  await page.evaluate(() => document.querySelector('video.film').pause());
};
/** Sets one of the library's filters, in its Filter list. */
export async function pickFilter(page, id, value) {
  if (!(await page.isVisible('[data-testid=lib-filters]'))) await page.click('[data-testid=lib-filter]');
  await page.selectOption(`[data-testid=${id}]`, value);
}
