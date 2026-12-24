<script>
  // The pack editor (desktop only): a pack's title, tags, artist and characters, its video, its beans and funscripts; or
  // Make a pack from a video with its beans and funscripts beside it; or a Stash scene's tags, studio and performers alone.
  // The model is lib/edit.js, and every edit is a new model, so undo is the one before. The picture is EditStage, the tracks
  // under it EditTracks, and what another video in the pack's place comes to EditSwap: its shots are measured against the old
  // one's (lib/align.js) as soon as it is there. A webm or mkv can be re-encoded to MP4 first (src-tauri/src/encode.rs).
  // Nothing is written until Save (src-tauri/src/edit.rs). A pack that is the same video as a Stash scene can write its edits
  // to that scene too (EditStash), when the person ticks it for that save.
  import { onDestroy, tick, untrack } from 'svelte';
  import { readPack, videoFacts, sha256 } from './lib/load.js';
  import { probeMp4 } from './lib/mp4.js';
  import { openVideo, alignVideos, measure, scanShots, filmOf, shoot } from './lib/align.js';
  import { fromPack, fromLoose, setTitle, addScripts, removeEntry, replaceEntry, renameEntry, moveEntry, setBean, linkVideo, keepVideo, setMap, moved, beanMatches, beanFromFunscripts, problems, dirty, changes, plan, needsShots, titleProblem, TITLE_MAX,
    fromStash, setDetail, artistProblem, chipsProblem, encodeSource, useEncoded, sameMap, reencode, motionOf } from './lib/edit.js';
  import { stashDiff, sameInStash, writeStash, lookupNames, writeBackDefault, PAW_TAG } from './lib/stash.js';
  import { loadLibrary, MATCH } from './lib/library.js';
  import { filesAt } from './lib/desktop.js';
  import { mediaUrl, freeUrl } from './lib/file.js';
  import { keyName } from './lib/keys.js';
  import { count } from './lib/play.js';
  import { bytes } from './lib/fmt.js';
  import EditStage from './EditStage.svelte';
  import EditTracks from './EditTracks.svelte';
  import EditSwap from './EditSwap.svelte';
  import EditStash from './EditStash.svelte';
  import Names from './Names.svelte';
  import Progress from './Progress.svelte';
  import Glyph from './Glyph.svelte';

  // target: {paths, title, stash} of what is edited: stash is the library's Stash item, the scene itself when there are no
  // paths. onclose() when the person leaves; tools: the app's own buttons; keymap: a key's name -> its command (lib/keys.js)
  let { target, onclose, tools, keymap } = $props();

  const invoke = (...a) => import('@tauri-apps/api/core').then((m) => m.invoke(...a));
  let model = $state.raw(null), opened = $state.raw(null);
  let problem = $state('');
  // what was done or went wrong last: {text, kind: '', 'ok', 'warn' or 'bad', safe: what is untouched}
  let note = $state.raw(null);
  const say = (text, kind = '', safe = '') => { note = text ? { text, kind, safe } : null; };
  let oldBlob = $state.raw(null);
  let aligning = $state(null), saving = $state(null), reading = $state(''), leaving = $state.raw(null);
  let ctrl = null, stage = $state(null), root;

  const fileName = (p) => p.split(/[\\/]/).pop();
  const why = (e) => String(e?.message ?? e);
  const changed = $derived(model && opened ? dirty(model, opened) : false);
  const list = $derived(model && opened ? changes(model, opened) : []);
  const wrong = $derived(model ? problems(model) : []);
  const matches = $derived(model ? beanMatches(model) : []);
  const moves = $derived(model ? moved(model) : { list: [] });
  const map = $derived(model?.map);
  const alone = $derived(model?.mode === 'stash');
  const video = $derived(model?.entries.find((e) => e.role === 'video'));
  const scripts = $derived(model ? ['bean', 'funscript'].flatMap((k) => model.entries.filter((e) => e.kind === k)) : []);
  const newBlob = $derived(video?.changed ? video.blob : null); // the video that takes the old one's place, null while it is the old one
  const shown = $derived(model?.title.trim() || (video?.name ?? (model?.dest ? fileName(model.dest) : '')).replace(/\.[^.]*$/, ''));
  const file = $derived(model?.src ?? model?.dest ? fileName(model.src ?? model.dest) : '');

  // ---- undo: each edit keeps the model before it. A run of edits with one key (typing a title, nudging) is one step ----
  let past = $state.raw([]), future = $state.raw([]), run = '';
  function edit(next, key = '') {
    if (next === model) return;
    if (!key || key !== run || !past.length) past = [...past.slice(-199), model];
    run = key;
    future = [];
    model = next;
    note = null;
  }
  function undo() { if (!past.length || saving) return; future = [...future, model]; model = past.at(-1); past = past.slice(0, -1); run = ''; note = null; }
  function redo() { if (!future.length || saving) return; past = [...past, model]; model = future.at(-1); future = future.slice(0, -1); run = ''; note = null; }
  const detail = (key) => (v, how = key) => edit(setDetail(model, key, v), key === 'artist' ? how : '');

  // the shots a bean carries of the old video: the comparison starts from them, and needs no old video then
  const beanShots = () => opened.entries.find((e) => e.bean?.fingerprint.shots)?.bean.fingerprint;
  const frame = (f) => (f ? (1000 * f[1]) / f[0] : 1000 / 30);

  /** A video's facts for a fingerprint and the manifest: its length (the browser's, as the player takes it), frame rate
   *  and frame count (MP4 and MOV), size, width and height, and its SHA-256 up to 256 MiB. */
  async function mediaFacts(blob) {
    const v = await openVideo(blob);
    v.close();
    const p = await probeMp4(blob).catch(() => null);
    return { durationMs: v.durationMs, fps: p?.fps ?? null, ...(p?.frames ? { frames: p.frames } : {}), size: blob.size, width: v.width, height: v.height, sha256: await sha256(blob) };
  }

  // ---- Stash: the scene's tags, studio and performers as Stash has them (meta, with ids), and what a write would change ----
  const scene = untrack(() => target.stash);
  let meta = $state.raw(null), found = $state.raw(null), toStash = $state(false), create = $state(false), stashNote = $state('');
  // a pack's write-back never takes the Paw tag off the scene, since that tag is what lists it in the library
  const keep = () => (model.mode === 'stash' ? [] : [PAW_TAG]);
  const diff = $derived(meta && model && (toStash || model.mode === 'stash') ? stashDiff(meta, opened, model, found, keep()) : null);
  // a name typed since the lookup is not missing before Stash was asked for it
  const answered = (f, names) => Object.fromEntries(Object.keys(names).map((k) => [k, { has: (n) => f[k].has(n) || !names[k].some((x) => x.toLowerCase() === n) }]));
  // the names a write would add are looked up 0.3 s after the last change, so the list of what Stash lacks is there before Save
  $effect(() => {
    const names = diff && lookupNames(diff);
    if (!names) return;
    const id = setTimeout(() => scene.client.lookup(names).then((f) => { found = answered(f, names); stashNote = ''; }, (e) => (stashNote = `Stash could not be asked for the names: ${e.message}`)), 300);
    return () => clearTimeout(id);
  });
  async function readMeta() {
    if (!scene) return;
    try { meta = await scene.client.sceneMeta(scene.scene.id); } catch (e) { stashNote = `Stash could not be read: ${e.message}`; }
  }

  // ---- names to complete from: what the library's packs and scenes use, and what Stash has when there is a scene ----
  let known = $state.raw({ tags: [], artist: [], characters: [] });
  async function readNames() {
    const uses = { tags: new Map(), artist: new Map(), characters: new Map() };
    const put = (key, name, n) => { const k = name.toLowerCase(), was = uses[key].get(k); uses[key].set(k, [was?.[0] ?? name, (was?.[1] ?? 0) + n]); };
    const done = () => { known = Object.fromEntries(Object.entries(uses).map(([k, m]) => [k, [...m.values()]])); };
    await Promise.all([
      loadLibrary().then(({ items }) => { for (const i of items) for (const k of ['tags', 'artist', 'characters']) for (const n of [i[k] ?? []].flat()) if (n) put(k, n, 1); done(); }),
      scene?.client.names().then((s) => { for (const [k, l] of [['tags', s.tags], ['artist', s.studios], ['characters', s.performers]]) for (const n of l) put(k, n.name, 0); done(); }),
    ].map((p) => p?.catch(() => {}))); // without them nothing is completed
  }
  readNames();

  async function load(paths) {
    if (!paths) { // a Stash scene alone
      toStash = true;
      await readMeta();
      if (!meta) throw new Error(stashNote);
      model = opened = fromStash({ title: scene.title, tags: meta.tags.map((t) => t.name), artist: meta.studio?.name, characters: meta.performers.map((p) => p.name) });
      return;
    }
    const got = await filesAt(paths);
    if (got.missing.length) throw new Error(`${got.missing.join(', ')}: there is no such file.`);
    const all = got.files.map((f, i) => ({ file: f, path: got.paths?.[i] ?? paths[i] }));
    const pack = all.find((x) => /\.(paw|pawpack)$/i.test(x.file.name));
    let next, blob = null;
    if (pack) {
      const r = await readPack(pack.file);
      const texts = new Map();
      for (const f of r.files) if (/\.(bean|funscript)$/i.test(f.name)) texts.set(f.name, await r.entries.get(f.name).text());
      const vf = r.files.find((f) => f.role === 'video');
      let facts = null;
      if (vf) {
        blob = r.entries.get(vf.name);
        const probe = await probeMp4(blob).catch(() => null);
        facts = { ...videoFacts({ blob, probe, manifest: r.manifest.video, sha256: vf.sha256 }, null), width: r.manifest.video?.width ?? null, height: r.manifest.video?.height ?? null };
      }
      next = fromPack(pack.path, r, texts, facts);
    } else {
      const v = all.find((x) => /\.(mp4|m4v|mov|webm|mkv)$/i.test(x.file.name));
      if (!v) throw new Error('There is no pack or video to edit.');
      blob = v.file;
      const rest = await Promise.all(all.filter((x) => x !== v).map(async (x) => ({ name: x.file.name, path: x.path, text: await x.file.text() })));
      next = fromLoose({ name: v.file.name, path: v.path, size: v.file.size }, await mediaFacts(v.file), rest);
    }
    oldBlob = blob;
    model = opened = next;
    past = []; future = []; run = ''; pickedName = ''; t = Math.min(t, dur);
  }
  untrack(() => load(target.paths)).catch((e) => (problem = why(e)));
  toStash = writeBackDefault.get();
  if (untrack(() => target.paths)) readMeta(); // a scene alone reads it in load

  // ---- files in ----
  async function pick(kind) {
    say('');
    try {
      const paths = await invoke('edit_pick', { kind });
      if (!paths.length) return [];
      const got = await filesAt(paths);
      return got.files.map((f, i) => ({ file: f, path: got.paths?.[i] ?? paths[i] }));
    } catch (e) { say(why(e), 'bad'); return []; }
  }
  const texts = (l) => Promise.all(l.map(async (x) => ({ name: x.file.name, path: x.path, text: await x.file.text() })));
  async function take(files) {
    const r = addScripts(model, files);
    if (r.model.entries !== model.entries) edit(r.model);
    if (r.refused.length) say(r.refused.join(' '), 'bad');
  }
  const addFiles = async () => { const got = await pick('scripts'); if (got.length) take(await texts(got)); };
  async function replace(name) {
    const [x] = await pick('scripts');
    if (!x) return;
    const r = replaceEntry(model, name, (await texts([x]))[0]);
    if (r.error) say(r.error, 'bad'); else edit(r.model);
  }
  async function drop(e) {
    dragging = 0;
    const files = [...(e.dataTransfer?.files ?? [])], ours = files.filter((f) => /\.(bean|funscript)$/i.test(f.name)), rest = files.filter((f) => !ours.includes(f));
    if (!files.length || alone || saving || !model) return;
    if (ours.length) await take(await texts(ours.map((f) => ({ file: f }))));
    if (rest.some((f) => /\.(mp4|m4v|mov|webm|mkv)$/i.test(f.name))) say(`A dropped video has no path here, so Save could not read it. Pick it with ${video ? 'Swap video' : 'Add a video'}.`, 'warn');
    else if (rest.length) say(`${rest.map((f) => f.name).join(', ')}: not a .bean or .funscript.`, 'bad');
  }
  async function link() {
    if (oldBlob && !beanShots()) oldShots().catch(() => {}); // it is measured while the file is picked
    const [x] = await pick('video');
    if (!x) return;
    reading = x.file.name;
    try { edit(linkVideo(model, { name: x.file.name, path: x.path, size: x.file.size, blob: x.file }, await mediaFacts(x.file))); } catch (e) { say(`${x.file.name} cannot be used: ${why(e)}.`, 'bad'); }
    reading = '';
  }

  // ---- the comparison: it starts whenever there is another video with no mapping yet, also after an undo or a redo ----
  $effect(() => {
    if (!video?.changed || map || saving) return;
    const v = video;
    untrack(() => align(v));
    return () => ctrl?.abort();
  });
  // the old video measured, once for every video that is tried in its place
  let old = null; // {done: a promise of {durationMs, shots}, p, ctrl}
  function oldShots() {
    if (old) return old.done;
    const me = (old = { p: 0, ctrl: new AbortController() });
    me.done = measure(oldBlob, { frameMs: frame(model.oldVideo?.fps), onframe: filmFor(oldBlob).onframe, onProgress: (p) => { me.p = p; ver++; tell(); }, signal: me.ctrl.signal });
    me.done.catch(() => { if (old === me) old = null; });
    return me.done;
  }
  const dropOld = () => { old?.ctrl.abort(); old = null; };
  let pNew = 0;
  const tell = () => { if (aligning) aligning = { p: Math.min(pNew, old?.p ?? 1) }; };
  async function align(v) {
    const mine = (ctrl = new AbortController()), fp = beanShots(), here = () => !mine.signal.aborted && video === v;
    const film = filmFor(v.blob);
    if (!oldBlob && !fp) { model = setMap(model, v.same ? sameMap(null) : { offsetMs: 0, scale: 1, found: null, confidence: 0, apply: false, failed: 'The pack had no video to compare with' }); fill(v.blob); return; }
    aligning = { p: pNew = 0 };
    try {
      const r = await alignVideos(fp ? { shots: fp.shots, durationMs: fp.durationMs } : oldShots(), v.blob, { onProgress: (p) => { pNew = p; ver++; tell(); }, onframe: film.onframe, signal: mine.signal, frameMs: frame(model.video.fps) });
      // Move is on for a perceptual match: matchBean's confidence counts the cuts and whether the shots look alike
      if (here()) model = setMap({ ...model, shots: r.new.shots }, v.same ? sameMap(r) : { ...r, found: r.confidence > 0 ? r.offsetMs : null, offsetMs: r.confidence > 0 ? r.offsetMs : 0, scale: r.confidence > 0 ? r.scale : 1, apply: r.match === 'perceptual' });
    } catch (e) {
      const stopped = e.name === 'AbortError' && mine.byHand;
      if (video === v && (stopped || !mine.signal.aborted)) { model = setMap(model, v.same ? sameMap(null) : { offsetMs: 0, scale: 1, found: null, confidence: 0, apply: false, failed: stopped ? 'The comparison was cancelled' : why(e) }); fill(v.blob); }
    }
    if (ctrl === mine) aligning = null;
  }
  const stopAlign = () => { ctrl.byHand = true; ctrl.abort(); };

  // ---- the films: small frames of each video, for the strips ----
  const films = new WeakMap(), filmFor = (blob) => { if (!films.has(blob)) films.set(blob, filmOf()); return films.get(blob); };
  let ver = $state(0), filling = null;
  async function fill(blob) {
    if (!blob) return;
    const film = filmFor(blob);
    if (film.frames.length > 12) return;
    filling?.abort();
    const c = (filling = new AbortController());
    await shoot(blob, film, { signal: c.signal, ondraw: () => ver++ }).catch(() => {}); // no frames: the strip stays plain
  }
  $effect(() => { if (oldBlob) untrack(() => fill(oldBlob)); });

  // ---- re-encoding a webm or mkv to MP4 (src-tauri/src/encode.rs), so its frame rate can be read and the beans matched ----
  const encodeFrom = $derived(model ? encodeSource(model) : null);
  // encode_info: {ffmpeg, encoder, codec}, asked once the video is a webm or mkv; Rust tests the encoders once a session
  let encInfo = $state.raw(null), encoding = $state(null);
  $effect(() => { if (encodeFrom && !encInfo) invoke('encode_info').then((r) => (encInfo = r), (e) => (encInfo = { ffmpeg: false, error: String(e) })); });
  async function encode() {
    const src = encodeFrom, v = video;
    say('');
    encoding = { p: 0, speed: 0, leftMs: null };
    try {
      const out = await reencode(src, { call: invoke, on: (...a) => import('@tauri-apps/api/event').then((m) => m.listen(...a)), onProgress: (x) => (encoding = x) });
      const f = (await filesAt([out.path])).files[0], facts = await mediaFacts(f);
      if (video === v) {
        edit(useEncoded(model, { path: out.path, size: f.size, encoder: out.encoder, blob: f }, facts).model);
        say(`${src.name} was re-encoded to ${video.name} with ${out.encoder}.`, 'ok');
      }
    } catch (e) {
      if (why(e) === 'Cancelled.') say('The re-encode was cancelled.', '', `The video is still ${src.name}.`); else say(`The re-encode failed: ${why(e)}`, 'bad', `The video is still ${src.name}.`);
    }
    encoding = null;
  }
  // the editor closed: an encode running stops, and an MP4 not saved into a pack is deleted
  onDestroy(() => { invoke('encode_drop').catch(() => {}); });

  function bean(name, field, value) {
    const e = model.entries.find((x) => x.name === name);
    const r = setBean(model, name, { label: e.bean.label, author: e.bean.author, [field]: value });
    if (r.error) say(r.error, 'bad'); else edit(r.model);
  }
  const rename = (name, stem) => { const r = renameEntry(model, name, stem); if (r.error) say(r.error, 'bad'); else { if (pickedName === name) pickedName = r.model.entries.find((e, i) => e !== model.entries[i])?.name ?? ''; edit(r.model); } };
  const makeBean = () => { const r = beanFromFunscripts(model); if (r.error) say(r.error, 'bad'); else edit(r.model); };

  // ---- Save ----
  /** The Stash write, after the pack's own save: a fresh lookup, the missing names made only when the person ticked it, then
   *  one sceneUpdate with only the fields that change. base -> want: the editor as opened and as saved, so only the edits made
   *  in this session are sent, onto the scene's current values. -> {line said, done: every edit is in Stash now, bad}. */
  async function writeToStash(base, want) {
    const c = scene.client, id = scene.scene.id;
    try {
      meta = await c.sceneMeta(id); // as it is now: an edit made in Stash while the editor was open is kept
      const d0 = stashDiff(meta, base, want, null, keep());
      if (sameInStash(d0)) return { line: 'Stash already has these edits, so nothing was sent to it.', done: true };
      const f = await c.lookup(lookupNames(d0));
      const r = await writeStash(c, id, meta, stashDiff(meta, base, want, f, keep()), f, create);
      meta = await c.sceneMeta(id);
      found = null;
      const left = r.left.length ? ` Left out, since Stash has nothing by that name: ${r.left.join(', ')}.` : '';
      return { line: (r.sent ? 'Stash updated.' : 'Nothing was sent to Stash.') + left, done: !r.left.length };
    } catch (e) { return { line: `Stash was not updated: ${e.message}`, done: false, bad: true }; }
  }
  const wanted = () => ({ tags: model.tags, artist: model.artist.trim(), characters: model.characters });
  const canSave = $derived(!!model && !wrong.length && !aligning && !encoding && !reading && !saving && (typing || (alone ? !!diff && !sameInStash(diff) : changed || !opened.src || !!(toStash && diff && !sameInStash(diff)))));

  // something is being typed: a tag or a file name goes in as its field is left, which Save and leaving do first
  let typing = $state(false);
  const enter = () => { if (root.contains(document.activeElement)) document.activeElement.blur(); typing = false; };
  /** -> whether everything is saved. */
  async function save(dest = model.dest) {
    enter();
    await tick();
    if (!canSave && !(dest !== model.dest && !wrong.length)) return false;
    say('');
    if (alone) {
      saving = { label: 'Writing to Stash', p: null };
      const r = await writeToStash(opened, wanted());
      // what was left out stays an edit, so ticking Create missing and saving again sends it
      if (r.done) { opened = model; past = []; future = []; }
      say(r.line, r.bad ? 'bad' : r.done ? 'ok' : 'warn');
      saving = null;
      return r.done;
    }
    const want = toStash && meta ? wanted() : null, base = opened; // the edits this session, from what was opened
    const safe = model.src === dest ? `${fileName(dest)} is as it was, and the edits are still here.` : 'The edits are still here.';
    let shotsNote = '';
    // a bean Save writes gets the shots of the video it now belongs to: measured first, if the comparison did not
    if (needsShots(model)) {
      const label = 'Measuring the shots of the video, for the beans';
      saving = { label, p: 0, stop: () => ctrl.abort() };
      ctrl = new AbortController();
      try {
        model = { ...model, shots: await scanShots(newBlob ?? oldBlob, { frameMs: frame(model.video.fps), signal: ctrl.signal, onProgress: (p) => (saving = { ...saving, p }) }) };
      } catch (e) {
        if (e.name === 'AbortError') { saving = null; say('Cancelled. Nothing was saved.', '', safe); return false; }
        shotsNote = `The video's shots could not be measured (${e.message}), so the beans are saved without them.`;
      }
    }
    let p, r;
    try { p = plan(model, dest); } catch (e) { say(`Not saved: ${why(e)}`, 'bad', safe); saving = null; return false; }
    // nothing in the page may read the pack while the rename replaces it: EditStage lets go of its videos while saving is
    // set, and a comparison or a strip still being filled is stopped
    ctrl?.abort(); filling?.abort(); dropOld();
    saving = { label: `Saving ${fileName(dest)}`, p: 0, stop: () => invoke('edit_cancel') };
    await tick();
    const { listen } = await import('@tauri-apps/api/event');
    const off = await listen('edit-progress', ({ payload: x }) => (saving = { ...saving, p: x.p, label: x.step === 'check' ? `Checking ${x.name} in the new pack` : `Copying ${x.name}` }));
    try { r = await invoke('edit_save', { plan: p }); } catch (e) {
      const m = why(e), stopped = /^Cancelled/.test(m);
      off();
      saving = null;
      say(m + (want ? ' Stash was not updated either.' : ''), stopped ? '' : 'bad', safe);
      return false;
    }
    off();
    try { await load([r.path]); } catch (e) { problem = `${fileName(r.path)} was saved, but it could not be opened again: ${why(e)}`; saving = null; return true; }
    const said = [`Saved ${fileName(r.path)}.`, ...(r.notes ?? []), shotsNote].filter(Boolean).join(' ');
    // a Stash failure leaves the saved pack as it is; both are said
    if (want) { saving = { label: 'Writing to Stash', p: null }; const s = await writeToStash(base, want); say(`${said} ${s.line}`, s.bad ? 'bad' : s.done ? 'ok' : 'warn'); } else say(said, 'ok');
    saving = null;
    return true;
  }
  async function saveAs() {
    const d = await invoke('edit_save_as', { path: model.dest }).catch((e) => { say(why(e), 'bad'); return null; });
    if (d) save(d);
  }

  // ---- leaving ----
  /** Leave the editor, then run then(). With unsaved changes it asks first, in a dialog only its buttons answer; called
   *  while the dialog is up (Esc), it takes the dialog away and stays. */
  export function leave(then = () => {}, label = 'Leave without saving') {
    if (saving) return;
    if (leaving) { leaving = null; return; }
    enter();
    if (changed || encoding) { leaving = { then, label }; return; }
    go(then);
  }
  function go(then) {
    leaving = null;
    ctrl?.abort();
    onclose();
    then();
  }
  async function saveAndGo() { const { then } = leaving; leaving = null; if (await save()) go(then); }
  const modal = (el) => { const was = document.activeElement; el.showModal(); return { destroy: () => was?.focus?.() }; };
  // closing the window with unsaved changes asks too: Rust holds the close while the page says there are some
  const unsaved = $derived(changed || typing || !!encoding);
  $effect(() => { invoke('edit_unsaved', { unsaved, close: false }).catch(() => {}); });
  let unlisten = null;
  import('@tauri-apps/api/event').then(({ listen }) => listen('close-asked', () => { leaving = null; leave(() => invoke('edit_unsaved', { unsaved: false, close: true }), 'Close without saving'); })).then((u) => (unlisten = u)).catch(() => {});
  onDestroy(() => { unlisten?.(); ctrl?.abort(); filling?.abort(); dropOld(); invoke('edit_unsaved', { unsaved: false, close: false }).catch(() => {}); });

  // ---- the picture and the tracks ----
  let t = $state(0), pull = $state(0), pickedName = $state(''), dragging = $state(0);
  $effect(() => { if (t > dur) t = dur; }); // a shorter video
  const url = $derived.by(() => { const b = newBlob ?? oldBlob; return b ? mediaUrl(b) : ''; }), oldUrl = $derived(newBlob && oldBlob ? mediaUrl(oldBlob) : '');
  $effect(() => { const a = url; return () => freeUrl(a); });
  $effect(() => { const a = oldUrl; return () => freeUrl(a); });
  const oldMs = $derived(map?.old?.durationMs ?? model?.oldVideo?.durationMs ?? 0);
  const dur = $derived(model?.video?.durationMs || Math.max(1, ...scripts.map((e) => motionOf(e)?.dur ?? 0)));
  const off = $derived((map?.offsetMs ?? 0) + pull), sc = $derived(map?.scale ?? 1);
  const place = $derived(map?.apply ? { off, scale: sc } : { off: 0, scale: 1 }); // where the scripts play in the new video
  const first = $derived(scripts.find((e) => !e.error)), playing = $derived(scripts.find((e) => e.name === pickedName && !e.error) ?? first);
  const motion = $derived.by(() => { const m = playing && motionOf(playing); return m ? { name: playing.bean?.label ?? playing.name, pts: ptsOf(m), ...place } : null; });
  const made = new WeakMap(), ptsOf = (m) => { if (!made.has(m)) made.set(m, m.K.map(([a, v]) => [a, v / 1000])); return made.get(m); };
  const facts = (v) => (v ? [v.width && `${v.width}x${v.height}`, v.fps ? `${+(v.fps[0] / v.fps[1]).toFixed(3)} fps` : 'frame rate unknown', v.size && bytes(v.size)].filter(Boolean).join(' · ') : '');
  const WORD = { ...MATCH, perceptual: 'match by shots' };
  const rows = $derived(scripts.map((e) => {
    const m = e.bean && matches.find((x) => x.name === e.name), byShot = m?.shot && map?.apply && !map.same, s = byShot ? m.shot : m?.report;
    if (!s) return { e, ...place };
    const hand = byShot && !s.match; // moved by an offset set by hand, which Save makes the bean's own
    return { e, ...place, match: s.match, badge: hand ? 'moved by hand' : WORD[s.match], why: byShot ? `Covers ${Math.round(s.coverage * 100)}% of the new video. Save gives the bean its fingerprint` : m.report.text };
  }));
  const unfit = $derived(!!newBlob && !!map && !map.apply && rows.some((r) => r.e.bean) && rows.every((r) => !r.e.bean || r.match === null));
  const setOffset = (ms) => edit(setMap(model, { ...map, offsetMs: Math.round(ms) }), 'offset');

  // The player's keys that make sense here, as Settings has them; Ctrl+Z, Ctrl+Y and Ctrl+S everywhere but Ctrl+Z in a field
  function onkey(e) {
    if (!model || leaving || saving || e.defaultPrevented || document.querySelector('dialog[open]')) return;
    const typing = e.target.closest?.('input:not([type=checkbox], [type=range]), textarea, select'), mod = e.ctrlKey || e.metaKey, k = e.key?.toLowerCase();
    if (mod && k === 's') { e.preventDefault(); if (e.shiftKey && !alone) saveAs(); else save(); return; }
    if (e.key === 'Escape' && typing) { e.preventDefault(); e.stopPropagation(); typing.blur(); return; }
    if (typing || e.altKey) return;
    if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
    if (mod && k === 'z') { e.preventDefault(); undo(); return; }
    if (e.target.closest?.('button') && e.key === ' ') return;
    const act = { play: () => stage?.toggle(), back: () => stage?.seek(t - 5000), fwd: () => stage?.seek(t + 5000), back1: () => stage?.seek(t - 1000), fwd1: () => stage?.seek(t + 1000), frameBack: () => stage?.step(-1), frame: () => stage?.step(1),
      earlier: () => map && setOffset(map.offsetMs - 10), later: () => map && setOffset(map.offsetMs + 10) }[keymap?.get(keyName(e))];
    if (act) { e.preventDefault(); act(); }
  }
  // the title is a heading that can be typed in: as wide as it is, on as many lines as it takes
  const oneLine = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } };
</script>

<svelte:window onkeydown={onkey} />

<section class="edit" class:dropping={dragging > 0 && !alone} data-testid="edit" bind:this={root} role="presentation"
  oninput={(e) => { if (e.target.matches('[type=text]')) typing = true; }} onfocusout={() => (typing = false)}
  ondragenter={() => dragging++} ondragleave={() => (dragging = Math.max(0, dragging - 1))} ondrop={drop}>
  <header>
    <button class="icon" title="Back to the library (Esc)" aria-label="Back to the library" disabled={!!saving} onclick={() => leave()} data-testid="edit-close"><Glyph name="back" size={27} /></button>
    <h1 data-testid="edit-head">{!model ? target.title : alone ? 'Stash scene' : model.mode === 'pack' ? file : `New pack from ${video ? fileName(video.path) : target.title}`}</h1>
    {#if model}
      <span class="two">
        <button class="icon" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!past.length || !!saving} onclick={undo} data-testid="edit-undo"><Glyph name="undo" /></button>
        <button class="icon" title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!future.length || !!saving} onclick={redo} data-testid="edit-redo"><Glyph name="redo" /></button>
      </span>
    {/if}
    <span class="tools">{@render tools?.()}</span>
  </header>

  {#if problem}
    <div class="lost0" role="alert" data-testid="edit-lost"><h2>{target.title} cannot be edited</h2><p>{problem}</p><button onclick={onclose}>Back to the library</button></div>
  {:else if !model}
    <p class="lost0 dim">Reading {target.title}…</p>
  {:else}
    <div class="page" inert={!!saving} class:alone>
      <div class="top1">
        <EditStage bind:this={stage} bind:t url={url} {oldUrl} image={alone ? scene.image : ''} name={video?.name ?? ''} {off} scale={sc} {dur} oldDur={oldMs} fps={model.video?.fps} {motion} still={!!saving} bar={stageBar} />
        <div class="about">
          {#if alone}<h2 class="big">{model.title}</h2>
          {:else}
            <textarea class="big" rows="1" maxlength={TITLE_MAX * 2} placeholder={shown} aria-label="Title" aria-invalid={!!titleProblem(model.title.trim())} title="Title on the library card and in the player, {TITLE_MAX} characters at most. Without one the video's name is shown" value={model.title}
              oninput={(e) => edit(setTitle(model, e.currentTarget.value.replace(/\s*\n\s*/g, ' ')), 'title')} onblur={() => (run = '')} onkeydown={oneLine} data-testid="edit-title"></textarea>
            {#if titleProblem(model.title.trim())}<p class="bad" role="alert" data-testid="edit-title-error">{titleProblem(model.title.trim())}</p>{/if}
          {/if}
          <div class="rows">
            <span>{alone ? 'Studio' : 'Artist'}</span>
            <Names one id="edit-artist" label={alone ? 'Studio' : 'Artist'} what="artist" tip="Who made the video: an animator or a studio" value={model.artist} names={known.artist} onchange={detail('artist')} problem={artistProblem(model.artist.trim())} />
            <span>{alone ? 'Performers' : 'Characters'}</span>
            <Names id="edit-characters" label={alone ? 'Performers' : 'Characters'} what="character" tip="Who is in it" value={model.characters} names={known.characters} onchange={detail('characters')} problem={chipsProblem(model.characters, 'character')} />
            <span>Tags</span>
            <Names id="edit-tags" label="Tags" what="tag" tip="Enter or a comma adds one" value={model.tags} names={known.tags} onchange={detail('tags')} problem={chipsProblem(model.tags)} />
          </div>
          {#if scene}<EditStash {scene} {alone} bind:on={toStash} bind:create {diff} note={stashNote} />{/if}
        </div>
        {#if !alone && (reading || encoding || aligning || map || (encodeFrom && encInfo))}<div class="now0">
        {#if reading}<div class="note0"><Progress label="Reading {reading}" /></div>
        {:else if encoding}<div class="note0"><Progress label="Re-encoding {encodeFrom?.name} with {encInfo?.encoder}" p={encoding.p} detail={encoding.speed ? `${encoding.speed}x real time` : ''} leftMs={encoding.leftMs} oncancel={() => invoke('encode_cancel')} data-testid="edit-encoding" /></div>
        {:else if encodeFrom && encInfo}
          <div class="note0 warn0" data-testid="edit-encode-offer">
            <p>The frame rate of a {encodeFrom.name.split('.').pop().toLowerCase()} can't be read, so the scripts can't be matched to it or moved onto it.{!encInfo.ffmpeg ? ' Re-encoding it needs ffmpeg on the PATH.' : !encInfo.encoder ? ' ffmpeg has no AV1 or HEVC encoder that works on this PC to re-encode it.' : ''}</p>
            {#if encInfo.encoder}<button onclick={encode} disabled={!!aligning} data-testid="edit-encode"
              title="Encode an MP4 copy with {encInfo.encoder}{encInfo.encoder === 'libsvtav1' ? ', in software on the CPU,' : ''} at the same size and frame times. {encodeFrom.name} is not changed">Re-encode to MP4 ({encInfo.codec})</button>{/if}
          </div>
        {/if}
        {#if aligning}<div class="note0"><Progress label="Finding where the shots of the old video are in the new one" p={aligning.p} oncancel={stopAlign} data-testid="edit-aligning" /></div>
        {:else if map}<EditSwap map={pull ? { ...map, offsetMs: off } : map} {oldMs} newMs={dur} frameMs={frame(model.video.fps)} dropped={moves.list} scripts={scripts.length} onmap={(m, key) => edit(setMap(model, m), key)} onkeep={() => edit(keepVideo(model, opened))} onagain={() => (model = setMap(model, null))} keepText="Put {opened.entries.find((e) => e.role === 'video')?.name ?? 'the old video'} back; the scripts are as they were" />{/if}
        </div>{/if}
      </div>

      {#if !alone}
        <EditTracks {t} {dur} oldDur={oldMs} film={newBlob ?? oldBlob ? filmFor(newBlob ?? oldBlob) : null} was={!newBlob ? null : oldBlob ? filmFor(oldBlob) : map?.old ? { frames: [] } : null} {ver} {map} bind:pull {rows} others={model.entries.filter((e) => !e.kind && e.role !== 'video')}
          picked={playing?.name} facts={facts(model.video)} oldFacts={facts(model.oldVideo)} scenes={!!video} {head}
          onseek={(ms) => (stage ? stage.seek(ms) : (t = ms))} onpull={setOffset} onpick={(n) => (pickedName = n)} onname={rename} onbean={bean} onmove={(n, i) => edit(moveEntry(model, n, i), `move ${n}`)} onremove={(n) => edit(removeEntry(model, n))} onreplace={replace} />
      {/if}
    </div>

    <footer>
      {#if saving}<Progress label={saving.label} p={saving.p} oncancel={saving.stop} data-testid="edit-saving" />
      {:else}
        <div class="state">
          {#if note}<p class="says0 {note.kind}" role={note.kind === 'bad' ? 'alert' : 'status'} data-testid="edit-note">{note.text}{#if note.safe}{' '}<span class="dim">{note.safe}</span>{/if}</p>{/if}
          {#if wrong.length}<ul class="warn" data-testid="edit-problems">{#each wrong as w}<li>{w}</li>{/each}</ul>
          {:else if list.length}<ul class="list" aria-label="Unsaved changes" data-testid="edit-dirty">{#each list as l}<li title={l}>{l}</li>{/each}{#if unfit}<li class="unfit">No bean matches the new video</li>{/if}</ul>
          {:else if !note}<p class="dim">{alone ? 'Only the tags, studio and performers can be edited here.' : 'No changes'}</p>{/if}
        </div>
        <span class="two">
          {#if !alone}<button disabled={wrong.length > 0 || !!aligning || !!encoding || !!reading} onclick={saveAs} title="Write the pack to another file (Ctrl+Shift+S)" data-testid="edit-save-as">Save as…</button>{/if}
          <button class="go" disabled={!canSave} onclick={() => save()} data-testid="edit-save"
            title={alone ? 'Write the edits to the scene in Stash. No file is written' : model.mode === 'pack' ? `Write the new pack beside ${file}, check it, then put it in its place (Ctrl+S). There is no backup copy` : `Write ${file} beside the video (Ctrl+S). A file that is there already is not replaced`}>Save</button>
        </span>
      {/if}
    </footer>
  {/if}

  {#if leaving}
    <dialog use:modal oncancel={(e) => { e.preventDefault(); leaving = null; }} onkeydown={(e) => e.key === 'Escape' && e.stopPropagation()} aria-labelledby="edit-ask" data-testid="edit-ask">
      <h2 id="edit-ask">{changed ? `${count(list.length, 'change')} not saved` : 'The re-encode is not finished'}</h2>
      <ul>{#each list as l}<li>{l}</li>{/each}{#if encoding}<li>The re-encode stops and its MP4 is deleted</li>{/if}</ul>
      <div class="two">
        <!-- svelte-ignore a11y_autofocus -->
        <button onclick={() => (leaving = null)} autofocus data-testid="edit-stay">Stay</button>
        <button class="stop" onclick={() => go(leaving.then)} data-testid="edit-discard">{leaving.label}</button>
        {#if canSave}<button class="go" onclick={saveAndGo} data-testid="edit-save-go">Save, then {leaving.label.startsWith('Close') ? 'close' : 'leave'}</button>{/if}
      </div>
    </dialog>
  {/if}
</section>

{#snippet stageBar()}
  {#if model.mode === 'pack'}<button class="swapb" onclick={link} disabled={!!aligning || !!encoding || !!reading} title="Put another file in place of the video. The scripts can be moved to fit it" data-testid="edit-link">{video ? 'Swap video…' : 'Add a video…'}</button>{/if}
{/snippet}
{#snippet head()}
  <div class="head1">
    <h2>Scripts <b>{scripts.length}</b></h2>
    {#if !scripts.some((e) => e.bean) && scripts.length}<button onclick={makeBean} title="Make one bean from the funscripts, a channel per axis, with the video's fingerprint" data-testid="edit-makebean">Make a bean from them</button>{/if}
    <button onclick={addFiles} title="Add .bean and .funscript files, or drop them here. One with a name the pack has replaces it" data-testid="edit-add">Add files…</button>
  </div>
{/snippet}

<style>
  .edit { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
  .dropping { outline: 2px dashed var(--highlight); outline-offset: -.5rem; }
  header { display: flex; align-items: center; gap: .6rem; padding: .7rem 16px .6rem 8px; }
  h1 { flex: 1; min-width: 0; font-size: 1.05rem; font-weight: 500; color: var(--tx-hi); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .two { display: flex; gap: .4rem; }
  .tools { display: flex; flex-wrap: wrap; gap: .5rem; }
  .page { flex: 1; min-height: 0; overflow-y: auto; padding: 0 16px 1.2rem; display: flex; flex-direction: column; gap: 1rem; transition: opacity .12s; }
  .page[inert] { opacity: .55; }
  .top1 { display: grid; grid-template: auto 1fr / minmax(0, 1fr) clamp(20rem, 32vw, 34rem); gap: 1.1rem 1.6rem; align-items: start; }
  .top1 > :global(.stage0) { grid-row: 1 / 3; align-self: stretch; display: flex; flex-direction: column; }
  .now0 { display: grid; gap: .6rem; min-width: 0; container-type: inline-size; }
  .about { display: grid; gap: 1rem; min-width: 0; }
  .big { display: block; width: 100%; margin: 0; padding: 0 0 .25rem; border: 0; border-bottom: 1px solid transparent; background: none; resize: none; overflow: hidden; field-sizing: content; overflow-wrap: anywhere; font: 800 expanded clamp(1.3rem, 2vw, 1.9rem)/1.2 Archivo, 'Arial Black', sans-serif; letter-spacing: -.01em; color: var(--tx-hi); }
  textarea.big:hover { border-color: var(--line-4); }
  textarea.big:focus { outline: none; border-color: var(--highlight); }
  textarea.big[aria-invalid=true] { border-color: var(--bad); }
  .big::placeholder { color: var(--tx-ghost); }
  .rows { display: grid; grid-template-columns: 5.6rem minmax(0, 1fr); gap: .5rem .4rem; }
  .rows > span { color: var(--tx-mut); font-size: .9rem; line-height: 2.2rem; }
  .swapb { margin-left: auto; }
  .note0 { padding: .7rem 1rem; background: var(--bg-card); }
  .warn0 { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .6rem 1.5rem; box-shadow: inset 4px 0 var(--warn); color: var(--tx-hi); }
  .warn0 p { flex: 1 1 24rem; }
  .head1 { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; padding: 1rem 0 .5rem; }
  .head1 h2 { margin-right: auto; font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); }
  .head1 b { font-weight: 500; color: var(--tx-hi); }
  footer { display: flex; align-items: center; gap: .6rem 1.5rem; min-height: 3.9rem; padding: .6rem 16px; border-top: 1px solid var(--line-2); background: var(--bg); }
  footer > :global(.prog) { flex: 1; }
  footer .go { min-width: 7rem; }
  .state { flex: 1; min-width: 0; display: grid; gap: .3rem; max-height: 6.5rem; overflow-y: auto; }
  .says0 { color: var(--tx-hi); overflow-wrap: anywhere; }
  .says0.ok::before { content: '\2713\00a0'; color: var(--reality); }
  .says0.ok, .says0.warn, .says0.bad { color: var(--tx-hi); }
  .says0.warn::before, .says0.bad::before { content: ''; display: inline-block; width: .55rem; height: .55rem; margin-right: .5rem; background: var(--warn); }
  .says0.bad::before { background: var(--bad); }
  footer ul { display: flex; flex-wrap: wrap; gap: .3rem; margin: 0; padding: 0; list-style: none; }
  .list li { max-width: 26rem; padding: .2rem .55rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: var(--bg-card); box-shadow: inset 2px 0 var(--highlight); font-size: .85rem; color: var(--tx-hi); }
  .list .unfit { box-shadow: inset 2px 0 var(--warn); color: var(--warn); }
  ul.warn { gap: .2rem 1.2rem; }
  .lost0 { margin: auto; display: grid; justify-items: center; gap: .9rem; padding: 2rem; text-align: center; }
  .lost0 h2 { font-size: 1.3rem; font-weight: 500; color: var(--tx-hi); overflow-wrap: anywhere; }
  .alone .top1 { max-width: 100rem; }
  .alone :global(.film0) { height: auto; aspect-ratio: 16 / 9; max-height: 74vh; }
  dialog { width: min(34rem, calc(100vw - 2rem)); padding: 1.4rem 1.5rem; color: var(--tx); background: var(--bg-raised); border: 1px solid var(--line-3); }
  dialog::backdrop { background: rgb(0 0 0 / .55); }
  dialog h2 { font-size: 1.25rem; font-weight: 500; color: var(--tx-hi); }
  dialog ul { max-height: 40vh; overflow-y: auto; margin: .7rem 0 1.3rem; padding: 0; list-style: none; line-height: 1.7; overflow-wrap: anywhere; }
  dialog .two { flex-wrap: wrap; justify-content: flex-end; }
  @media (max-width: 1150px) { .top1 { grid-template: auto auto / minmax(0, 1fr) minmax(17rem, 38%); gap: .6rem 1rem; } .top1 > :global(.stage0) { grid-row: 1; } .now0 { grid-column: 1 / -1; } }
  @media (max-width: 700px) {
    .top1 { grid-template: none / minmax(0, 1fr); gap: .6rem; }
    .top1 > :global(.stage0) { grid-row: auto; }
    header { flex-wrap: wrap; } .tools { order: 1; width: 100%; padding-left: 8px; }
    footer { flex-wrap: wrap; } .state { flex: 1 1 100%; max-height: 3.6rem; } footer .two { flex: 1; } footer .two button { flex: 1; }
  }
</style>
