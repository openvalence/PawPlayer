// The Stash client against e2e/fakestash.mjs (a fake of Stash v0.32.1 on a local port): request shapes, the API key,
// paging, errors, and a scene opened as a session. Run: node --test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { stashClient, sceneSession, baseOf, isBean, stashFps, PER_PAGE, stashDiff, sameInStash, writeStash, lookupNames, checkStash, stashView } from '../src/lib/stash.js';
import { sourcesOf, videoFacts, matchReport } from '../src/lib/load.js';
import { startFakeStash, fakeLibrary, TAG_ID } from '../e2e/fakestash.mjs';
import { buildFixture } from '../e2e/fixture.mjs';

const fx = buildFixture();
const lib = fakeLibrary(fx);
const fake = await startFakeStash(lib);
const noTag = await startFakeStash({ ...lib, tag: 'Something else' });
after(() => Promise.all([fake.close(), noTag.close()]));
const client = (o = {}) => stashClient({ url: fake.url, apiKey: 'test-key', ...o });
const last = () => fake.requests.at(-1);

test('stash: the URL is normalized', () => {
  assert.equal(baseOf(' nas:9999/ '), 'http://nas:9999');
  assert.equal(baseOf('https://stash.lan/'), 'https://stash.lan');
  assert.equal(baseOf(''), '');
  // a page or a stream copied from a browser is cut to the server, so no key in an address is kept
  assert.equal(baseOf('http://nas:9999/scenes?sortby=date'), 'http://nas:9999');
  assert.equal(baseOf('http://nas:9999/settings/security#x'), 'http://nas:9999');
  assert.equal(baseOf('nas/stash/scene/12/stream?apikey=k'), 'http://nas/stash');
});

test('stash: a connection is tried a step at a time, and the key only goes to a Stash', async () => {
  const ids = async (o, fetchFn) => { const seen = []; const r = await checkStash(o, (s) => seen.push(s.length), fetchFn ?? undefined); let steps; await checkStash(o, (s) => (steps = s), fetchFn ?? undefined); assert.deepEqual(seen, steps.map((_, i) => i + 1)); return [r.ok, steps.map((s) => `${s.id} ${s.state}`), steps.at(-1).text, r.url]; };
  assert.deepEqual((await ids({ url: `${fake.url}/scenes`, apiKey: 'test-key' })).slice(0, 2), [true, ['reach ok', 'key ok', 'tag ok', 'plugin ok']]);
  assert.match((await ids({ url: '', apiKey: '' }))[2], /Enter the address/);
  assert.match((await ids({ url: 'http://127.0.0.1:1', apiKey: 'k' }))[2], /Nothing answers at http:\/\/127\.0\.0\.1:1\./);
  assert.match((await ids({ url: fake.url, apiKey: '' }))[2], /has a password, so it needs its API key/);
  assert.match((await ids({ url: fake.url, apiKey: 'nope' }))[2], /refused the API key\. Copy it again/);
  assert.match((await ids({ url: 'http://x:1', apiKey: 'k' }, async () => new Response('<html>')))[2], /is not Stash/);
  assert.deepEqual((await ids({ url: noTag.url, apiKey: 'test-key' }))[1], ['reach ok', 'key ok', 'tag warn', 'plugin ok']);
  // no port: Stash's own is tried, and what is asked before it is known carries no key
  const asked = [], home = async (u, o) => { asked.push([u, o.headers.ApiKey]); if (!u.startsWith('http://nas:9999')) throw new Error('refused'); return fetch(u.replace('http://nas:9999', fake.url), o); };
  const r = await ids({ url: 'nas', apiKey: 'test-key' }, home);
  assert.deepEqual([r[0], r[3]], [true, 'http://nas:9999']);
  assert.deepEqual(asked.slice(0, 3), [['http://nas/graphql', undefined], ['http://nas:9999/graphql', undefined], ['http://nas:9999/graphql', 'test-key']]);
  // the plugin missing is a warning: the funscripts still play
  fake.plugin = false;
  assert.deepEqual((await ids({ url: fake.url, apiKey: 'test-key' })).slice(0, 2), [true, ['reach ok', 'key ok', 'tag ok', 'plugin warn']]);
  fake.plugin = true;
});

test('stash: the list narrowed and sorted by Stash, and the names to complete from', async () => {
  const c = client(), names = await c.names(), id = (k, n) => names[k].find((x) => x.name === n).id;
  assert.deepEqual(names.tags.map((t) => t.name), ['Paw', 'Test pattern']);
  const p = await c.scenes({ tag: id('tags', 'Test pattern'), studio: id('studios', 'Fixture Studio'), performer: id('performers', 'Fixture Fox'), scripted: true, unplayed: true, sort: 'random', seed: 7, desc: true });
  assert.deepEqual(p.scenes.map((s) => [s.id, s.studio]), [['1', 'Fixture Studio']]);
  const v = last().body.variables;
  assert.deepEqual([v.filter.sort, v.filter.direction], ['random_7', 'DESC']);
  assert.deepEqual(v.scene_filter, { tags: { value: [TAG_ID, id('tags', 'Test pattern')], modifier: 'INCLUDES_ALL' }, studios: { value: [id('studios', 'Fixture Studio')], modifier: 'INCLUDES' }, performers: { value: [id('performers', 'Fixture Fox')], modifier: 'INCLUDES' }, interactive: true, play_count: { value: 0, modifier: 'EQUALS' } });
});

test('stash: how the panel was sorted is kept, and anything unusable is the default', () => {
  const kept = {};
  globalThis.localStorage = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } };
  try {
    assert.deepEqual(stashView.get(), { tagged: true, sort: 'title', desc: false });
    stashView.set({ tagged: false, sort: 'rating', desc: false });
    assert.deepEqual(stashView.get(), { tagged: false, sort: 'rating', desc: false });
    for (const bad of ['{', 'null', '{"sort":"toString","desc":3}']) { kept['pawplayer.stashView'] = bad; assert.deepEqual(stashView.get(), { tagged: true, sort: 'title', desc: false }); }
  } finally { delete globalThis.localStorage; }
});

test('stash: version is a POST to /graphql with the key in the ApiKey header', async () => {
  assert.equal(await client().version(), 'v0.32.1');
  const r = last();
  assert.equal(r.method, 'POST');
  assert.equal(r.path, '/graphql');
  assert.equal(r.headers.apikey, 'test-key');
  assert.equal(r.headers['content-type'], 'application/json');
  assert.deepEqual(r.query, {}, 'the key is not in the GraphQL URL');
  assert.match(r.body.query, /version\s*{\s*version/);
});

test('stash: a wrong key, no key, no server, no URL, a GraphQL error', async () => {
  await assert.rejects(client({ apiKey: 'nope' }).version(), /Stash refused the API key \(HTTP 401\)/);
  await assert.rejects(client({ apiKey: '' }).version(), /Stash needs an API key \(HTTP 401\)/);
  await assert.rejects(stashClient({ url: 'http://127.0.0.1:1', apiKey: 'k' }).version(), /cannot be reached at http:\/\/127\.0\.0\.1:1/);
  await assert.rejects(stashClient({ url: '', apiKey: 'k' }).version(), /No Stash URL/);
  const odd = stashClient({ url: fake.url, apiKey: 'test-key' }, async () => new Response(JSON.stringify({ errors: [{ message: 'boom' }, { message: 'bang' }] }), { status: 422 }));
  await assert.rejects(odd.version(), /^Error: boom; bang$/);
  const html = stashClient({ url: fake.url }, async () => new Response('<html>', { status: 502 }));
  await assert.rejects(html.version(), /HTTP 502 without data/);
});

test('stash: the tagged list looks the Paw tag up once, then filters findScenes by it', async () => {
  const c = client(), n = fake.requests.length;
  const p = await c.scenes();
  assert.deepEqual(p.scenes.map((s) => s.title), ['Fixture clip', 'Funscript only', 'Nothing here']);
  assert.equal(p.count, 3);
  assert.equal(p.pages, 1);
  const [tag, find] = fake.requests.slice(n);
  assert.match(tag.body.query, /findTags/);
  assert.deepEqual(tag.body.variables, { name: 'Paw' });
  assert.match(find.body.query, /findScenes\(filter: \$filter, scene_filter: \$scene_filter\)/);
  assert.deepEqual(find.body.variables, { filter: { page: 1, per_page: PER_PAGE, sort: 'title', direction: 'ASC' }, scene_filter: { tags: { value: [TAG_ID], modifier: 'INCLUDES' } } });
  await c.scenes({ page: 1 });
  assert.equal(fake.requests.length, n + 3, 'the tag is not looked up again');
  assert.deepEqual(p.scenes[0], { id: '1', title: 'Fixture clip', interactive: true, file: { basename: 'clip.mp4', durationMs: 4004, fps: [30000, 1001], size: fx.video.length, width: 320, height: 180 }, studio: 'Fixture Studio' });
});

test('stash: all scenes, paged, and a search', async () => {
  const c = client();
  const one = await c.scenes({ tagged: false });
  assert.equal(one.count, 30);
  assert.equal(one.pages, 2);
  assert.equal(one.scenes.length, 25);
  assert.deepEqual(last().body.variables.scene_filter, {});
  const two = await c.scenes({ tagged: false, page: 2 });
  assert.equal(two.scenes.length, 5);
  assert.equal(last().body.variables.filter.page, 2);
  const hit = await c.scenes({ tagged: false, q: '  funscript ' });
  assert.equal(last().body.variables.filter.q, 'funscript');
  assert.deepEqual(hit.scenes.map((s) => s.id), ['2']);
});

test('stash: no Paw tag in Stash is said, not an empty list', async () => {
  assert.deepEqual(await stashClient({ url: noTag.url, apiKey: 'test-key' }).scenes(), { count: 0, pages: 0, scenes: [], noTag: true });
});

test('stash: the plugin is asked by runPluginOperation with mode bean and the scene id', async () => {
  const r = await client().beans('1');
  assert.match(last().body.query, /runPluginOperation\(plugin_id: "paw", args: \$args\)/);
  assert.deepEqual(last().body.variables, { args: { mode: 'bean', scene_id: '1' } });
  assert.deepEqual(r.files.map((f) => f.name), ['clip.bean', 'clip.nohash.bean']);
  assert.ok(r.files.every(isBean));
  assert.deepEqual(await client().beans('2'), { scene_id: '2', files: [] }, 'no bean is an empty list, not an error');
  const str = stashClient({ url: fake.url }, async () => Response.json({ data: { runPluginOperation: JSON.stringify({ scene_id: '9', files: [] }) } }));
  assert.deepEqual(await str.beans('9'), { scene_id: '9', files: [] }, 'an answer given as a JSON string is read too');
  const bad = stashClient({ url: fake.url }, async () => Response.json({ data: { runPluginOperation: null } }));
  await assert.rejects(bad.beans('9'), /without a file list/);
});

test('stash: the bean counts of a page come from one plugin run, mode has', async () => {
  const counts = await client().has(['1', '2', 127]);
  assert.deepEqual(last().body.variables, { args: { mode: 'has', scene_ids: ['1', '2', '127'] } });
  assert.deepEqual(counts, { 1: 2, 2: 0, 127: 1 });
  await assert.rejects(client().has(['125', '126']), /KeyError: files/, 'a scene the plugin fails on fails the run');
  const str = stashClient({ url: fake.url }, async () => Response.json({ data: { runPluginOperation: '{"5": 1}' } }));
  assert.deepEqual(await str.has(['5']), { 5: 1 });
  const bad = stashClient({ url: fake.url }, async () => Response.json({ data: { runPluginOperation: [1] } }));
  await assert.rejects(bad.has(['5']), /without bean counts/);
  const ctl = new AbortController();
  const stopped = client().has(['1'], ctl.signal);
  ctl.abort();
  await assert.rejects(stopped, { name: 'AbortError' }, 'a stopped run is not "cannot be reached"');
});

test('stash: media URLs carry the key as ?apikey=, encoded', () => {
  assert.equal(client({ apiKey: 'a b&c' }).media('/scene/1/stream'), `${fake.url}/scene/1/stream?apikey=a%20b%26c`);
  assert.equal(client({ apiKey: '' }).media('/scene/1/stream'), `${fake.url}/scene/1/stream`);
});

test('stash: a scene with beans opens as a session the bean path reads, matched against Stash\'s file', async () => {
  const c = client(), [scene] = (await c.scenes()).scenes;
  const s = await sceneSession(c, scene);
  assert.deepEqual(sourcesOf(s).map((x) => x.name), ['clip.bean', 'clip.nohash.bean']);
  assert.deepEqual(s.notes, []);
  assert.equal(s.video.src, `${fake.url}/scene/1/stream?apikey=test-key`);
  assert.equal(s.video.fallback, `${fake.url}/scene/1/stream.mp4?apikey=test-key`, 'the MP4 transcode, for a file the browser cannot play');
  assert.deepEqual(videoFacts(s.video, 9999), { durationMs: 4004, fps: [30000, 1001], size: fx.video.length, stash: true }, 'the player\'s length does not replace Stash\'s');
  const [full, nohash] = sourcesOf(s).map((x) => matchReport(x.bean, videoFacts(s.video)));
  assert.deepEqual([full.match, full.confidence], ['coarse', 0.7], 'no SHA-256 in Stash: coarse, the size agrees');
  assert.deepEqual([nohash.match, nohash.confidence], ['coarse', 0.5]);
  assert.match(full.text, /\(confidence 0\.7\)\. Stash keeps no SHA-256 of a file\.$/);
  assert.equal(s.stash.id, '1');
});

test('stash: no bean falls back to the scene\'s funscript, and says both', async () => {
  const c = client(), scenes = (await c.scenes()).scenes;
  const s = await sceneSession(c, scenes[1]);
  assert.deepEqual(sourcesOf(s).map((x) => x.name), ['other.funscript']);
  assert.deepEqual(s.notes, ['Stash has no bean for this scene.', 'Playing the scene\'s funscript from Stash.']);
  assert.equal(last().path, '/scene/2/funscript');
  assert.equal(last().headers.apikey, 'test-key');
  const none = await sceneSession(c, scenes[2]);
  assert.deepEqual(sourcesOf(none), []);
  assert.deepEqual(none.notes, ['Stash has no bean for this scene.', 'The scene has no funscript in Stash either.']);
});

test('stash: no plugin is said plainly, and the funscript still plays', async () => {
  const c = client(), [scene] = (await c.scenes()).scenes;
  fake.plugin = false;
  try {
    await assert.rejects(c.beans('1'), /internal system error/);
    const s = await sceneSession(c, scene);
    assert.match(s.notes[0], /^The Paw plugin in Stash did not answer: internal system error. Check that it is installed and enabled\.$/);
    assert.deepEqual(sourcesOf(s).map((x) => x.name), ['clip.funscript']);
  } finally { fake.plugin = true; }
});

test('stash: an invalid bean from the plugin is a note, the other bean still plays', async () => {
  const c = client(), [scene] = (await c.scenes()).scenes;
  const s = await sceneSession(c, scene, { scene_id: '1', files: [{ name: 'broken', kind: 'bean', doc: { format: 'bean' } }, { name: 'clip.nohash.bean', kind: 'bean', doc: fx.coarse }] });
  assert.deepEqual(sourcesOf(s).map((x) => x.name), ['clip.nohash.bean']);
  assert.match(s.notes.join('\n'), /^broken\.bean: /m);
  const only = await sceneSession(c, scene, { scene_id: '1', files: [{ name: 'broken.bean', kind: 'bean', doc: { format: 'bean' } }] });
  assert.deepEqual(sourcesOf(only).map((x) => x.name), ['clip.funscript'], 'no valid bean: Stash\'s funscript plays');
  assert.equal(only.notes[0], 'None of the Paw plugin\'s beans for this scene is valid.');
  assert.equal(only.notes[1], 'Playing the scene\'s funscript from Stash.');
  assert.match(only.notes.join('\n'), /^broken\.bean: /m, 'and why the bean is invalid');
});

test('stash: Stash\'s two-decimal frame rates read as the NTSC rates they are', () => {
  for (const [r, want] of [[23.98, [24000, 1001]], [47.95, [48000, 1001]], [29.97, [30000, 1001]], [59.94, [60000, 1001]], [119.88, [120000, 1001]], [239.76, [240000, 1001]]]) assert.deepEqual(stashFps(r), want, `${r}`);
  for (const [r, want] of [[24, [24, 1]], [25, [25, 1]], [30, [30, 1]], [1, [1, 1]], [12.5, [25, 2]]]) assert.deepEqual(stashFps(r), want, `${r} stays as it is`);
  assert.equal(stashFps(0), null);
  assert.equal(stashFps(null), null);
});

test('stash: a 23.976 fps scene (23.98 in Stash) matches its 24000/1001 bean', async () => {
  const c = client(), { scenes } = await c.scenes({ tagged: false, q: 'film' });
  assert.deepEqual(scenes.map((s) => [s.id, s.file.fps]), [['127', [24000, 1001]]]);
  const s = await sceneSession(c, scenes[0]);
  const [m] = sourcesOf(s).map((x) => matchReport(x.bean, videoFacts(s.video)));
  assert.deepEqual([m.match, m.confidence], ['coarse', 0.5]);
});

test('stash: the plugin failing on one scene fails that scene only', async () => {
  const c = client();
  await assert.rejects(c.beans('126'), /KeyError: files/);
  assert.equal((await c.beans('127')).files.length, 1, 'the next scene still answers');
  const [scene] = (await c.scenes({ tagged: false, q: 'Filler 26' })).scenes;
  const s = await sceneSession(c, scene);
  assert.match(s.notes[0], /^The Paw plugin in Stash did not answer: Traceback .*KeyError: files\. Check that it is installed and enabled\.$/);
});

test('stash: the fake serves bytes no browser plays on a bad scene\'s /stream, and /stream.mp4 as a live transcode', async () => {
  const get = (p) => fetch(`${fake.url}${p}?apikey=test-key`).then(async (r) => Buffer.from(await r.arrayBuffer()));
  assert.ok(!(await get('/scene/127/stream')).equals(fx.video));
  assert.ok((await get('/scene/1/stream')).equals(fx.video));
  // like stream_transcode.go: a fragmented MP4, 200 to a Range, no length and no ranges, still being written
  const ctl = new AbortController();
  const r = await fetch(`${fake.url}/scene/127/stream.mp4?apikey=test-key&start=2`, { headers: { Range: 'bytes=100-' }, signal: ctl.signal });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-length'), null);
  assert.equal(r.headers.get('accept-ranges'), null);
  const { value } = await r.body.getReader().read();
  assert.ok(Buffer.from(value).equals(fx.frag.subarray(0, value.length)));
  assert.ok(fx.frag.includes('moof') && fx.frag.indexOf('moof') !== fx.frag.lastIndexOf('moof'), 'more than one fragment');
  ctl.abort();
});

test('README: the library and the screen keep their own sections beside Open from Stash', async () => {
  const { readFile } = await import('node:fs/promises');
  const heads = (await readFile(new URL('../README.md', import.meta.url), 'utf8')).match(/^## .+$/gm);
  assert.deepEqual(heads.slice(0, 4), ['## What it opens', '## The library', '## The screen', '## Open from Stash']);
});

test('stash: the library is every scene tagged Paw in one request, with tags, studio, performers and when Stash added it', async () => {
  const scenes = await client().library();
  assert.deepEqual(scenes.map((s) => s.id), ['1', '2', '3']);
  assert.deepEqual(scenes[0].tags, ['Paw', 'Test pattern']);
  assert.equal(scenes[0].studio, 'Fixture Studio');
  assert.deepEqual(scenes[0].performers, ['Fixture Fox']);
  assert.equal(scenes[0].created, '2026-12-01T12:00:00Z');
  assert.equal(scenes[0].file.durationMs, 4004);
  const r = last();
  assert.equal(r.body.variables.filter.per_page, -1);
  assert.deepEqual(r.body.variables.scene_filter.tags, { value: [TAG_ID], modifier: 'INCLUDES' });
  assert.deepEqual(await stashClient({ url: noTag.url, apiKey: 'test-key' }).library(), [], 'no Paw tag, no scenes');
});

// ---- the tag write-back ----
const meta0 = { tags: [{ id: '7', name: 'Paw' }, { id: '8', name: 'Old' }], studio: { id: '20', name: 'Studio A' }, performers: [{ id: '30', name: 'Fox' }] };

test('stash diff: only the edits made since the editor opened, onto the scene as it is; what Stash lacks', () => {
  const opened = { tags: ['Paw', 'Gone'], artist: '', characters: [] };
  const want = { tags: ['paw', 'New', 'Solo', 'old'], artist: ' Studio B ', characters: ['Fox', 'Wolf'] };
  const d = stashDiff(meta0, opened, want);
  // New and Solo added; old added too but the scene has Old; Gone removed but the scene has no Gone; Fox already there
  assert.deepEqual(d.tags, { add: ['New', 'Solo'], remove: [] });
  assert.deepEqual(d.studio, { from: 'Studio A', to: 'Studio B' });
  assert.deepEqual(d.performers, { add: ['Wolf'], remove: [] });
  assert.deepEqual(d.missing, { tags: [], studio: null, performers: [] }, 'nothing counts as missing before the lookup');
  const found = { tags: new Map([['solo', { id: '9', name: 'Solo' }]]), studios: new Map(), performers: new Map() };
  assert.deepEqual(stashDiff(meta0, opened, want, found).missing, { tags: ['New'], studio: 'Studio B', performers: ['Wolf'] });
  assert.deepEqual(lookupNames(d), { tags: ['New', 'Solo'], studios: ['Studio B'], performers: ['Wolf'] });
  assert.ok(sameInStash(stashDiff(meta0, want, want)), 'no edit, nothing to send');
});

test('stash diff: a pack with no artist never touches the studio; one cleared here clears it', () => {
  const pack = { tags: ['Solo'], artist: '', characters: [] };
  assert.equal(stashDiff(meta0, pack, { ...pack, tags: ['Solo', 'New'] }).studio, null, 'no artist, no studio_id');
  assert.deepEqual(stashDiff(meta0, { ...pack, artist: 'Studio A' }, pack).studio, { from: 'Studio A', to: null }, 'cleared in this session');
  assert.equal(stashDiff(meta0, pack, { ...pack, artist: 'studio a' }).studio, null, 'the scene has it already');
});

test('stash diff: a pack without the scene\'s tags or performers removes nothing; removing one chip removes only that one', () => {
  const pack = { tags: ['Solo'], artist: '', characters: [] };
  const d = stashDiff(meta0, pack, { ...pack, tags: ['Solo', 'New'] });
  assert.deepEqual([d.tags.remove, d.performers], [[], { add: [], remove: [] }], 'Old and Fox stay: the pack never had them');
  const opened = { tags: ['Paw', 'Old', 'Solo'], artist: 'Studio A', characters: ['Fox'] };
  const one = stashDiff(meta0, opened, { ...opened, tags: ['Paw', 'Solo'] });
  assert.deepEqual([one.tags, one.studio, one.performers], [{ add: [], remove: ['Old'] }, null, { add: [], remove: [] }]);
  assert.deepEqual(stashDiff(meta0, opened, { ...opened, tags: ['Old', 'Solo'] }, null, ['Paw']).tags.remove, [], 'a kept tag stays');
});

test('stash write-back: only the changed fields in one sceneUpdate; missing names made only when asked, else left out', async () => {
  const scenes = [{ id: '5', title: 'Tagged', tags: ['Paw', 'Old'], studio: 'Studio A', performers: ['Fox'], files: [] }];
  const f = await startFakeStash({ scenes, known: { tag: ['Solo'] } });
  try {
    const c = stashClient({ url: f.url, apiKey: 'test-key' });
    const meta = await c.sceneMeta('5');
    assert.deepEqual([meta.tags.map((t) => t.name), meta.studio.name, meta.performers.map((p) => p.name)], [['Paw', 'Old'], 'Studio A', ['Fox']]);
    // tags only: no studio_id, no performer_ids; 'New' is not in Stash and is left out, 'solo' is found as Solo
    const opened = { tags: ['Paw', 'Old'], artist: 'Studio A', characters: ['Fox'] };
    const want = { tags: ['Paw', 'solo', 'New'], artist: 'Studio A', characters: ['Fox'] };
    let found = await c.lookup(lookupNames(stashDiff(meta, opened, want)));
    let r = await writeStash(c, '5', meta, stashDiff(meta, opened, want, found), found, false);
    assert.deepEqual(r.left, ['New']);
    assert.deepEqual(Object.keys(r.sent).sort(), ['tag_ids']);
    assert.deepEqual(f.mutations.map((m) => m.op), ['sceneUpdate']);
    assert.deepEqual(f.mutations[0].input, { id: '5', tag_ids: [TAG_ID, found.tags.get('solo').id] });
    assert.deepEqual(scenes[0].tags, ['Paw', 'Solo']);
    // the same session again with Create missing: what was left out is still an edit; the missing tag, studio and
    // performer are made first, then one sceneUpdate
    f.mutations.length = 0;
    const meta2 = await c.sceneMeta('5'), want2 = { tags: ['Paw', 'Solo', 'New'], artist: 'Studio B', characters: ['Fox', 'Wolf'] };
    found = await c.lookup(lookupNames(stashDiff(meta2, opened, want2)));
    r = await writeStash(c, '5', meta2, stashDiff(meta2, opened, want2, found), found, true);
    assert.deepEqual(r.left, []);
    assert.deepEqual(f.mutations.map((m) => m.op), ['tagCreate', 'studioCreate', 'performerCreate', 'sceneUpdate']);
    assert.deepEqual(Object.keys(f.mutations[3].input).sort(), ['id', 'performer_ids', 'studio_id', 'tag_ids']);
    assert.deepEqual([scenes[0].tags, scenes[0].studio, scenes[0].performers], [['Paw', 'Solo', 'New'], 'Studio B', ['Fox', 'Wolf']]);
    // nothing to change: nothing sent
    f.mutations.length = 0;
    const meta3 = await c.sceneMeta('5');
    r = await writeStash(c, '5', meta3, stashDiff(meta3, opened, want2, found), found, false);
    assert.equal(r.sent, null);
    assert.deepEqual(f.mutations, []);
    assert.ok(f.requests.every((q) => !JSON.stringify(q.body ?? '').includes('test-key')), 'the key is never in a request body');
  } finally { await f.close(); }
});

test('stash write-back from a pack: no artist sends no studio_id, no characters leave the performers, one chip removed drops only its id', async () => {
  const scenes = [{ id: '6', title: 'Linked', tags: ['Paw', 'Old', 'Keep'], studio: 'Studio A', performers: ['Fox', 'Wolf'], files: [] }];
  const f = await startFakeStash({ scenes, known: { tag: ['Solo'] } });
  try {
    const c = stashClient({ url: f.url, apiKey: 'test-key' });
    const send = async (opened, want) => {
      const meta = await c.sceneMeta('6'), d = stashDiff(meta, opened, want, null, ['Paw']);
      const found = await c.lookup(lookupNames(d));
      return writeStash(c, '6', meta, stashDiff(meta, opened, want, found, ['Paw']), found, false);
    };
    const pack = { tags: ['Old'], artist: '', characters: [] };
    const ids = (await c.sceneMeta('6')).tags.map((t) => t.id);
    let r = await send(pack, { ...pack, tags: ['Old', 'Solo'] });
    assert.deepEqual(Object.keys(r.sent), ['tag_ids'], 'no studio_id, no performer_ids');
    assert.deepEqual([scenes[0].studio, scenes[0].performers], ['Studio A', ['Fox', 'Wolf']]);
    assert.deepEqual(scenes[0].tags, ['Paw', 'Old', 'Keep', 'Solo'], 'Keep stays though the pack never had it');
    r = await send({ ...pack, tags: ['Old', 'Solo'] }, { ...pack, tags: ['Solo'] });
    assert.deepEqual(r.sent.tag_ids, [ids[0], ids[2], (await c.lookup({ tags: ['Solo'] })).tags.get('solo').id], 'only Old\'s id is gone');
    assert.deepEqual(scenes[0].tags, ['Paw', 'Keep', 'Solo']);
  } finally { await f.close(); }
});
