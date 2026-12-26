// stash.js -- a Stash server (stashapp/stash v0.32.1) over its GraphQL API: the connection test, the scene list, the Paw
// plugin's beans for a scene, and a scene opened as a session. The API key goes in the ApiKey header on requests and as
// ?apikey= on media URLs a <video> loads (Stash's session.go reads both).
import { fpsRational } from '../vendor/paw.js';
import { addFiles, emptySession } from './load.js';
import { stashFetch, desktop, android, lanHint } from './desktop.js';

export const SETTINGS = 'pawplayer.stash'; // the localStorage key: {url, apiKey}; in the desktop app only until it moves to Rust

// The connection kept between launches. In the desktop app: Rust keeps the address in the data folder, and the key
// in Credential Manager on Windows or in a file of its own on Linux and macOS (src-tauri/src/stash.rs), since localStorage belongs to the page's origin and a dev server on another port, or
// the installed app against a dev build, started with none. On Android and in a browser: localStorage, whose origin
// stays put there.
const kept = () => { try { return JSON.parse(localStorage.getItem(SETTINGS)) || {}; } catch { return {}; } };
const rust = (cmd, args) => import('@tauri-apps/api/core').then((m) => m.invoke(cmd, args));
const inRust = desktop && !android;

/** -> {url, apiKey}, '' for either one not kept. A connection kept in localStorage moves to Rust once. */
export async function loadStash() {
  const local = kept();
  if (!inRust) return { url: local.url ?? '', apiKey: local.apiKey ?? '' };
  const s = await rust('stash_get');
  if (!s.url && local.url) {
    await rust('stash_set', { url: local.url, apiKey: local.apiKey ?? '' });
    localStorage.removeItem(SETTINGS);
    return { url: local.url, apiKey: local.apiKey ?? '' };
  }
  return s;
}

/** Keeps {url, apiKey}; an empty key removes the kept one. */
export async function saveStash({ url, apiKey }) {
  if (inRust) await rust('stash_set', { url: url ?? '', apiKey: apiKey ?? '' });
  else localStorage.setItem(SETTINGS, JSON.stringify({ url, apiKey }));
}
/** "Write tag edits back to Stash by default" (the Stash panel): whether the editor's Also update Stash starts ticked.
 *  Off unless he turns it on. */
const WRITE_BACK = 'pawplayer.stashWriteBack';
export const writeBackDefault = {
  get: () => { try { return localStorage.getItem(WRITE_BACK) === 'on'; } catch { return false; } },
  set: (on) => localStorage.setItem(WRITE_BACK, on ? 'on' : 'off'),
};
export const PER_PAGE = 25;
export const PAW_TAG = 'Paw';

/** "nas:9999/" -> "http://nas:9999". An address copied off a page of Stash is cut to the server: what is after a ? or # goes (a
 *  stream's address holds the key there), and so does a page of Stash's own. */
export const baseOf = (url) => {
  const u = String(url ?? '').trim().replace(/[?#].*$/, '').replace(/\/(scenes?|images|groups|markers|galleries|performers|studios|tags|settings|stats|setup|login|graphql|playground)(\/.*)?$/i, '').replace(/\/+$/, '');
  return u && !/^https?:\/\//i.test(u) ? `http://${u}` : u;
};

/** The sorts the panel offers, by Stash's own names (pkg/sqlite/scene.go sceneSortOptions), and whether each begins with the
 *  highest or newest. */
export const STASH_SORTS = { title: ['Title', false], created_at: ['Date added', true], date: ['Release date', true], duration: ['Length', true], rating: ['Rating', true], last_played_at: ['Last played', true], play_count: ['Times played', true], random: ['Random', false] };
const VIEW = 'pawplayer.stashView';
/** What the panel keeps between launches: {tagged, sort, desc}. */
export const stashView = {
  get() {
    let v = {};
    try { v = JSON.parse(localStorage.getItem(VIEW)) ?? {}; } catch { /* none kept */ }
    const sort = Object.hasOwn(STASH_SORTS, v.sort ?? '') ? v.sort : 'title';
    return { tagged: v.tagged !== false, sort, desc: typeof v.desc === 'boolean' ? v.desc : STASH_SORTS[sort][1] };
  },
  set: ({ tagged, sort, desc }) => localStorage.setItem(VIEW, JSON.stringify({ tagged, sort, desc })),
};

const SCENES = `query Scenes($filter: FindFilterType, $scene_filter: SceneFilterType) {
  findScenes(filter: $filter, scene_filter: $scene_filter) { count scenes { id title interactive studio { name } files { basename duration frame_rate size width height } } } }`;
// every name Stash has, to complete a name from
const NAMES = `query Names($filter: FindFilterType) {
  findTags(filter: $filter) { tags { id name } } findStudios(filter: $filter) { studios { id name } } findPerformers(filter: $filter) { performers { id name } } }`;
// the library's query: every scene tagged Paw, with what search looks in
const LIBRARY = `query Library($filter: FindFilterType, $scene_filter: SceneFilterType) {
  findScenes(filter: $filter, scene_filter: $scene_filter) { scenes { id title interactive created_at tags { name } studio { name } performers { name } files { basename duration frame_rate size width height } } } }`;
const TAG = `query Tag($name: String!) { findTags(tag_filter: { name: { value: $name, modifier: EQUALS } }, filter: { per_page: 1 }) { tags { id } } }`;
const META = `query Meta($id: ID!) { findScene(id: $id) { tags { id name } studio { id name } performers { id name } } }`;
const PLUGIN = `mutation Beans($args: Map) { runPluginOperation(plugin_id: "paw", args: $args) }`;

/** A client for one Stash. fetchFn is there for the tests; the desktop app's goes through Rust. Every method throws Error
 *  with a plain message. */
export function stashClient({ url, apiKey }, fetchFn = stashFetch) {
  const base = baseOf(url), key = String(apiKey ?? '').trim();
  const auth = key ? { ApiKey: key } : {};
  let tagId; // the Paw tag's id, once looked up

  async function request(path, init = {}) {
    if (!base) throw new Error('No Stash URL.');
    let r;
    try { r = await fetchFn(base + path, { ...init, headers: { ...init.headers, ...auth } }); } catch (e) {
      if (init.signal?.aborted) throw e; // stopped by the caller, not a network fault
      throw new Error(`Stash cannot be reached at ${base}.${lanHint}`);
    }
    if (r.status === 401 || r.status === 403) throw new Error(key ? `Stash refused the API key (HTTP ${r.status}).` : `Stash needs an API key (HTTP ${r.status}).`);
    return r;
  }
  async function plugin(args, signal) { // the plugin's output, which Stash may hand back as a JSON string
    const out = (await gql(PLUGIN, { args }, signal)).runPluginOperation;
    if (typeof out !== 'string') return out;
    try { return JSON.parse(out); } catch { return null; }
  }
  async function gql(query, variables, signal) {
    const r = await request('/graphql', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query, variables }) });
    let j = null;
    try { j = await r.json(); } catch { /* not JSON, said below */ }
    if (j?.errors?.length) throw new Error(j.errors.map((e) => e.message).join('; '));
    if (!r.ok || !j?.data) throw new Error(`Stash answered HTTP ${r.status} without data.`);
    return j.data;
  }

  const pawTag = async () => (tagId ??= (await gql(TAG, { name: PAW_TAG })).findTags.tags[0]?.id ?? null);

  return {
    base,
    /** The URL a <video> or a fetch can load: the key as ?apikey=. */
    media: (path) => base + path + (key ? `?apikey=${encodeURIComponent(key)}` : ''),
    /** -> "v0.32.1". */
    version: async () => (await gql('{ version { version } }')).version.version,
    /** One page of scenes. tagged: only those tagged Paw; tag, studio, performer: the id of one; scripted: with a funscript of
     *  their own in Stash; unplayed: never played in Stash; sort: a key of STASH_SORTS, seed: which random order.
     *  -> {count, pages, scenes, noTag}. */
    async scenes({ tagged = true, q = '', page = 1, sort = 'title', desc = false, seed = 1, tag = null, studio = null, performer = null, scripted = false, unplayed = false } = {}) {
      const scene_filter = {};
      if (tagged && !(await pawTag())) return { count: 0, pages: 0, scenes: [], noTag: true };
      const tags = [...(tagged ? [tagId] : []), ...(tag ? [tag] : [])];
      if (tags.length) scene_filter.tags = { value: tags, modifier: tags.length > 1 ? 'INCLUDES_ALL' : 'INCLUDES' };
      if (studio) scene_filter.studios = { value: [studio], modifier: 'INCLUDES' };
      if (performer) scene_filter.performers = { value: [performer], modifier: 'INCLUDES' };
      if (scripted) scene_filter.interactive = true;
      if (unplayed) scene_filter.play_count = { value: 0, modifier: 'EQUALS' };
      const filter = { page, per_page: PER_PAGE, sort: sort === 'random' ? `random_${seed}` : sort, direction: desc ? 'DESC' : 'ASC', ...(q.trim() && { q: q.trim() }) };
      const { count, scenes } = (await gql(SCENES, { filter, scene_filter })).findScenes;
      return { count, pages: Math.ceil(count / PER_PAGE), scenes: scenes.map((s) => ({ ...sceneOf(s), ...(s.studio && { studio: s.studio.name }) })), noTag: false };
    },
    /** Every tag, studio and performer Stash has: -> {tags, studios, performers}, each [{id, name}], A to Z. */
    async names() {
      const d = await gql(NAMES, { filter: { per_page: -1, sort: 'name', direction: 'ASC' } });
      return { tags: d.findTags.tags, studios: d.findStudios.studios, performers: d.findPerformers.performers };
    },
    /** Every scene tagged Paw, for the library, with its tags, studio, performers and when Stash added it. [] when Stash
     *  has no Paw tag. */
    async library() {
      const tag = await pawTag();
      if (!tag) return [];
      const filter = { per_page: -1, sort: 'title', direction: 'ASC' };
      const { scenes } = (await gql(LIBRARY, { filter, scene_filter: { tags: { value: [tag], modifier: 'INCLUDES' } } })).findScenes;
      return scenes.map((s) => ({ ...sceneOf(s), tags: (s.tags ?? []).map((t) => t.name), studio: s.studio?.name ?? null, performers: (s.performers ?? []).map((p) => p.name), created: s.created_at ?? null }));
    },
    /** The Paw plugin's files for a scene: -> {scene_id, files: [{name, kind, size, doc}]}; files is [] for no bean. */
    async beans(sceneId) {
      const out = await plugin({ mode: 'bean', scene_id: String(sceneId) });
      if (!out || !Array.isArray(out.files)) throw new Error('The Paw plugin answered without a file list.');
      return out;
    },
    /** How many beans each scene has, in one plugin run: -> {id: count}. signal stops the request (Stash then kills the run). */
    async has(sceneIds, signal) {
      const out = await plugin({ mode: 'has', scene_ids: sceneIds.map(String) }, signal);
      if (!out || typeof out !== 'object' || Array.isArray(out)) throw new Error('The Paw plugin answered without bean counts.');
      return out;
    },
    /** A scene's tags, studio and performers as they are now, with their ids: -> {tags: [{id, name}], studio: {id, name}
     *  or null, performers: [{id, name}]}. */
    async sceneMeta(id) {
      const s = (await gql(META, { id: String(id) })).findScene;
      if (!s) throw new Error(`Stash has no scene ${id}.`);
      return { tags: s.tags ?? [], studio: s.studio ?? null, performers: s.performers ?? [] };
    },
    /** The tags, studios and performers Stash has by these names, ignoring case, in one request. names: {tags, studios,
     *  performers}, each a list. -> the same keys, each a Map of lowercase name -> {id, name}. */
    async lookup(names) {
      const kinds = [['tags', 'findTags', 'tag_filter'], ['studios', 'findStudios', 'studio_filter'], ['performers', 'findPerformers', 'performer_filter']];
      const vars = {}, parts = [], out = {};
      for (const [k, find, filter] of kinds) {
        out[k] = new Map();
        (names[k] ?? []).forEach((n, i) => {
          vars[`${k}${i}`] = n;
          parts.push(`${k}${i}: ${find}(${filter}: { name: { value: $${k}${i}, modifier: EQUALS } }, filter: { per_page: -1 }) { ${k} { id name } }`);
        });
      }
      if (!parts.length) return out;
      const data = await gql(`query Lookup(${Object.keys(vars).map((v) => `$${v}: String!`).join(', ')}) { ${parts.join(' ')} }`, vars);
      for (const [k] of kinds) (names[k] ?? []).forEach((n, i) => {
        const hit = (data[`${k}${i}`]?.[k] ?? []).find((x) => x.name.toLowerCase() === n.toLowerCase());
        if (hit) out[k].set(n.toLowerCase(), hit);
      });
      return out;
    },
    /** Makes a tag, studio or performer by name. kind: 'tag', 'studio' or 'performer'. -> its id. */
    async create(kind, name) {
      const data = await gql(`mutation Create($name: String!) { ${kind}Create(input: { name: $name }) { id } }`, { name });
      return data[`${kind}Create`].id;
    },
    /** sceneUpdate with only the fields in input ({tag_ids, studio_id, performer_ids}); Stash leaves every other field as
     *  it is. */
    async updateScene(id, input) {
      await gql('mutation Update($input: SceneUpdateInput!) { sceneUpdate(input: $input) { id } }', { input: { id: String(id), ...input } });
    },
    /** The scene's funscript as text, or null when Stash has none. */
    async funscript(sceneId) {
      const r = await request(`/scene/${sceneId}/funscript`);
      return r.ok ? r.text() : null;
    },
  };
}

/** A connection tried a step at a time, so what is wrong is said where it is: {url, apiKey} as typed. onstep(steps) as each is
 *  known: [{id: 'reach', 'key', 'tag' or 'plugin', state: 'ok', 'warn' or 'bad', text}]. An address with no port that does not
 *  answer is tried at 9999, Stash's own, before the key is sent anywhere. -> {url: the address that answered, ok: the scenes can
 *  be listed, version}. */
export async function checkStash({ url, apiKey }, onstep = () => {}, fetchFn = stashFetch) {
  const steps = [], key = String(apiKey ?? '').trim();
  const say = (id, state, text) => { steps.push({ id, state, text }); onstep([...steps]); };
  let base = baseOf(url), open = null;
  if (!base) { say('reach', 'bad', 'Enter the address of the Stash server.'); return { url: '', ok: false }; }
  const noPort = /^http:\/\/[^/:]+$/i.test(base);
  for (const b of [base, ...(noPort ? [`${base}:9999`] : [])]) {
    let r;
    try { r = await fetchFn(`${b}/graphql`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query: '{ version { version } }' }) }); } catch { continue; }
    const j = r.status === 200 ? await r.json().catch(() => null) : null;
    if (r.status === 401 || r.status === 403 || j?.data?.version) { base = b; open = !!j; break; }
    open = undefined; // something is there, and it is not Stash
  }
  if (open === null) { say('reach', 'bad', `Nothing answers at ${base}. Check that Stash is running, and the address and port${/^http:\/\/(localhost|127\.|\[::1\])/i.test(base) ? '. localhost is this device itself' : ''}.${lanHint}`); return { url: base, ok: false }; }
  if (open === undefined) { say('reach', 'bad', `What answers at ${base} is not Stash. Its port is 9999 unless it was changed.`); return { url: base, ok: false }; }
  say('reach', 'ok', `Stash answers at ${base}.`);
  if (!open && !key) { say('key', 'bad', 'This Stash has a password, so it needs its API key: Settings > Security > API key in Stash.'); return { url: base, ok: false }; }
  const c = stashClient({ url: base, apiKey: key }, fetchFn);
  let version, list;
  try { version = await c.version(); } catch (e) { say('key', 'bad', /refused/.test(e.message) ? 'Stash refused the API key. Copy it again from Settings > Security in Stash.' : e.message); return { url: base, ok: false }; }
  say('key', 'ok', open ? `Connected to Stash ${version}. It has no password, so it needs no key.` : `Connected to Stash ${version}. The API key is right.`);
  try { list = await c.scenes(); } catch (e) { say('tag', 'bad', e.message); return { url: base, ok: false, version }; }
  if (list.count) say('tag', 'ok', `${list.count} ${list.count === 1 ? 'scene is' : 'scenes are'} tagged ${PAW_TAG}, and ${list.count === 1 ? 'shows' : 'show'} in the library.`);
  else say('tag', 'warn', `No scene is tagged ${PAW_TAG} yet. Tag one in Stash and it shows in the library.`);
  try { await c.has(list.scenes.slice(0, 1).map((s) => s.id)); say('plugin', 'ok', 'The Paw plugin answers, so beans are read from Stash.'); } catch { say('plugin', 'warn', 'The Paw plugin does not answer, so only the funscripts in Stash play. Check that it is installed and enabled.'); }
  return { url: base, ok: true, version };
}

/** A findScenes row trimmed to what the list and the matcher use. The first file is the one Stash plays. */
function sceneOf(s) {
  const f = s.files?.[0];
  const file = f && { basename: f.basename, durationMs: Math.round(f.duration * 1000), fps: stashFps(f.frame_rate), size: Number(f.size), ...(f.width && { width: f.width, height: f.height }) };
  return { id: s.id, title: s.title || f?.basename.replace(/\.[^.]+$/, '') || `Scene ${s.id}`, interactive: !!s.interactive, file };
}

/** Stash rounds the frame rate to two decimals (ffprobe.go), so 24000/1001 arrives as 23.98, which fpsRational reads as
 *  1199/50 and the matcher then rejects. A rate within 0.005 of k*1000/1001 is read as that NTSC rate. */
export function stashFps(r) {
  const k = [24, 30, 48, 60, 120, 240].find((k) => Math.abs(r - (k * 1000) / 1001) < 0.005); // the NTSC rates paw.js knows
  return k ? [k * 1000, 1001] : fpsRational(r);
}

export const isBean = (f) => f.kind === 'bean' || /\.bean$/i.test(f.name ?? '');
const named = (f) => (/\.(bean|funscript)$/i.test(f.name ?? '') ? f.name : `${f.name || 'scene'}.${isBean(f) ? 'bean' : 'funscript'}`);

/** A scene as a session: its stream as the video, the plugin's beans (and funscripts) loaded through addFiles, else
 *  Stash's own funscript. found is the plugin's answer, when the caller already has it. The video carries `stash`, the
 *  file as Stash describes it, which videoFacts hands the matcher (Stash keeps no SHA-256, so a match is coarse at best). */
export async function sceneSession(client, scene, found) {
  const notes = [];
  if (!found) {
    try { found = await client.beans(scene.id); } catch (e) { notes.push(`The Paw plugin in Stash did not answer: ${e.message.replace(/\.?$/, ".")} Check that it is installed and enabled.`); }
  }
  const files = (found?.files ?? []).filter((f) => f.doc != null && (isBean(f) || f.kind === 'funscript'))
    .map((f) => ({ name: named(f), blob: new Blob([typeof f.doc === 'string' ? f.doc : JSON.stringify(f.doc)]) }));
  let s = await addFiles(emptySession(), files);
  if (!s.beans.some((b) => !b.error)) { // no bean, or none that reads: Stash's own funscript, when it has one
    if (found) notes.push(s.beans.length ? 'None of the Paw plugin\'s beans for this scene is valid.' : 'Stash has no bean for this scene.');
    const text = scene.interactive ? await client.funscript(scene.id).catch(() => null) : null;
    if (text) s = await addFiles(s, [{ name: `${(scene.file?.basename ?? scene.title).replace(/\.[^.]+$/, '')}.funscript`, blob: new Blob([text]) }]);
    notes.push(text ? 'Playing the scene\'s funscript from Stash.' : 'The scene has no funscript in Stash either.');
  }
  const fp = scene.file;
  return {
    ...s,
    notes: [...notes, ...s.notes],
    // the direct file first; an mkv, HEVC or wmv one the browser cannot play falls back to Stash's MP4 transcode
    video: { name: scene.title, src: client.media(`/scene/${scene.id}/stream`), fallback: client.media(`/scene/${scene.id}/stream.mp4`), stash: fp ? { durationMs: fp.durationMs, fps: fp.fps, size: fp.size, stash: true } : { stash: true } },
    stash: { id: scene.id, base: client.base, ...scene },
  };
}


// ---- writing a scene's tags, studio and performers ----

const lc = (s) => s.toLowerCase();
/** What a write to Stash changes, by name: only the edits made in the editor since it opened (opened -> want, each
 *  {tags, artist, characters}), applied to the scene as it is now ({tags, studio, performers}: sceneMeta's). A tag or
 *  character added in the editor is added unless the scene has it; one removed is removed if the scene has it. The studio
 *  is set only when the artist was changed, and an artist cleared clears it. So a pack with no artist, or without some
 *  tags or characters the scene has, never touches them. found: lookup's Maps of what Stash already has, or null before
 *  the lookup (then nothing counts as missing). keep: tags never removed (a pack's write-back keeps the Paw tag, which
 *  puts the scene in the library). -> {tags: {add, remove}, studio: {from, to} or null when it stays, performers: {add,
 *  remove}, missing: {tags, studio, performers}: the added names Stash has no tag, studio or performer for}. */
export function stashDiff(scene, opened, want, found = null, keep = []) {
  const names = (l) => l.map((x) => x.name);
  const minus = (a, b) => a.filter((x) => !b.some((y) => lc(y) === lc(x)));
  const both = (a, b) => a.filter((x) => b.some((y) => lc(y) === lc(x)));
  const edits = (was, now, on) => ({ add: minus(minus(now, was), on), remove: both(minus(was, now), on) });
  const tags = edits(opened.tags, want.tags, names(scene.tags));
  tags.remove = minus(tags.remove, keep);
  const performers = edits(opened.characters, want.characters, names(scene.performers));
  const was = opened.artist.trim(), to = want.artist.trim() || null, from = scene.studio?.name ?? null;
  const edited = lc(was) !== lc(to ?? '');
  const studio = !edited || (to && from ? lc(to) === lc(from) : to === from) ? null : { from, to };
  const lacks = (kind) => (n) => found && !found[kind].has(lc(n));
  return { tags, studio, performers, missing: { tags: tags.add.filter(lacks('tags')), studio: studio?.to && lacks('studios')(studio.to) ? studio.to : null, performers: performers.add.filter(lacks('performers')) } };
}
/** True when the diff changes nothing. */
export const sameInStash = (d) => !d.tags.add.length && !d.tags.remove.length && !d.studio && !d.performers.add.length && !d.performers.remove.length;

/** Writes the diff to a scene: the missing tags, studio and performers are made first when create is true, else left out;
 *  then one sceneUpdate with only the fields that change. -> {sent: the input, or null when nothing changes, left: the
 *  names left out}. */
export async function writeStash(client, id, scene, d, found, create) {
  const left = create ? [] : [...d.missing.tags, ...(d.missing.studio ? [d.missing.studio] : []), ...d.missing.performers];
  const idOf = async (kind, map, n) => map.get(lc(n))?.id ?? (create ? client.create(kind, n) : null);
  const ids = async (kind, map, list) => { const out = []; for (const n of list) { const i = await idOf(kind, map, n); if (i) out.push(i); } return out; };
  const input = {};
  if (d.tags.add.length || d.tags.remove.length) {
    const kept = scene.tags.filter((t) => !d.tags.remove.some((n) => lc(n) === lc(t.name))).map((t) => t.id);
    const added = await ids('tag', found.tags, d.tags.add);
    if (added.length || d.tags.remove.length) input.tag_ids = [...kept, ...added];
  }
  if (d.studio) {
    const sid = d.studio.to ? await idOf('studio', found.studios, d.studio.to) : null;
    if (sid || !d.studio.to) input.studio_id = sid;
  }
  if (d.performers.add.length || d.performers.remove.length) {
    const kept = scene.performers.filter((p) => !d.performers.remove.some((n) => lc(n) === lc(p.name))).map((p) => p.id);
    const added = await ids('performer', found.performers, d.performers.add);
    if (added.length || d.performers.remove.length) input.performer_ids = [...kept, ...added];
  }
  if (!Object.keys(input).length) return { sent: null, left };
  await client.updateScene(id, input);
  return { sent: input, left };
}
/** The names lookup needs for a diff: every added tag and performer, and the new studio. */
export const lookupNames = (d) => ({ tags: d.tags.add, studios: d.studio?.to ? [d.studio.to] : [], performers: d.performers.add });
