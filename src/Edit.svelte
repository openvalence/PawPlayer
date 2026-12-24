<script>
  // The pack editor (desktop only): a pack's title, tags, artist and characters, its video, its beans and funscripts; or
  // Make a pack from a video with its beans and funscripts beside it; or a Stash scene's tags, studio and performers alone.
  // A pack that is the same video as a Stash scene can write its tags to that scene too, when he ticks it for that save. The model is lib/edit.js; linking a video measures where the scripts land in it
  // (lib/align.js); a webm or mkv can be re-encoded to MP4 first (src-tauri/src/encode.rs); Save is Rust's
  // (src-tauri/src/edit.rs). Nothing is written until Save.
  import { onDestroy, tick, untrack } from 'svelte';
  import { readPack, videoFacts, sha256 } from './lib/load.js';
  import { probeMp4 } from './lib/mp4.js';
  import { openVideo, alignVideos, scanShots } from './lib/align.js';
  import { fromPack, fromLoose, setTitle, addScripts, removeEntry, setBean, linkVideo, setMap, moved, beanMatches, beanFromFunscripts, problems, dirty, plan, needsShots, titleProblem, TITLE_MAX,
    fromStash, setDetail, addChip, artistProblem, chipsProblem, encodeSource, useEncoded, sameMap, reencode } from './lib/edit.js';
  import { stashDiff, sameInStash, writeStash, lookupNames, writeBackDefault, PAW_TAG } from './lib/stash.js';
  import { filesAt } from './lib/desktop.js';
  import { mediaUrl, freeUrl, release } from './lib/file.js';
  import { clock } from './lib/play.js';
  import { bytes, fpsText } from './lib/fmt.js';

  // target: {paths, title, stash} of what is edited: stash is the library's Stash item, the scene itself when there are no
  // paths. onclose() when he leaves
  let { target, onclose } = $props();

  const invoke = (...a) => import('@tauri-apps/api/core').then((m) => m.invoke(...a));
  let model = $state.raw(null), opened = $state.raw(null);
  let problem = $state(''), note = $state('');
  let oldBlob = null, newBlob = $state.raw(null);
  // asking: the unsaved-changes prompt, {label, then}: then() runs after Leave without saving
  let aligning = $state(null), saving = $state(null), asking = $state(null);
  let ctrl = null;

  const fileName = (p) => p.split(/[\\/]/).pop();
  const changed = $derived(model && opened ? dirty(model, opened) : false);
  const why = $derived(model ? problems(model) : []);
  const matches = $derived(model ? beanMatches(model) : []);
  const moves = $derived(model ? moved(model) : { list: [] });
  const map = $derived(model?.map);
  const beans = $derived(model?.entries.filter((e) => e.kind === 'bean') ?? []);
  const scripts = $derived(model?.entries.filter((e) => e.kind === 'funscript') ?? []);
  const others = $derived(model?.entries.filter((e) => !e.kind && e.role !== 'video') ?? []);
  const video = $derived(model?.entries.find((e) => e.role === 'video'));
  const titleBad = $derived(model ? titleProblem(model.title.trim()) : '');
  const artistBad = $derived(model ? artistProblem(model.artist.trim()) : '');
  // a tag or character typed and refused, with why; the text stays in its field
  let chipBad = $state({ tags: '', characters: '' });
  const what = { tags: 'tag', characters: 'character' };
  function addTyped(key, el, text = el.value) {
    let list = model[key], error = '';
    const parts = text.split(',');
    for (const t of parts) ({ list, error } = error ? { list, error } : addChip(list, t, what[key]));
    if (list !== model[key]) model = setDetail(model, key, list);
    chipBad[key] = error;
    if (!error) el.value = '';
  }
  function chipKey(e, key) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTyped(key, e.currentTarget); }
    else if (e.key === 'Backspace' && !e.currentTarget.value && model[key].length) model = setDetail(model, key, model[key].slice(0, -1));
  }
  // a paste with commas in it adds each part but the last, which stays to be typed on
  function chipInput(e, key) {
    const el = e.currentTarget, v = el.value, at = v.lastIndexOf(',');
    if (at < 0) return;
    addTyped(key, el, v.slice(0, at));
    if (!chipBad[key]) el.value = v.slice(at + 1);
  }
  // the shots a bean carries of the old video: the comparison starts from them, and needs no old video then
  const beanShots = () => model.entries.find((e) => e.bean?.fingerprint.shots)?.bean.fingerprint;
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
  const missing = $derived(diff ? [...diff.missing.tags.map((n) => `tag ${n}`), ...(diff.missing.studio ? [`studio ${diff.missing.studio}`] : []), ...diff.missing.performers.map((n) => `performer ${n}`)] : []);
  // the names a write would add are looked up 0.3 s after the last change, so the list of what Stash lacks is there before Save
  $effect(() => {
    const names = diff && lookupNames(diff);
    if (!names) return;
    const id = setTimeout(() => scene.client.lookup(names).then((f) => (found = f), (e) => (stashNote = `Stash could not be asked for the names: ${e.message}`)), 300);
    return () => clearTimeout(id);
  });
  async function readMeta() {
    if (!scene) return;
    try { meta = await scene.client.sceneMeta(scene.scene.id); } catch (e) { stashNote = `Stash could not be read: ${e.message}`; }
  }

  async function load(paths) {
    problem = ''; model = null; opened = null; oldBlob = null; newBlob = null;
    try {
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
      if (pack) {
        const r = await readPack(pack.file);
        const texts = new Map();
        for (const f of r.files) if (/\.(bean|funscript)$/i.test(f.name)) texts.set(f.name, await r.entries.get(f.name).text());
        const vf = r.files.find((f) => f.role === 'video');
        let facts = null;
        if (vf) {
          oldBlob = r.entries.get(vf.name);
          const probe = await probeMp4(oldBlob).catch(() => null);
          facts = { ...videoFacts({ blob: oldBlob, probe, manifest: r.manifest.video, sha256: vf.sha256 }, null), width: r.manifest.video?.width ?? null, height: r.manifest.video?.height ?? null };
        }
        model = fromPack(pack.path, r, texts, facts);
      } else {
        const v = all.find((x) => /\.(mp4|m4v|mov|webm|mkv)$/i.test(x.file.name));
        if (!v) throw new Error('There is no pack or video to edit.');
        oldBlob = v.file;
        const rest = await Promise.all(all.filter((x) => x !== v).map(async (x) => ({ name: x.file.name, path: x.path, text: await x.file.text() })));
        model = fromLoose({ name: v.file.name, path: v.path, size: v.file.size }, await mediaFacts(v.file), rest);
      }
      opened = model;
    } catch (e) { problem = `It could not be opened for editing: ${e.message ?? e}`; }
  }
  untrack(() => load(target.paths));
  toStash = writeBackDefault.get();
  if (untrack(() => target.paths)) readMeta(); // a scene alone reads it in load

  async function pick(kind) {
    note = '';
    try {
      const paths = await invoke('edit_pick', { kind });
      if (!paths.length) return [];
      const got = await filesAt(paths);
      return got.files.map((f, i) => ({ file: f, path: got.paths?.[i] ?? paths[i] }));
    } catch (e) { note = String(e?.message ?? e); return []; }
  }
  async function addFiles() {
    const got = await pick('scripts');
    if (!got.length) return;
    const r = addScripts(model, await Promise.all(got.map(async (x) => ({ name: x.file.name, path: x.path, text: await x.file.text() }))));
    model = r.model;
    note = r.refused.join(' ');
  }
  async function link() {
    const [x] = await pick('video');
    if (!x) return;
    try {
      const facts = await mediaFacts(x.file);
      model = linkVideo(model, { name: x.file.name, path: x.path, size: x.file.size }, facts);
      newBlob = x.file;
      if (oldBlob || beanShots()) align();
    } catch (e) { note = `${x.file.name} cannot be linked: ${e.message}.`; }
  }
  /** same: the new video is an MP4 made from the opened one, so the scripts go onto it at offset 0 and scale 1, and the
   *  alignment only confirms that (edit.js sameMap). */
  async function align(same = false) {
    ctrl = new AbortController();
    aligning = { p: 0 };
    try {
      const fp = beanShots();
      const r = await alignVideos(fp ? { shots: fp.shots, durationMs: fp.durationMs } : oldBlob, newBlob, { onProgress: (p) => (aligning = { p }), signal: ctrl.signal, frameMs: frame(model.video.fps), oldFrameMs: frame(model.oldVideo?.fps) });
      // Move is ticked for a perceptual match: matchBean's confidence counts the cuts and whether the shots look alike
      model = setMap({ ...model, shots: r.new.shots }, same ? sameMap(r) : { ...r, found: r.confidence > 0 ? r.offsetMs : null, apply: r.match === 'perceptual' });
    } catch (e) {
      model = setMap(model, same ? sameMap(null) : { offsetMs: 0, scale: 1, found: null, confidence: 0, apply: false });
      if (e.name !== 'AbortError') note = `The new video could not be compared with the old one: ${e.message}`;
    }
    aligning = null;
  }

  // ---- re-encoding a webm or mkv to MP4 (src-tauri/src/encode.rs), so its frame rate can be read and the beans matched ----
  const encodeFrom = $derived(model ? encodeSource(model) : null);
  // encode_info: {ffmpeg, encoder, codec}, asked once the video is a webm or mkv; Rust tests the encoders once a session
  let encInfo = $state.raw(null), encoding = $state(null);
  $effect(() => { if (encodeFrom && !encInfo) invoke('encode_info').then((r) => (encInfo = r), (e) => (encInfo = { ffmpeg: false, error: String(e) })); });
  async function encode() {
    const src = encodeFrom;
    note = '';
    encoding = { p: 0, speed: 0, leftMs: null };
    try {
      const out = await reencode(src, { call: invoke, on: (...a) => import('@tauri-apps/api/event').then((m) => m.listen(...a)), onProgress: (x) => (encoding = x) });
      const got = await filesAt([out.path]);
      const file = got.files[0];
      const r = useEncoded(model, { path: out.path, size: file.size, encoder: out.encoder }, await mediaFacts(file));
      model = r.model;
      newBlob = file;
      encoding = null;
      note = `${src.name} was re-encoded to ${r.model.video.name} with ${out.encoder}.`;
      if (oldBlob || beanShots()) await align(r.same);
      else if (r.same) model = setMap(model, sameMap(null));
    } catch (e) {
      const m = String(e?.message ?? e);
      note = m === 'Cancelled.' ? `The re-encode was cancelled. The video is still ${src.name}.` : `The re-encode failed: ${m} The video is still ${src.name}.`;
    }
    encoding = null;
  }
  // the editor closed: an encode running stops, and an MP4 not saved into a pack is deleted
  onDestroy(() => { invoke('encode_drop').catch(() => {}); });
  function bean(name, field, value) {
    const e = model.entries.find((x) => x.name === name);
    const r = setBean(model, name, { label: e.bean.label, author: e.bean.author, [field]: value });
    model = r.model;
    note = r.error ?? '';
  }
  function makeBean() {
    const r = beanFromFunscripts(model);
    model = r.model;
    note = r.error ?? '';
  }

  // ---- Save ----
  /** The Stash write, after the pack's own save: a fresh lookup, the missing names made only when he ticked it, then one
   *  sceneUpdate with only the fields that change. base -> want: the editor as opened and as saved, so only the edits made
   *  in this session are sent, onto the scene's current values. -> {line said, done: every edit is in Stash now}. */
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
    } catch (e) { return { line: `Stash was not updated: ${e.message}`, done: false }; }
  }
  const wanted = () => ({ tags: model.tags, artist: model.artist.trim(), characters: model.characters });

  async function save(dest = model.dest) {
    note = '';
    if (model.mode === 'stash') {
      saving = { p: 0 };
      const want = wanted();
      const r = await writeToStash(opened, want);
      note = r.line;
      // what was left out stays an edit, so ticking Create missing and saving again sends it
      if (r.done) opened = model;
      saving = null;
      return;
    }
    const want = toStash && meta ? wanted() : null, base = opened; // the edits this session, from what was opened
    let shotsNote = '';
    // a bean Save writes gets the shots of the video it now belongs to: measured first, if the comparison did not
    if (needsShots(model)) {
      saving = { p: 0 };
      ctrl = new AbortController();
      try {
        model = { ...model, shots: await scanShots(newBlob ?? oldBlob, { frameMs: frame(model.video.fps), signal: ctrl.signal, onProgress: (p) => (saving = { p: p / 2 }) }) };
      } catch (e) {
        if (e.name === 'AbortError') { saving = null; return; }
        shotsNote = `The video's shots could not be measured (${e.message}), so the beans are saved without them.`;
      }
    }
    let p;
    try { p = plan(model, dest); } catch (e) { note = e.message; saving = null; return; }
    saving = { p: 0 };
    // nothing in the page may read the pack while the rename replaces it: the preview's videos are released (release
    // below) and a comparison still running is stopped
    ctrl?.abort();
    pvOpen = false;
    await tick();
    const { listen } = await import('@tauri-apps/api/event');
    const off = await listen('edit-progress', (e) => (saving = { p: e.payload }));
    try {
      const r = await invoke('edit_save', { plan: p });
      await load([r.path]);
      note = [`Saved ${fileName(r.path)}.`, ...(r.notes ?? []), shotsNote].filter(Boolean).join(' ');
      // a Stash failure leaves the saved pack as it is; both are said
      if (want) note += ` ${(await writeToStash(base, want)).line}`;
    } catch (e) { note = String(e?.message ?? e) + (want ? ' Stash was not updated either.' : ''); }
    off();
    saving = null;
  }
  async function saveAs() {
    const d = await invoke('edit_save_as', { path: model.dest }).catch((e) => { note = String(e); return null; });
    if (d) save(d);
  }
  const cancel = () => { ctrl?.abort(); if (saving) invoke('edit_cancel'); };

  /** Leave the editor, then run then(). With unsaved changes it asks first, in a prompt only its buttons answer; called
   *  while the prompt is up (Esc), it dismisses the prompt and stays. */
  export function leave(then = () => {}, label = 'Leave without saving') {
    if (saving) return;
    if (asking) { asking = null; return; }
    if (changed) { asking = { then, label }; return; }
    go(then);
  }
  function go(then) {
    asking = null;
    ctrl?.abort();
    onclose();
    then();
  }
  // closing the window with unsaved changes asks too: Rust holds the close while the page says there are some
  $effect(() => { if (model) invoke('edit_unsaved', { unsaved: changed, close: false }).catch(() => {}); });
  let unlisten = null;
  import('@tauri-apps/api/event').then(({ listen }) => listen('close-asked', () => leave(() => invoke('edit_unsaved', { unsaved: false, close: true }), 'Close without saving'))).then((u) => (unlisten = u)).catch(() => {});
  onDestroy(() => { unlisten?.(); invoke('edit_unsaved', { unsaved: false, close: false }).catch(() => {}); });
  // ---- the preview: both videos at one moment, the new one at the old time plus the offset ----
  let pt = $state(0), oldEl = $state(null), newEl = $state(null), pvOpen = $state(false);
  const oldUrl = $derived(pvOpen && oldBlob ? mediaUrl(oldBlob) : '');
  const newUrl = $derived(pvOpen && newBlob ? mediaUrl(newBlob) : '');
  $effect(() => { const a = oldUrl, b = newUrl; return () => { freeUrl(a); freeUrl(b); }; });
  $effect(() => {
    const off = map?.offsetMs ?? 0, sc = map?.scale ?? 1;
    if (oldEl) oldEl.currentTime = pt / 1000;
    if (newEl) newEl.currentTime = Math.max(0, pt * sc + off) / 1000;
  });
  onDestroy(() => ctrl?.abort());

  // ---- the strip: the old timeline placed on the new one by the mapping; what falls outside the new video is dropped ----
  const span = $derived.by(() => {
    const oldMs = map?.old?.durationMs ?? model.oldVideo?.durationMs;
    if (!map || !oldMs) return null;
    const off = map.offsetMs || 0, od = oldMs * (map.scale ?? 1), nd = model.video.durationMs;
    const lo = Math.min(0, off), hi = Math.max(nd, od + off), w = hi - lo || 1, pc = (t) => ((t - lo) / w) * 100;
    return { old: [pc(off), pc(off + od)], nw: [pc(0), pc(nd)], cutL: off < 0 ? [pc(off), pc(0)] : null, cutR: od + off > nd ? [pc(nd), pc(od + off)] : null, lo, hi };
  });
  const matchWord = { exact: 'exact match', coarse: 'coarse match', perceptual: 'matched by shots', null: 'no match' };
  const facts = (v) => v && [v.durationMs ? clock(v.durationMs) : null, v.fps ? fpsText(v.fps) : 'frame rate unknown', v.width ? `${v.width}x${v.height}` : null, v.size ? bytes(v.size) : null].filter(Boolean).join(' · ');
</script>

<section class="edit" data-testid="edit">
  {#if problem}
    <p class="bad">{problem}</p>
    <button onclick={onclose}>Back to the library</button>
  {:else if !model}
    <p class="empty">Reading {target.title}…</p>
  {:else}
    <header class="ehead">
      <h2>{model.mode === 'stash' ? `Edit the tags of ${model.title} in Stash` : model.mode === 'pack' ? `Edit ${fileName(model.src)}` : `Make a pack from ${video ? fileName(video.path) : target.title}`}</h2>
      {#if changed}<span class="warn" data-testid="edit-dirty">Unsaved changes</span>{/if}
      <span class="grow"></span>
      <button onclick={() => leave()} disabled={!!saving} title="Back to the library (Esc)" data-testid="edit-close">Close</button>
    </header>
    {#if asking}
      <div class="modal">
        <div class="ask card" role="alertdialog" aria-modal="true" aria-label="Unsaved changes" data-testid="edit-ask">
          <span>The changes are not saved.</span>
          <button onclick={() => go(asking.then)} data-testid="edit-discard">{asking.label}</button>
          <!-- svelte-ignore a11y_autofocus -->
          <button onclick={() => (asking = null)} autofocus data-testid="edit-stay">Stay</button>
        </div>
      </div>
    {/if}

    <div class="cols">
      <div class="col">
        <div class="card">
          <h3>{model.mode === 'stash' ? 'Stash scene' : 'Details'}</h3>
          {#if model.mode === 'stash'}<p class="mono">{model.title}</p>{:else}
          <label class="fl" for="edit-title">Title</label>
          <input id="edit-title" class="wide" type="text" maxlength={TITLE_MAX * 2} placeholder={(video?.name ?? fileName(model.dest)).replace(/\.[^.]*$/, '')} value={model.title} aria-invalid={!!titleBad}
            oninput={(e) => (model = setTitle(model, e.currentTarget.value))} title="Title shown on the library card and in the player instead of the video's name" data-testid="edit-title" />
          {#if titleBad}<p class="bad small" data-testid="edit-title-error">{titleBad}</p>{/if}
          {/if}
          <label class="fl" for="edit-artist">{model.mode === 'stash' ? 'Studio' : 'Artist'}</label>
          <input id="edit-artist" class="wide" type="text" maxlength={TITLE_MAX * 2} value={model.artist} aria-invalid={!!artistBad}
            oninput={(e) => (model = setDetail(model, 'artist', e.currentTarget.value))} title={scene ? 'Who made the video; in Stash, the scene\'s studio' : 'Who made the video: an animator or a studio'} data-testid="edit-artist" />
          {#if artistBad}<p class="bad small">{artistBad}</p>{/if}
          {@render chips('tags', 'Tags', 'Tags', 'Add a tag: Enter or comma')}
          {@render chips('characters', model.mode === 'stash' ? 'Performers' : 'Characters', 'Who is in the video', 'Add a character: Enter or comma')}
          {#if model.mode !== 'stash'}<p class="hint">Written into the pack's manifest (paw.json), never into a bean. The title and artist take {TITLE_MAX} characters at most; 64 tags and 64 characters at most, each up to 64 characters. None can hold a link. An empty title shows the video's name.</p>{/if}
          {#if scene && model.mode !== 'stash'}
            <label class="row"><input type="checkbox" bind:checked={toStash} data-testid="edit-to-stash" /> Also update Stash</label>
            <p class="hint">This pack is the same video as the Stash scene {scene.title}. With this on, Save also sends the edits made here to that scene: tags and characters (its performers) added or removed, and the artist as its studio if you changed it. Nothing else in Stash is touched.</p>
          {/if}
          {#if diff}{@render stashChanges()}{/if}
          {#if stashNote && !diff}<p class="warn small">{stashNote}</p>{/if}
        </div>

        {#if model.mode !== 'stash'}
        <div class="card">
          <h3>Video</h3>
          {#if video}
            <p><span class="mono">{video.name}</span>{#if video.picked && video.picked !== video.name}{' '}<span class="dim">({video.encoder ? `re-encoded from ${video.picked} with ${video.encoder}` : `from ${video.picked}`})</span>{/if}</p>
            <p class="dim" data-testid="edit-video">{facts(model.video)}</p>
          {:else}<p class="empty">The pack has no video.</p>{/if}
          {#if model.mode === 'pack'}
            <button onclick={link} disabled={!!aligning || !!saving || !!encoding} title="Replace the pack's video with another file; the scripts can be moved to fit it" data-testid="edit-link">Link a new video…</button>
          {/if}
          {#if encoding}
            <div class="prog"><span style:width="{encoding.p * 100}%"></span></div>
            <p class="dim" data-testid="edit-encoding">Re-encoding with {encInfo?.encoder}: {Math.round(encoding.p * 100)}%{encoding.speed ? `, ${encoding.speed}x real time` : ''}{encoding.leftMs != null ? `, about ${clock(encoding.leftMs)} left` : ''} <button class="small" onclick={() => invoke('encode_cancel')} data-testid="edit-encode-cancel">Cancel</button></p>
          {:else if encodeFrom && encInfo}
            <div class="enc" data-testid="edit-encode-offer">
              <p class="warn">The frame rate of a webm or mkv can't be read here, so the beans can't be matched against it and the scripts can't be moved onto it.</p>
              {#if !encInfo.ffmpeg}
                <p class="dim">Re-encoding needs ffmpeg on the PATH. Without it the video stays as it is, and the offset is set by hand.</p>
              {:else if !encInfo.encoder}
                <p class="dim">ffmpeg has no AV1 or HEVC encoder that works on this PC, so the video can't be re-encoded. It stays as it is, and the offset is set by hand.</p>
              {:else}
                <p class="dim">Re-encoding makes an MP4 copy with {encInfo.encoder} ({encInfo.codec}) at the same size and frame times, and the beans are matched against that. {encInfo.encoder === 'libsvtav1' ? 'libsvtav1 is the software encoder, used because no hardware AV1 or HEVC encoder works here. It runs on the CPU at below normal priority, so it is slower and keeps the CPU busy until it is done.' : `${encInfo.encoder} runs on the graphics card's video encoder, at below normal priority.`} The time left is shown while it runs. Your {encodeFrom.name} is left as it is; the MP4 goes into the pack on Save, and is deleted if you close without saving.</p>
                <button onclick={encode} disabled={!!aligning || !!saving} title="Encode a copy of the video to MP4 with {encInfo.encoder}, for the pack in place of {encodeFrom.name}" data-testid="edit-encode">Re-encode to MP4 ({encInfo.codec})</button>
              {/if}
            </div>
          {/if}
          {#if aligning}
            <div class="prog"><span style:width="{aligning.p * 100}%"></span></div>
            <p class="dim">Finding where the scripts land in the new video: {Math.round(aligning.p * 100)}% <button class="small" onclick={cancel}>Cancel</button></p>
          {:else if map}
            <div class="align" data-testid="edit-align" data-offset={map.offsetMs} data-confidence={map.confidence}>
              {#if map.same}
                <p data-testid="edit-same">The MP4 was made from this video with the same frames at the same times, so the scripts are moved onto it at offset 0 and scale 1.{map.found != null ? ` The shot comparison put it at ${map.found} ms, with confidence ${map.confidence}.` : ' The shot comparison found no matching cuts to check it by.'}</p>
              {:else if map.found == null}
                <p class="warn">No shot of the old video was found in the new one, so there is no offset to go by. If it is the same video, set the offset by hand and check it in the preview.</p>
              {:else}
                <p>{map.found === 0 ? 'The videos start at the same moment.' : map.found > 0 ? `The new video has ${clock(map.found)} (${map.found} ms) before the old one's start.` : `The new video starts ${clock(-map.found)} (${-map.found} ms) into the old one.`}</p>
                <p class:ok={map.match} class:warn={!map.match}>Confidence {map.confidence}{map.old ? `, from ${map.old.shots.cuts.length - 1} cuts in the old video and ${map.new.shots.cuts.length - 1} in the new one` : ''}.{map.match ? '' : ' That is low, so the offset is a guess. Check it in the preview, set it by hand, or link the video without moving the scripts.'}</p>
                {#if map.scale !== 1}
                  <p data-testid="edit-scale">The new video runs {Math.abs((map.scale - 1) * 100).toFixed(2)}% {map.scale > 1 ? 'slower' : 'faster'} than the old one (scale {map.scale}), as a re-encode at another frame rate does. Moving maps every time by the scale too, so the ends don't drift.</p>
                {/if}
              {/if}
              {#if span}
                <div class="tl" title="The old video placed on the new one by the offset. Red is outside the new video and is dropped">
                  <span class="lab dim">Old</span><div class="bar"><span class="seg old" style:left="{span.old[0]}%" style:width="{span.old[1] - span.old[0]}%"></span>{#if span.cutL}<span class="seg cut" style:left="{span.cutL[0]}%" style:width="{span.cutL[1] - span.cutL[0]}%"></span>{/if}{#if span.cutR}<span class="seg cut" style:left="{span.cutR[0]}%" style:width="{span.cutR[1] - span.cutR[0]}%"></span>{/if}</div>
                  <span class="lab dim">New</span><div class="bar"><span class="seg nw" style:left="{span.nw[0]}%" style:width="{span.nw[1] - span.nw[0]}%"></span></div>
                </div>
              {/if}
              <div class="row">
                <label><input type="checkbox" checked={map.apply} onchange={(e) => (model = setMap(model, { ...map, apply: e.currentTarget.checked }))} data-testid="edit-apply" /> Move the scripts onto the new video</label>
                <label title="New video time minus old video time × scale">Offset, ms <input type="number" step="1" value={map.offsetMs} onchange={(e) => (model = setMap(model, { ...map, offsetMs: Math.round(Number(e.currentTarget.value) || 0) }))} data-testid="edit-offset" /></label>
                {#if map.found != null && map.offsetMs !== map.found}<button class="small" onclick={() => (model = setMap(model, { ...map, offsetMs: map.found }))}>Use the offset found</button>{/if}
              </div>
              <p class="hint">Moving maps every time to new = old × scale + offset, drops the points outside the new video and gives each bean the new video's fingerprint and shots. Without it the scripts are kept as they are.</p>
              {#if map.apply}
                <ul class="m" data-testid="edit-dropped">
                  {#each moves.list as x}<li class:warn={x.dropped}>{x.name}: {x.dropped ? `${x.dropped} of ${x.total} points fall outside the new video and are dropped.` : `all ${x.total} points kept.`}</li>{/each}
                </ul>
              {/if}
              <details bind:open={pvOpen}>
                <summary>Preview</summary>
                {#if pvOpen}<div class="pv">
                  <figure><!-- svelte-ignore a11y_media_has_caption --><video bind:this={oldEl} use:release src={oldUrl} muted preload="auto"></video><figcaption class="dim">Old, {clock(pt)}</figcaption></figure>
                  <figure><!-- svelte-ignore a11y_media_has_caption --><video bind:this={newEl} use:release src={newUrl} muted preload="auto"></video><figcaption class="dim">New, {clock(Math.max(0, pt * (map.scale ?? 1) + (map.offsetMs || 0)))}</figcaption></figure>
                </div>{/if}
                <input class="wide" type="range" min="0" max={model.oldVideo?.durationMs ?? 0} step="40" bind:value={pt} title="Old video time; the new video shows the same moment through the mapping" />
              </details>
            </div>
          {/if}
        </div>

        {/if}
        {#if others.length}
          <div class="card">
            <h3>Kept as they are</h3>
            <ul class="m">{#each others as e}<li><span class="mono">{e.name}</span> <span class="dim">({e.role}{e.size != null ? `, ${bytes(e.size)}` : ''})</span></li>{/each}</ul>
          </div>
        {/if}
      </div>

      {#if model.mode !== 'stash'}
      <div class="col">
        <div class="card">
          <h3>Beans</h3>
          {#each beans as e (e.name)}
            {@const m = matches.find((x) => x.name === e.name)}
            {@const shown = m?.shot && map?.apply && !map.same ? m.shot : m?.report}
            <div class="ent" data-testid="edit-bean" data-name={e.name} data-match={shown ? String(shown.match) : null}>
              <div class="erow">
                <span class="mono name">{e.name}</span>
                {#if e.error}<span class="bad">{e.error}</span>{:else if shown}<span class:ok={shown.match} class:warn={!shown.match}>{matchWord[shown.match]}</span>{/if}
                <button class="small" title="Take this bean out of the pack" onclick={() => (model = removeEntry(model, e.name))}>Remove</button>
              </div>
              {#if e.bean}
                {#if e.bean.signature}<p class="dim">Signed, so it is not edited here.</p>
                {:else}
                  <div class="fields">
                    <label>Label <input type="text" maxlength="64" value={e.bean.label ?? ''} title="What this bean is, for a list. 64 characters at most" onchange={(ev) => bean(e.name, 'label', ev.currentTarget.value)} data-testid="edit-label" /></label>
                    <label>Author <input type="text" maxlength="64" value={e.bean.author ?? ''} title="Who made it. 64 characters at most" onchange={(ev) => bean(e.name, 'author', ev.currentTarget.value)} /></label>
                  </div>
                {/if}
                {#if m?.report}<p class="dim small" data-testid="edit-match">{m.report.text}</p>{/if}
                {#if m?.shot && map?.apply}<p class="dim small">Through the mapping it covers {Math.round(m.shot.coverage * 100)}% of the new video{m.shot.gaps.length ? `; no motion for ${m.shot.gaps.map(([a, b]) => `${clock(a)} to ${clock(b)}`).join(' and ')}` : ''}.</p>{/if}
              {/if}
            </div>
          {:else}
            <p class="empty">No bean. A .paw needs one.</p>
          {/each}
          <div class="row">
            <button onclick={addFiles} disabled={!!saving} title="Add .bean and .funscript files; a file with a name the pack has replaces it" data-testid="edit-add">Add beans or funscripts…</button>
            {#if !beans.length && scripts.length}<button onclick={makeBean} title="Make one bean from the funscripts, a channel per axis, fingerprinted to the video" data-testid="edit-makebean">Make a bean from the funscripts</button>{/if}
          </div>
        </div>

        <div class="card">
          <h3>Funscripts</h3>
          {#each scripts as e (e.name)}
            <div class="erow ent">
              <span class="mono name">{e.name}</span>
              {#if e.error}<span class="bad">{e.error}</span>{:else}<span class="dim">{e.script.actions.length} points</span>{/if}
              <button class="small" title="Take this funscript out of the pack" onclick={() => (model = removeEntry(model, e.name))}>Remove</button>
            </div>
          {:else}
            <p class="empty">No funscript. A .paw needs one, for players that do not read beans.</p>
          {/each}
        </div>
      </div>
      {/if}
    </div>

    <footer class="card foot">
      {#if why.length}<ul class="m warn" data-testid="edit-problems">{#each why as w}<li>{w}</li>{/each}</ul>{/if}
      {#if saving}
        <div class="prog"><span style:width="{saving.p * 100}%"></span></div>
        <p>Saving: {Math.round(saving.p * 100)}% <button class="small" onclick={cancel}>Cancel</button></p>
      {:else}
        <div class="row">
          <button class="primary" disabled={why.length > 0 || !!aligning || !!encoding || (model.mode === 'stash' && (!diff || sameInStash(diff)))} onclick={() => save()} title={model.mode === 'stash' ? 'Write the tags, studio and performers to the scene in Stash' : model.mode === 'pack' ? 'Write the pack in place of this one' : `Write ${fileName(model.dest)} beside the video`} data-testid="edit-save">Save</button>
          {#if model.mode !== 'stash'}<button disabled={why.length > 0 || !!aligning || !!encoding} onclick={saveAs} title="Write the pack to a file you pick">Save as…</button>{/if}
        </div>
        <p class="hint">{model.mode === 'stash' ? 'Save writes only the scene\'s tags, studio and performers in Stash. No file is written.' : model.mode === 'pack'
          ? `Save writes the new pack to a temp file beside ${fileName(model.src)}, reads it back to check it, then renames it over ${fileName(model.src)}. If anything fails, ${fileName(model.src)} is left as it was. There is no backup copy.`
          : `Save writes ${fileName(model.dest)} beside the video, and never replaces a file that is there already; Save as can.`}</p>
      {/if}
      {#if note}<p class="note" data-testid="edit-note">{note}</p>{/if}
    </footer>
  {/if}
</section>

{#snippet chips(key, label, tip, placeholder)}
  <span class="fl">{label}</span>
  <div class="chips" title={tip} data-testid="edit-{key}">
    {#each model[key] as c (c)}<span class="chip" data-testid="edit-chip">{c}<button class="bare" title="Remove {c}" aria-label="Remove {c}" onclick={() => (model = setDetail(model, key, model[key].filter((x) => x !== c)))}>×</button></span>{/each}
    <input type="text" {placeholder} aria-label={label} aria-invalid={!!chipBad[key]} onkeydown={(e) => chipKey(e, key)} oninput={(e) => chipInput(e, key)}
      onblur={(e) => e.currentTarget.value.trim() && addTyped(key, e.currentTarget)} data-testid="edit-{key}-in" />
  </div>
  {#if chipBad[key] || chipsProblem(model[key], what[key])}<p class="bad small" data-testid="edit-{key}-error">{chipBad[key] || chipsProblem(model[key], what[key])}</p>{/if}
{/snippet}

{#snippet stashChanges()}
  {@const list = (l) => l.join(', ')}
  <div class="stashd" data-testid="edit-stash-diff">
    {#if sameInStash(diff)}<p class="dim small">Stash already has these, so Save sends nothing to it.</p>
    {:else}
      <p class="small">What Save changes in Stash:</p>
      <ul class="m small">
        {#if diff.tags.add.length}<li>Tags added: {list(diff.tags.add)}</li>{/if}
        {#if diff.tags.remove.length}<li>Tags removed: {list(diff.tags.remove)}</li>{/if}
        {#if diff.studio}<li>Studio: {diff.studio.to ? `${diff.studio.to}${diff.studio.from ? `, was ${diff.studio.from}` : ''}` : `none, was ${diff.studio.from}`}</li>{/if}
        {#if diff.performers.add.length}<li>Performers added: {list(diff.performers.add)}</li>{/if}
        {#if diff.performers.remove.length}<li>Performers removed: {list(diff.performers.remove)}</li>{/if}
      </ul>
      {#if missing.length}
        <p class="warn small" data-testid="edit-stash-missing">Stash has no {list(missing)}.</p>
        <label class="row small"><input type="checkbox" bind:checked={create} data-testid="edit-stash-create" /> Create missing tags/studio/performers in Stash</label>
        {#if !create}<p class="hint">Off, these are left out of the Stash write.</p>{/if}
      {/if}
    {/if}
  </div>
{/snippet}

<style>
  .edit { flex: 1; min-height: 0; overflow-y: auto; padding: 1rem; display: flex; flex-direction: column; gap: .8rem; }
  .ehead { display: flex; align-items: center; gap: 1rem; }
  .ehead h2 { font-size: 1rem; font-weight: 500; color: var(--tx-hi); overflow-wrap: anywhere; }
  .grow { flex: 1; }
  .modal { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; background: rgb(0 0 0 / .55); }
  .ask { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; border-color: var(--warn); }
  .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr)); gap: .8rem; align-items: start; }
  .col { display: flex; flex-direction: column; gap: .8rem; min-width: 0; }
  h3 { font-size: .8rem; font-weight: 500; letter-spacing: .08em; text-transform: uppercase; color: var(--tx-mut); margin-bottom: .5rem; }
  .card > p + p, .card > p + button, .align > * + * { margin-top: .4rem; }
  input[type=text] { background: var(--bg-sunken); border: 1px solid var(--line-2); padding: .3rem .5rem; min-width: 0; }
  input[type=text]:focus { border-color: var(--reality); outline: none; }
  .wide { width: 100%; }
  .fl { display: block; font-size: .8rem; color: var(--tx-mut); margin: .55rem 0 .15rem; }
  .fl:first-of-type { margin-top: 0; }
  .chips { display: flex; flex-wrap: wrap; gap: .3rem; align-items: center; background: var(--bg-sunken); border: 1px solid var(--line-2); padding: .2rem .3rem; }
  .chips:focus-within { border-color: var(--reality); }
  .chips input[type=text] { flex: 1 1 8rem; border: 0; background: none; padding: .1rem .2rem; }
  .chip { display: inline-flex; align-items: center; gap: .25rem; padding-left: .45rem; font-size: .8rem; line-height: 1.5; background: var(--bg-raised); border: 1px solid var(--line-2); color: var(--tx-hi); }
  .chip button { border: 0; border-left: 1px solid var(--line-1); background: none; padding: 0 .35rem; color: var(--tx-mut); }
  .chip button:hover { color: var(--bad); }
  .stashd { margin-top: .6rem; padding-top: .5rem; border-top: 1px solid var(--line-1); }
  .hint { color: var(--tx-ghost); font-size: .8rem; margin-top: .35rem; }
  .small { font-size: .68rem; min-height: 1.8rem; padding: 0 .6rem; }
  .row { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; margin-top: .6rem; }
  .row input[type=number] { width: 7rem; margin-left: .3rem; }
  .ent { padding: .45rem 0; border-top: 1px solid var(--line-1); }
  .ent:first-of-type { border-top: 0; }
  .erow { display: flex; gap: .8rem; align-items: center; }
  .erow .name { flex: 1; min-width: 0; overflow-wrap: anywhere; color: var(--tx-hi); }
  .fields { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; margin: .4rem 0 .2rem; }
  .fields label { display: flex; flex-direction: column; gap: .15rem; font-size: .8rem; color: var(--tx-mut); }
  p.small { font-size: .8rem; margin-top: .2rem; }
  .prog { height: 4px; background: var(--bg-sunken); margin-top: .5rem; overflow: hidden; }
  .prog span { display: block; height: 100%; background: var(--reality); box-shadow: 0 0 8px var(--reality); transition: width .2s linear; }
  .enc { margin-top: .6rem; }
  .enc > * + * { margin-top: .4rem; }
  .tl { display: grid; grid-template-columns: 2.5rem 1fr; gap: .25rem .5rem; align-items: center; margin-top: .6rem; font-size: .8rem; }
  .bar { position: relative; height: .7rem; background: var(--bg-sunken); }
  .seg { position: absolute; top: 0; bottom: 0; }
  .seg.old { background: var(--intent); }
  .seg.nw { background: var(--reality); }
  .seg.cut { background: var(--bad); }
  .pv { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; margin: .5rem 0; }
  .pv figure { margin: 0; }
  .pv video { width: 100%; aspect-ratio: 16 / 9; flex: none; }
  .foot { position: sticky; bottom: 0; box-shadow: 0 -8px 16px rgb(0 0 0 / .4); }
  .foot .row { margin-top: 0; }
  .primary { border-color: var(--reality); color: var(--tx-hi); padding: .35rem 1.4rem; }
  button:disabled { opacity: .45; cursor: default; }
  .note { margin-top: .4rem; color: var(--tx-hi); }
  @media (prefers-reduced-motion: no-preference) { .edit { animation: e-in .2s ease-out; } }
  @keyframes e-in { from { opacity: 0; transform: translateY(4px); } }
</style>
