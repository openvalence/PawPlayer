<script>
  import { addFiles, pickAfter, emptySession, sourcesOf, docsOf, evaluateSource, matchReport, videoFacts, scriptRows, itemKey, mapSource, videoType } from './lib/load.js';
  import { scanShots } from './lib/align.js';
  import { matchBean } from './vendor/paw.js';
  import { videoClock, frameStep } from './lib/clock.js';
  import { AHEAD, DECK, SPANS, loadPrefs, savePrefs } from './lib/prefs.js';
  import { REPEATS, keyName, keyLabel, keyOf, bound } from './lib/keys.js';
  import { pictureRoom } from './lib/room.js';
  import { quietParts } from './lib/interp.js';
  import { isSubs, toVtt, cuesVtt, language, audioList } from './lib/tracks.js';
  import { mp4Subs } from './lib/mp4.js';
  import { commandOf, padReader } from './lib/pad.js';
  import { PLAIN, cleanPic, filterOf, findBorders, held, isPlain, place as placePic, ratioOf, zoomAt } from './lib/picture.js';
  import { gestures } from './lib/gesture.js';
  import { ditherTile, ditherVars, lineAt } from './lib/dither.js';
  import { applyLook } from './lib/look.js';
  import PlayerMenu from './PlayerMenu.svelte';
  import Glow from './Glow.svelte';
  import Transport from './Transport.svelte';
  import Options from './Options.svelte';
  import Details from './Details.svelte';
  import Motion from './Motion.svelte';
  import Sim from './Sim.svelte';
  import Subs from './Subs.svelte';
  import Mini from './Mini.svelte';
  import Sheet from './Sheet.svelte';
  import { thumbOf } from './lib/thumbs.js';
  import { positionAt, heatBuckets, chaptersOf, chapterAt, chapterFrom, sectionLanes, motionEnd, hms } from './lib/play.js';
  import Timeline from './Timeline.svelte';
  import Ahead from './Ahead.svelte';
  import Glyph from './Glyph.svelte';
  import Title from './Title.svelte';
  import Stash from './Stash.svelte';
  import Library from './Library.svelte';
  import Device from './Device.svelte';
  import Settings from './Settings.svelte';
  import { devicePlayer } from './lib/device.js';
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { mediaUrl, freeUrl, release, frameVideo } from './lib/file.js';
  import { shellFiles, filesAt, setTitle, windowFullscreen, phoneFull, keepOnTop, desktop, android, decoder, codecHint } from './lib/desktop.js';
  import { saveState, resumeAt, atEnd, isSeen, cardOf, loadState, scans } from './lib/library.js';
  import { addWatched } from './lib/report.js';
  import { sceneSession } from './lib/stash.js';

  let prefs = $state.raw(loadPrefs()); // Settings'
  const setPref = (k, v) => { prefs = { ...prefs, [k]: v }; savePrefs(prefs); };
  $effect.pre(() => { const l = prefs.look; untrack(() => applyLook(l, ditherVars)); });
  const keymap = $derived(bound(prefs.keys));
  const label = (id) => keyLabel(keyOf(prefs.keys, id));
  const hint = (id) => (label(id) ? ` (${label(id)})` : ''); // a command's key, for a tooltip
  const offsetKeys = $derived(['earlier', 'later'].map(label).filter(Boolean).join(' and '));

  let session = $state.raw(emptySession());
  let busy = $state('');
  let dragging = $state(false);
  let picked = $state('');           // the chosen source's name
  let opts = $state([]);             // per document: {preset, controls}
  let chosen = $state('');           // the chosen channel
  let video = $state(null);          // the <video> element
  let t = $state(0);                 // playhead, ms
  let duration = $state(0);          // the video's length, ms
  let stashOpen = $state(false);
  let alt = $state(false);           // the video plays its fallback (a Stash scene's MP4 transcode)
  let offset = $state(0);            // ms of the film before the transcode's first frame (Stash's ?start=)
  let panel = $state(untrack(() => prefs.details)); // Details, the side panel, is open
  let view = $state('library');      // 'library', 'player' or 'edit'; a file opened any way goes to the player
  let current = $state.raw(null);    // {paths, title} of what plays, when its files are known by path: it can be edited
  let editing = $state.raw(null);    // {paths, title, stash} in the editor: a pack or video by its paths, a Stash scene's tags alone
  let editor = $state(null);
  let devOpen = $state(false);       // the device panel is open
  let setOpen = $state('');          // Settings is open, at this part
  let sheet = $state(false);         // the key sheet is open
  let mini = $state(false);          // the video went small in a corner as the library was gone to
  let more = $state('');             // what is open over the player's controls: 'motion', 'options' or nothing
  let vclock = null;                 // the video's clock (lib/clock.js), which the device reads too
  let libState = $state.raw({});     // per item key {pick, pos, played}: the index keeps it (lib/library.js)
  let resume = 0;                    // ms to seek to once the video has its length, for an item opened from the library
  // the kept state, read before any file opens so the item opens on its pick
  const stateRead = loadState().then((s) => { libState = { ...s, ...libState }; }, () => {});
  let input, appEl, screenEl = $state(null);

  const sources = $derived(sourcesOf(session));
  const vid = $derived(session.video); // the same video object across a script being added, so the url and the element stay
  const src = $derived(sources.find((s) => s.name === picked) ?? sources[0] ?? null);
  // A bean with shots that matches the video neither exactly nor by length and frame rate: the video's own shots are
  // measured once (lib/align.js), so the perceptual layer can find where the bean lands in it.
  let vshots = $state.raw(null);     // {vid, shots} of the video that plays; shots null when they could not be measured
  const baseFacts = $derived(session.video ? videoFacts(session.video, duration || null) : null);
  const facts = $derived(baseFacts && vshots?.vid === vid && vshots.shots ? { ...baseFacts, shots: vshots.shots } : baseFacts);
  const match = $derived(src?.kind === 'bean' && facts ? matchReport(src.bean, facts) : null);
  const measuring = $derived(!!(vid?.blob && src?.bean?.fingerprint.shots && baseFacts?.durationMs && vshots?.vid !== vid && !matchBean(src.bean, baseFacts).match));
  $effect(() => {
    if (!measuring) return;
    const v = vid, f = baseFacts, c = new AbortController();
    scanShots(v.blob, { frameMs: f.fps ? (1000 * f.fps[1]) / f.fps[0] : undefined, signal: c.signal })
      .then((shots) => { vshots = { vid: v, shots }; }, (e) => { if (e.name !== 'AbortError') vshots = { vid: v, shots: null }; });
    return () => c.abort();
  });
  // what plays: the bean through its match's mapping (video ms = bean ms x scale + offsetMs), for the graph and the device
  const mapped = $derived(match?.match ? mapSource(src, match, facts.durationMs) : src);
  const docs = $derived(mapped ? docsOf(mapped) : []);
  const run = $derived.by(() => {
    if (!mapped) return null;
    try { return { ...evaluateSource(mapped, opts) }; } catch (e) { return { error: e.message }; }
  });
  // this video's own timing: ms the script comes later, kept with the item
  const shift = $derived(libState[itemKey(session)]?.shift ?? 0);
  function retime(ms) { const k = itemKey(session); if (k) remember(k, { shift: Math.max(-2000, Math.min(2000, ms)) || undefined }); }
  const channels = $derived(!shift ? run?.channels ?? {} : Object.fromEntries(Object.entries(run?.channels ?? {}).map(([k, P]) => [k, P.map(([ms, ...v]) => [ms + shift, ...v])])));
  const names = $derived(Object.keys(channels));
  const chan = $derived(names.includes(chosen) ? chosen : names.includes('stroke') ? 'stroke' : names[0] ?? '');
  const K = $derived(channels[chan] ?? []);
  // a Stash scene's length is Stash's: a live transcode is a fragmented MP4 with no length, so the element only knows
  // the fragments received so far
  const dur = $derived(vid?.stash?.durationMs || duration || docs.find((d) => d.durationMs)?.durationMs || motionEnd(channels) || 1);
  const pos = $derived(positionAt(channels, chan, t));
  const url = $derived(!vid ? '' : alt && vid.fallback ? startAt(vid.fallback, offset) : vid.src ?? mediaUrl(vid.blob)); // a Stash scene streams from its src
  const buckets = $derived(heatBuckets(K, dur, 600));
  const ups = $derived(buckets[Math.min(599, Math.floor((t / dur) * 600))] ?? 0); // the speed at the playhead
  const chapters = $derived(chaptersOf(docs.flatMap((d) => d.sections || [])).map((c) => (shift ? { ...c, t0: Math.max(0, c.t0 + shift), t1: c.t1 + shift } : c)));
  const lanes = $derived(sectionLanes(chapters));
  const rows = $derived(scriptRows(sources, facts));

  $effect(() => { const u = url; return () => freeUrl(u); });
  $effect(() => { // the playhead reads the one clock (lib/clock.js) on every animation frame
    if (!video) return;
    const clock = (vclock = videoClock(video));
    let id;
    const draw = (ts) => { t = offset + Math.round(clock.now(ts)); round(); id = requestAnimationFrame(draw); };
    draw(performance.now());
    return () => { cancelAnimationFrame(id); clock.stop(); if (vclock === clock) vclock = null; };
  });
  // Device playback (lib/device.js) reads the same clock every 5 ms, and the picked script's stroke channel. It plays what is
  // seen to play: the player, or the video small in a corner. With neither there is nothing to play, so it stops.
  const small = $derived(!!session.video && (mini || (view === 'player' && stashOpen))), seenNow = $derived(view === 'player' || mini);
  let dev = $state.raw(null), rate = $state(1);
  const D = devicePlayer({
    // src: the url, which a new video, pack or Stash transcode (a strip seek on one) changes, together with offset
    transport: (now) => (video && vclock && seenNow ? { src: url, playing: !video.paused, rate: video.playbackRate, mediaMs: offset + vclock.now(now), loop: loop?.b ? { t0: loop.a, t1: loop.b } : undefined } : null),
    channel: (name) => channels[name] ?? null,
    pause: () => { upNext = null; video?.pause(); },
    onChange: (s) => { dev = s; },
    first: { soft: 2, over: 'short', gentle: true },
  });
  dev = D.state;
  $effect(() => { const k = itemKey(session); untrack(() => D.video(k)); });   // a video can have a range and an intensity of its own
  // what the device will do with this script at this speed, and where that has it now (0..1): the scope and the meters show it
  const plan = $derived(dev && (devOpen || dev.enabled) ? D.plan(channels.stroke, rate) : null);
  const sent = $derived(plan ? lineAt(plan.pts, t) : null);
  // the strokes ahead: what the device will do while it plays them, else the script along the curve chosen in Motion
  const coming = $derived(plan && dev.enabled && chan === 'stroke' ? plan : { pts: (dev, D.curve(K, rate)), want: null });
  const own = $derived((dev, D.own()));
  const lane = $derived(prefs.ahead !== 'off' && K.length > 1);
  const zoomed = $derived(lane && prefs.lens); // the motion is a part of the timeline
  let footH = $state(0), laneH = $state(0), headH = $state(0), stageW = $state(0), stageH = $state(0), ratio = $state(0), full = $state(false);
  // the parts where the script does nothing for 15 s or more: a button skips to 2 s before the next move, or it happens by
  // itself when playback gets there. A seek into one stays in it.
  const stills = $derived(video && url ? quietParts(channels) : []);
  const still = $derived(loop ? null : stills.find((q) => t >= q.a && t < q.b - 4000) ?? null);
  // the next part among the fastest tenth, so the busiest moments are a key apart; a run of them counts once
  function nextPeak() {
    const on = buckets.filter((b) => b > 0).sort((a, b) => a - b), high = on[Math.floor(on.length * 0.9)], n = buckets.length;
    if (!high) return false;
    const starts = buckets.flatMap((b, i) => (b >= high && !buckets.slice(Math.max(0, i - 6), i).some((x) => x >= high) ? [Math.max(0, (i / n) * dur - 1000)] : []));
    const to = starts.find((m) => m > t + 1500) ?? starts[0];
    seek(to);
  }
  const skipStill = () => { if (still) seek(still.b - 2000); };
  $effect(() => { if (still && prefs.skip && running && t - still.a < 700) skipStill(); });
  onDestroy(() => D.destroy()); // a dev reload: no worker or bridge left behind

  // Each open takes the next number; one that finishes after another open began, or after Esc went back to the library,
  // is dropped, so nothing loads or plays where it cannot be seen.
  let opening = 0;
  let goes = false; // the video plays once it has loaded: a new one does, a preview and one opened first from Settings' choice do not
  const stale = (me) => me !== opening || view !== 'player';
  // at: null for files opened as files, which add to what is open and play the file named; else an item from the library,
  // which replaces what is open, plays its pick and resumes at `at` ms. from: where files start, when a launch says so
  async function open(files, notes = [], at = null, paths = null, from = at, subs = []) {
    current = paths?.length ? { paths, title: files[files.length - 1]?.name ?? '' } : null; // a drop has no paths
    const list = [...subs, ...files].map((f) => ({ name: f.name, blob: f })); // before any await: the file input empties its list
    const me = ++opening;
    if (at !== null || (session.preview && list.some((f) => videoType(f.name)))) { keepPos(); session = emptySession(); }
    stashOpen = mini = false;
    view = 'player';
    busy = 'Opening…';
    await stateRead;
    if (stale(me)) return;
    const before = session, was = src;
    const next = await addFiles(before, list);
    if (stale(me)) return;
    // the same file again has the same address, so the element does not load it again: it is the same video
    session = next.video?.blob?.url && next.video.blob.url === before.video?.blob?.url ? { ...next, video: before.video } : next;
    if (notes.length) session = { ...session, notes: [...notes, ...session.notes] };
    if (list.every((f) => isSubs(f.name))) pickSubs(list.at(-1).name); // a subtitle file opened by itself shows
    // a file named on purpose wins over the item's pick; an item opened from the library plays its pick
    picked = at !== null ? recall(session) || pickAfter(before, session, list, picked) : pickAfter(before, session, list, picked) || recall(session);
    if (src !== was) opts = []; // the controls belong to the script that was playing
    if (session.video !== before.video) { t = 0; duration = 0; alt = false; offset = 0; running = false; goes = true; } // only a new video or pack starts over
    played(from, itemKey(before));
    busy = '';
  }
  // the item opened now is the one played last, and played once more unless it was open already (was: its key)
  function played(at, was = null) {
    const k = itemKey(session);
    if (k) remember(k, { played: Date.now(), plays: (libState[k]?.plays ?? 0) + (k === was ? 0 : 1) });
    resume = 0;
    keptAt = -1;
    if (at) goTo(at);
  }
  // to `at` ms now, or once a video that is still loading has its length
  function goTo(at) {
    if (duration || !session.video) seek(at); else resume = at;
  }
  // A script being made in Pawscript (--preview). session.preview, {video: its address}, keeps it out of all that is kept
  // (itemKey). Pawscript writes the bean again and launches again: with the same video only the script changes, in one step
  // with the seek, so the video never reloads and a device that runs sees one cut, which it takes as any new script
  // (device.js). Without a time the playhead stays.
  async function openPreview(files, notes, at) {
    const me = ++opening, film = files.find((f) => videoType(f.name));
    const same = view === 'player' && !!film && session.preview?.video === film.url;
    keepPos();
    if (!same) { clear(); goes = false; busy = 'Opening…'; }
    current = null;
    stashOpen = mini = false;
    view = 'player';
    const list = files.filter((f) => !same || f !== film).map((f) => ({ name: f.name, blob: f }));
    const next = await addFiles(same ? { ...emptySession(), video: vid } : emptySession(), list);
    if (stale(me)) return;
    busy = '';
    notes = [...notes, ...next.notes];
    if (same && !sourcesOf(next).length) { session = { ...session, notes }; return; } // the new one cannot be read: the last one stays
    session = { ...next, preview: { video: film?.url }, notes };
    picked = list.findLast((f) => !videoType(f.name))?.name ?? '';
    opts = [];
    if (!same) resume = 0;
    if (at !== null) goTo(at);
  }
  // a library card: by its paths, as a launch argument opens (nothing copied), or a Stash scene. at: where to start, ms, else where it stopped
  async function openItem(item, frame, play = true, at = resumeAt(libState[item.key], cardOf(item, libState[item.key]).length)) {
    if (mini && item.key === itemKey(session)) { toFull(); if (at !== resumeAt(libState[item.key], dur)) seek(at); return; } // it is the one in the corner
    const me = ++opening;
    keepPos();
    grow(frame);
    cover = frame?.querySelector('img')?.src ?? null;
    if (!cover) thumbOf(item).then((u) => { if (u && me === opening && !shown) cover = u; });
    shown = false;
    aim = item.key;
    mini = false;
    view = 'player';
    busy = `Opening ${item.title}…`;
    try {
      if (item.kind === 'stash') {
        const s = await sceneSession(item.client, item.scene);
        if (stale(me)) return;
        fromStash(s);
        goes = play;
        if (at) goTo(at);
        busy = '';
        return;
      }
      const { files, subs, missing } = await filesAt(item.paths, true);
      if (stale(me)) return;
      await open(files, missing.map((m) => `${m}: there is no such file.`), at, null, at, subs);
      goes &&= play;
      current = { paths: item.paths, title: item.title };
    } catch (e) { // said in the status line, back in the library
      if (stale(me)) return;
      clear();
      session = { ...emptySession(), notes: [`${item.title} could not be opened: ${e.message}`] };
      busy = '';
      view = 'library';
    }
  }
  // ---- the picture held until the video has one: the card's, from the click to the first frame at the place it opens at, or the
  // last frame while a transcode starts over ----
  let cover = $state.raw(null), shown = $state(false); // an address or a canvas
  $effect(() => { url; shown = false; });
  function firstFrame() {
    if (shown || !video || video.seeking || resume) return;
    const v = video;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (v === video) { shown = true; cover = null; } }));
  }
  // the frame on screen as a canvas to look at; one of another server's video cannot be read back, only shown
  function frozen() {
    if (!(video?.readyState >= 2)) return null;
    const c = document.createElement('canvas'), k = Math.min(1, 1280 / video.videoWidth);
    c.width = video.videoWidth * k; c.height = video.videoHeight * k;
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    return c;
  }
  // ---- what plays next: the library's list as it was when the item was opened ----
  let queue = $state.raw([]), aim = $state(''), upNext = $state.raw(null);
  const NEXT_MS = 5000, nextTile = $derived(ditherTile(0.9));
  const place = $derived(queue.findIndex((i) => i.key === (busy ? aim : itemKey(session))));
  const beside = (d) => (place < 0 ? null : queue[place + d] ?? null);
  const rest6 = $derived(place < 0 ? [] : queue.slice(place + 1, place + 7));
  function jump(d) {
    const item = beside(d);
    if (view !== 'player' || !item) return false;
    upNext = null;
    video?.pause(); // the device stops here, not when the next video has loaded
    openItem(item);
  }
  function ended() {
    over0 = true;
    if (sleep.pick === 'end') { goToSleep(); return; }
    if (loop?.b) { seek(loop.a); video.play().catch(() => {}); }
    else if (prefs.end === 'repeat') { seek(0); video.play().catch(() => {}); }
    else if (prefs.end === 'next') upNext = beside(1);
  }
  $effect(() => { if (!upNext) return; const id = setTimeout(() => jump(1), NEXT_MS); return () => clearTimeout(id); });
  $effect(() => { if (view !== 'player' || running) upNext = null; }); // played on, sought back or left: it stays

  // ---- the sleep timer: after so many minutes, or as this video ends, everything stops ----
  let over0 = $state(false), sleep = $state.raw({ pick: null, left: 0 }), wakeAt = 0; // over0: the video played to its end and stands there
  function setSleep(pick) { wakeAt = pick > 0 ? Date.now() + pick * 60000 : 0; sleep = { pick, left: wakeAt && wakeAt - Date.now() }; }
  $effect(() => {
    if (!(sleep.pick > 0)) return;
    const id = setInterval(() => {
      const left = wakeAt - Date.now();
      if (left <= 0) goToSleep(); else { if (left <= 60000 && sleep.left > 60000) say('Pausing in 1 min'); sleep = { ...sleep, left }; }
    }, 1000);
    return () => clearInterval(id);
  });
  function goToSleep() { setSleep(null); D.stopAll(true, 'The sleep timer paused the video. Device playback is off.'); say('Sleep timer: paused'); }

  // the card's frame grows into the video's place as the player opens: a copy of it, moved on the compositor, then gone
  const calm = () => !prefs.look.motion || matchMedia('(prefers-reduced-motion: reduce)').matches;
  async function grow(frame) {
    if (!frame || calm()) return;
    const a = frame.getBoundingClientRect(), ghost = frame.cloneNode(true);
    await tick();
    const b = screenEl?.querySelector('.stage')?.getBoundingClientRect();
    if (!b?.width || !a.width) return;
    const w = Math.min(b.width, (b.height * 16) / 9), x = b.left + (b.width - w) / 2, y = b.top + (b.height - (w * 9) / 16) / 2, k = w / a.width;
    Object.assign(ghost.style, { position: 'fixed', left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px`, margin: 0, zIndex: 50, pointerEvents: 'none', transformOrigin: '0 0' });
    document.body.append(ghost);
    ghost.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${x - a.left}px, ${y - a.top}px) scale(${k})`, opacity: 1, offset: 0.7 },
      { transform: `translate(${x - a.left}px, ${y - a.top}px) scale(${k})`, opacity: 0 }, // the same picture lies under it by now (cover)
    ], { duration: 360, easing: 'cubic-bezier(.2, .7, .2, 1)' }).finished.finally(() => ghost.remove());
  }
  // the time that plays, by item and by day (lib/report.js), for the library's Statistics: counted every 10 s and when it stops
  $effect(() => {
    const k = prefs.count && running && itemKey(session);
    if (!k) return;
    let from = performance.now();
    const count = () => { const now = performance.now(); addWatched(k, Math.min(now - from, 15000)); from = now; };
    const id = setInterval(count, 10000);
    return () => { clearInterval(id); count(); };
  });
  function remember(key, patch) {
    libState = { ...libState, [key]: { ...libState[key], ...patch } };
    saveState(libState);
  }
  // the position is kept every 10 s while playing, on a pause, and when the player is left
  let keptAt = -1;
  function keepPos() {
    const k = itemKey(session);
    if (!k || resume || Math.abs(t - keptAt) < 500) return;
    keptAt = t;
    remember(k, { pos: t, ...(atEnd(t, vid || duration ? dur : 0) && { seen: true }) });
  }
  $effect(() => { if (!seenNow) return; const id = setInterval(keepPos, 10000); return () => clearInterval(id); });
  // the way back: the last frame goes into the card it came from, when that is on screen
  async function shrink(c, from, key) {
    if (!c || !from.width || calm()) return;
    await tick();
    const to = document.querySelector(`.lib-pane [data-key="${CSS.escape(key)}"] .pic`)?.getBoundingClientRect();
    if (!to?.width || to.bottom < 0 || to.top > innerHeight) return;
    Object.assign(c.style, { position: 'fixed', left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px`, objectFit: 'contain', zIndex: 50, pointerEvents: 'none', transformOrigin: '0 0' });
    document.body.append(c);
    c.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`, opacity: 1, offset: 0.8 }, { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`, opacity: 0 }],
      { duration: 260, easing: 'cubic-bezier(.3, 0, .2, 1)' }).finished.finally(() => c.remove());
  }
  // ---- the video small in a corner, over the library or Stash: the same element, so it plays on ----
  // was: where it was on screen; it goes from there to where it is now
  async function glide(was) {
    if (calm()) return;
    await tick();
    const now = screenEl.getBoundingClientRect();
    if (now.width && was.width) screenEl.animate([{ transformOrigin: '0 0', transform: `translate(${was.left - now.left}px, ${was.top - now.top}px) scale(${was.width / now.width}, ${was.height / now.height})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2, .7, .2, 1)' });
  }
  function toMini() {
    if (!session.video || failed || view !== 'player') return false;
    const was = screenEl.getBoundingClientRect();
    keepPos();
    opening++;
    more = ''; upNext = null; mini = true; view = 'library';
    glide(was);
  }
  function toFull() {
    const was = screenEl.getBoundingClientRect();
    stashOpen = mini = false;
    view = 'player';
    wake();
    glide(was);
  }
  const leave = () => (prefs.leave === 'mini' && toMini() !== false ? undefined : toLibrary());
  function toLibrary() {
    const last = view === 'player' && !stashOpen && !failed ? frozen() : null, from = video?.getBoundingClientRect(), key = itemKey(session);
    keepPos();
    opening++; // an open still on its way is dropped
    busy = '';
    clear();
    view = 'library';
    if (last) shrink(last, from, key);
  }
  const startAt = (u, ms) => (ms ? `${u}${u.includes('?') ? '&' : '?'}start=${ms / 1000}` : u);
  function seek(ms) {
    ms = Math.round(Math.max(0, Math.min(ms, dur)));
    if (!video) { t = ms; return; }
    if (!alt) { video.currentTime = ms / 1000; return; }
    if (ms === offset) { video.currentTime = 0; return; } // the same transcode, from its first frame
    // the transcode has no byte ranges, so Stash starts a new one at ms; it plays on if it was playing
    if (!video.paused) video.addEventListener('loadeddata', () => video.play(), { once: true });
    cover = frozen();
    offset = ms; t = ms;
  }
  // a press on the timeline seeks and a drag keeps seeking; a live transcode starts over at every seek, so it seeks on the release
  const scrub = (ms, released) => { if (alt === released) seek(ms); };

  // ---- A-B loop: the first press sets A, the second B, the third clears it. It goes back to A when it plays past B; a seek
  // past B leaves it. A hidden window draws no frames, so there the video's own timeupdate looks.
  let loop = $state.raw(null), wasAt = 0;
  function setLoop() {
    if (!loop) loop = { a: t, b: null };
    else if (loop.b === null && Math.abs(t - loop.a) >= 200) loop = { a: Math.min(loop.a, t), b: Math.max(loop.a, t) };
    else loop = null;
  }
  function round() {
    const was = wasAt;
    wasAt = t;
    if (loop?.b && !video.paused && !video.seeking && was < loop.b && t >= loop.b && t - was < 1000 * Math.max(1, video.playbackRate)) seek(loop.a);
  }
  // ---- moments: spots marked in an item, kept with it. A mark within 1 s of the playhead is taken away instead ----
  const marks = $derived(libState[itemKey(session)]?.marks ?? []);
  // watched: set by itself at the end, or by hand
  const seen = $derived(isSeen(libState[itemKey(session)], dur));
  function setSeen() {
    const k = itemKey(session);
    if (!k) return false;
    remember(k, { seen: !seen });
  }
  function mark() {
    const k = itemKey(session), near = marks.find((m) => Math.abs(m - t) < 1000);
    if (!k) return false;
    remember(k, { marks: near === undefined ? [...marks, t].sort((a, b) => a - b) : marks.filter((m) => m !== near) });
  }
  function nextMark() {
    if (!marks.length) return false;
    const to = marks.find((m) => m > t + 250) ?? marks[0];
    seek(to);
    t = to; // a second press before the next frame goes on from there
    say(`Moment ${marks.indexOf(to) + 1} of ${marks.length}`);
  }
  function toChapter(d) {
    const to = chapterFrom(chapters, t, d);
    if (!chapters.length) { say('No chapters'); return; }
    if (to === null && d > 0) { say('No chapter after this one'); return; }
    seek(to ?? 0);
    t = to ?? 0;
    say(chapterAt(chapters, t)?.name ?? 'Start');
  }
  // ---- the tracks: the audio the engine lists, and the subtitle files opened or found beside the video ----
  let audio = $state.raw([]), subName = $state(''), inside = $state.raw([]); // inside: the subtitles stored in the video, as files are
  $effect(() => {
    const v = vid;
    inside = [];
    if (v?.probe?.subs) mp4Subs(v.blob).then((l) => { if (v === vid) inside = l.map(({ lang, cues }, i) => ({ name: `in the video ${i + 1}`, label: language(lang) || `In the video${l.length > 1 ? ` ${i + 1}` : ''}`, text: cuesVtt(cues) })); }, () => {});
  });
  const subs = $derived([...(session.subs ?? []), ...inside]);
  const sub = $derived(prefs.subs ? subs.find((s) => s.name === subName) ?? subs[0] ?? null : null);
  function pickSubs(name) { if (name) subName = name; setPref('subs', !!name); }
  const delay = $derived(libState[itemKey(session)]?.subs ?? 0); // ms this video's subtitles come later, kept with it
  function retimeSubs(ms) { const k = itemKey(session); if (!k) return false; remember(k, { subs: Math.max(-60000, Math.min(60000, ms)) || undefined }); }
  // ---- the picture: kept with the item, but for Fit or Fill, which is every video's (lib/picture.js) ----
  let pic = $state.raw(PLAIN), picSoon;
  const filter = $derived(filterOf(pic));
  // a slider or the wheel changes it many times a second; it is kept once it rests
  function setPic(patch) {
    pic = { ...pic, ...patch };
    const k = itemKey(session), p = pic;
    clearTimeout(picSoon);
    if (k) picSoon = setTimeout(() => remember(k, { pic: isPlain(p) ? undefined : p }), 250);
  }
  const geo = $derived({ w: stageW, h: stageH, ratio, pic, fit: prefs.fit, top: room.top }), laid = $derived(placePic(geo));
  const zoomTo = (z, x, y) => { setPic(zoomAt(geo, z, x, y)); say(`Zoom ${Math.round(pic.zoom * 100)}%`); };
  async function borders() {
    const v = vid, crop = await findBorders(frameVideo(v.blob)).catch(() => null);
    if (v !== vid) return;
    if (crop) setPic({ crop }); else say(crop === null ? 'The video could not be read' : 'No black borders found');
  }
  $effect(() => { vid; untrack(() => { loop = null; audio = []; over0 = false; pic = cleanPic(libState[itemKey(session)]?.pic); }); });

  // The controls lie over the video. While it plays they go prefs.hide s after the last movement or key, unless the pointer is on
  // them, a list or the device panel is open, or the device needs a word. A finger's tap shows and hides them.
  let running = $state(false), idle = $state(false), over = $state(false), rest;
  const quiet = $derived(view === 'player' && running && idle && !over && !devOpen && !more && !menuAt && !dev.warn);
  // where the picture sits, and what may stay on screen because it covers none of it. Full screen hides everything. The 3rem
  // and 4rem are the shade over the controls and under the title (app.css), which may lie on the picture
  const REM = $derived(0.16 * prefs.look.scale);
  const seenRatio = $derived(ratio && ratioOf(ratio, pic)); // of what shows, turned and cut
  const room = $derived(pictureRoom({ w: stageW, h: stageH, ratio: prefs.fit === 'contain' ? seenRatio : 0, foot: footH - 3 * REM, head: headH - 4 * REM, lane: lane && prefs.ahead === 'always' }));
  const barred = $derived(!!ratio && prefs.fit === 'contain' && Math.abs(stageW / stageH / seenRatio - 1) > 0.01); // black beside the picture
  const footStays = $derived(room.foot && !full), headStays = $derived(room.head && !full);
  // subtitles lie on the picture, over what covers its lower part and under the title
  const under = $derived(quiet && !footStays ? (lane && prefs.ahead === 'always' ? laneH + 0.9 * REM : 0) : Math.max(footH - 3 * REM, 0)), picH = $derived(seenRatio && prefs.fit === 'contain' ? Math.min(stageH, stageW / seenRatio) : stageH);
  const subsAt = $derived({ bottom: Math.max(under + 8, stageH - room.top - picH + stageH * 0.025), top: Math.max(quiet && !headStays ? 0 : headH - 3 * REM, room.top) + stageH * 0.025 });
  function wake() {
    idle = false;
    clearTimeout(rest);
    if (prefs.hide) rest = setTimeout(() => { if (document.activeElement?.matches('select')) wake(); else idle = true; }, prefs.hide * 1000);
  }
  // the side panel's width, css px, 0 for the first one
  let deckW = $state(0);
  $effect.pre(() => { deckW = prefs.deck; });
  const widen = (px) => { deckW = Math.min(DECK[1], Math.max(DECK[0], Math.round(px))); };
  // what opens over the controls: by the keyboard, the focus goes into it, and back to its button on Esc
  function openMore(k, e) {
    more = more === k ? '' : k;
    if (more && e?.detail === 0) tick().then(() => screenEl.querySelector('.options :is([aria-selected=true], button)')?.focus());
  }
  function closeMore() {
    const inside = document.activeElement?.closest('.options'), k = more;
    more = '';
    if (inside) screenEl.querySelector(`[data-testid=${k === 'motion' ? 'motion-open' : 'more'}]`)?.focus({ focusVisible: false });
  }
  let optTab = $state('play'); // the part of Options that was open last
  const put = (n, c) => { n.replaceChildren(c); };
  // Options closed under the pointer say nothing of it leaving
  $effect(() => { if (!more) tick().then(() => { over = !!screenEl?.querySelector('.head0:hover, .foot:hover, .ahead:hover'); }); });
  let wasQuiet = false, tapped = { ms: -1e4, side: 0 }, hands = null;
  // A finger's tap shows and hides the controls, once it is clear that no second one follows. Two leave the controls as they are: near a side they
  // seek that way, and each one after them again; in the middle they play and pause.
  const TWICE = 280;
  function tap(e) {
    if (hands?.eaten()) return;
    if (more) { more = ''; return; }
    if (e.pointerType !== 'touch') { toggle(); return; }
    const u = (e.clientX - screenEl.getBoundingClientRect().left) / stageW, side = u < 0.35 ? -1 : u > 0.65 ? 1 : 0, ms = performance.now();
    clearTimeout(tapped.wait);
    const twice = side === tapped.side && ms - tapped.ms < TWICE;
    tapped = { ms, side };
    if (twice) { if (side) act(side < 0 ? 'back' : 'fwd'); else { toggle(); tapped.ms = 0; } return; }
    const show = wasQuiet;
    tapped.wait = setTimeout(() => { if (show) wake(); else idle = true; }, TWICE);
  }
  const dbl = (e) => { if (e.pointerType === 'touch') return; if (pic.zoom > 1) zoomTo(1); else fullscreen(); };
  // drags on the picture (lib/gesture.js): a zoomed one is moved; a finger on the right half is the volume, on the left the speed
  let way = 0;
  const HANDS = {
    zoomed: () => pic.zoom > 1,
    pan: (dx, dy) => { const at = held(geo); setPic(held(geo, at.x + dx / stageW, at.y + dy / stageH)); },
    pinch: (by, x, y) => zoomTo(pic.zoom * by, x, y),
    slide(side, d, first) {
      if (first) { way = 0; return; }
      way += d;
      const step = side > 0 ? stageH * 0.03 : 48, n = Math.trunc(way / step);
      if (!n) return;
      way -= n * step;
      if (side > 0) { volume(n); say(SAY.louder()); } else { speed(Math.sign(n)); say(SAY.faster()); }
    },
    done() {},
  };
  function hand(node) { hands = gestures(node, HANDS); return hands; }
  let blip = $state.raw(null); // play or pause, over the picture for a moment
  let waits = $state(false), slow; // the video has nothing to show yet: said when it lasts
  const waiting = (on) => { clearTimeout(slow); if (on) slow = setTimeout(() => (waits = true), 500); else waits = false; };
  const toggle = () => { if (!video) return; blip = { name: video.paused ? 'play' : 'pause' }; video.paused ? video.play().catch(() => {}) : video.pause(); };
  const hold = { onpointerenter: (e) => { over = e.pointerType !== 'touch'; }, onpointerleave: () => { over = false; } };
  let vol = $state(1), muted = $state(false);
  const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2], rates = $derived(RATES.includes(rate) ? RATES : [...RATES, rate].sort((a, b) => a - b)); // with one set some other way

  // What each command does (their keys are in lib/keys.js, and Settings changes them). A handler returns false when it did nothing, so the key keeps its default (Space and
  // the arrows still scroll a stacked page with no video). Shift+Escape and Pause stop the device from anywhere (ANYWHERE).
  const playing = (f) => () => (video && view === 'player' ? (f(), true) : false);
  const volume = (d) => { if (d > 0) video.muted = false; video.volume = Math.min(1, Math.max(0, Math.round(video.volume * 20 + d) / 20)); };
  // A frame step sets currentTime inside what plays. On a Stash transcode it only steps inside what the element can seek,
  // and never asks Stash for a new transcode, which would start on a keyframe instead of the next frame.
  // ponytail: 30 fps when the frame rate is unknown (webm, mkv); a frame step there can skip or repeat a frame
  const seekable = (s) => Array.from({ length: video.seekable.length }, (_, i) => [video.seekable.start(i), video.seekable.end(i)]).some(([a, b]) => s >= a && s <= b);
  const step = (dir) => {
    if (!video.paused) return;
    const s = Math.round(Math.min(frameStep(t - offset, facts?.fps ?? [30, 1], dir), dur - offset)) / 1000;
    if (!alt || seekable(s)) video.currentTime = s;
  };
  // each end of the device's range 5% in or out
  function reach(d) {
    if (!devNow) return false;
    const [lo, hi] = dev.range;
    if (d > 0 || hi - lo > 15) D.set('range', [Math.max(0, lo - 5 * d), Math.min(100, hi + 5 * d)]);
  }
  const speed = (d) => { const i = RATES.findIndex((r) => r >= rate); video.playbackRate = RATES[Math.min(RATES.length - 1, Math.max(0, (i < 0 ? RATES.length - 1 : i) + d))]; };
  // the frame on screen as a picture on the clipboard, read from the file again since what plays may be another server's
  async function copyFrame() {
    if (!vid?.blob) { say('Only a local video can be copied from'); return; }
    const { v, close } = frameVideo(vid.blob), at = video.currentTime;
    try {
      const png = new Promise((ok, no) => {
        v.onerror = () => no(new Error('no frame'));
        v.onloadedmetadata = () => { v.currentTime = at; };
        v.onseeked = () => { const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); c.toBlob((b) => (b ? ok(b) : no(new Error('no frame'))), 'image/png'); };
      });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      say('Frame copied');
    } catch { say('The frame could not be copied'); }
    finally { close(); }
  }
  let onTop = $state(false);
  async function pin() { try { await keepOnTop(!onTop); onTop = !onTop; say(onTop ? 'On top of other windows' : 'Not on top'); } catch { say('The window could not be kept on top'); } }
  // a right-click on the picture
  let menuAt = $state.raw(null);
  const menuItems = $derived(!menuAt ? [] : [
    { label: running ? 'Pause' : 'Play', key: label('play'), run: toggle, id: 'play' },
    { label: !loop ? 'Set loop start' : loop.b === null ? 'Set loop end' : 'Clear loop', key: label('loop'), run: () => act('loop'), id: 'loop' },
    { label: marks.some((m) => Math.abs(m - t) < 1000) ? 'Remove this moment' : 'Mark this moment', key: label('mark'), run: () => act('mark'), id: 'mark' },
    { label: 'Watched', key: label('seen'), on: seen, run: () => act('seen'), id: 'seen' },
    null,
    { label: 'Copy this frame', key: label('shot'), run: copyFrame, off: !vid?.blob, id: 'shot' },
    ...(desktop && !android ? [{ label: 'Keep on top', key: label('top'), on: onTop, run: pin, id: 'top' }] : []),
    { label: 'Full screen', key: label('full'), on: full, run: fullscreen, id: 'full' },
    { label: 'Mini player', key: label('mini'), run: toMini, id: 'mini' },
    null,
    { label: 'Details', key: label('details'), on: panel && !devOpen, run: details, id: 'details' },
    { label: 'Device', key: label('device'), on: devOpen, run: ACT.device, id: 'device' },
    { label: 'Settings', key: label('settings'), run: () => { setOpen = 'player'; }, id: 'settings' },
  ]);
  // the wheel over the picture; a touchpad sends many small ones, so they add up
  let rolled = 0;
  function wheel(e) {
    if (e.ctrlKey) { e.preventDefault(); const b = e.currentTarget.parentElement.getBoundingClientRect(); zoomTo(pic.zoom * 1.12 ** ((e.deltaMode ? e.deltaY * 33 : e.deltaY) / -50), e.clientX - b.left, e.clientY - b.top); return; }
    if (prefs.wheel === 'off') return;
    rolled += e.deltaMode ? e.deltaY * 33 : e.deltaY;
    if (Math.abs(rolled) < 60) return;
    const up = rolled < 0;
    rolled = 0;
    wake();
    act({ volume: ['louder', 'quieter'], seek: ['fwd', 'back'], speed: ['faster', 'slower'] }[prefs.wheel][up ? 0 : 1]);
  }
  const act = (id) => { if (ACT[id]() !== false && SAY[id]) say(SAY[id]()); };
  // Device lies over Details: asked for while Device is open, Details takes its place
  const details = () => { panel = devOpen || !panel; devOpen = false; };
  const ACT = {
    chapter: playing(() => toChapter(1)),
    chapterBack: playing(() => toChapter(-1)),
    subsEarlier: () => (video && view === 'player' && sub ? retimeSubs(delay - 100) : false),
    subsLater: () => (video && view === 'player' && sub ? retimeSubs(delay + 100) : false),
    zoomIn: playing(() => zoomTo(pic.zoom * 1.25)),
    zoomOut: playing(() => zoomTo(pic.zoom / 1.25)),
    zoomOff: playing(() => zoomTo(1)),
    turn: playing(() => setPic({ turn: (pic.turn + 90) % 360 })),
    mini: () => (mini ? toFull() : toMini()),
    play: playing(toggle),
    back: playing(() => seek(t - prefs.step * 1000)),
    fwd: playing(() => seek(t + prefs.step * 1000)),
    back1: playing(() => seek(t - 1000)),
    fwd1: playing(() => seek(t + 1000)),
    frameBack: playing(() => step(-1)),
    frame: playing(() => step(1)),
    slower: playing(() => speed(-1)),
    faster: playing(() => speed(1)),
    loop: playing(setLoop),
    louder: playing(() => volume(1)),
    quieter: playing(() => volume(-1)),
    mute: playing(() => (video.muted = !video.muted)),
    ahead: playing(() => setPref('ahead', prefs.ahead === 'always' ? 'controls' : 'always')),
    subs: playing(() => setPref('subs', !prefs.subs)),
    full: () => (view === 'player' ? fullscreen() : false),
    esc: () => (upNext ? (upNext = null, true) : more ? (closeMore(), true) : android && full ? (fullscreen(), true) : document.fullscreenElement ? (document.exitFullscreen(), true) : view === 'player' ? (leave(), true) : view === 'edit' ? (editor?.leave(), true) : false),
    script: () => nextScript(),
    peak: playing(() => nextPeak()),
    skip: playing(() => skipStill()),
    mark: () => (video && view === 'player' ? mark() : false),
    seen: () => (view === 'player' ? setSeen() : false),
    shot: () => { if (!video || view !== 'player') return false; copyFrame(); },
    top: () => { if (!desktop || android) return false; pin(); },
    help: () => { sheet = true; },
    moment: () => (video && view === 'player' ? nextMark() : false),
    next: () => jump(1),
    prev: () => jump(-1),
    details,
    search: async () => {
      if (view === 'library') return document.querySelector('[data-testid=lib-q]')?.focus();
      stashOpen = true;
      await tick();
      document.querySelector('[data-testid=stash-q]')?.focus();
    },
    open: () => input.click(),
    settings: () => { setOpen = 'look'; },
    device: () => { devOpen = !devOpen; },
    shorter: () => reach(-1),
    longer: () => reach(1),
    earlier: () => D.nudge(-1),
    later: () => D.nudge(1),
    softer: () => (devNow ? D.harder(-1) : false),
    harder: () => (devNow ? D.harder(1) : false),
  };
  // what a command did, said over the picture for a moment: those whose result is not on screen by itself
  const offsetNow = () => `Offset ${dev.offsetMs > 0 ? '+' : ''}${dev.offsetMs} ms`, reached = () => `Stroke ${dev.range[0]} to ${dev.range[1]}%`, loud = () => (video.muted ? 'Muted' : `Volume ${Math.round(video.volume * 100)}%`), rated = () => `${video.playbackRate}x`;
  // seeks pressed one after another add up while the word is on screen
  let gone = 0;
  const went = (d) => () => { gone = said && Math.sign(gone) === Math.sign(d()) ? gone + d() : d(); return `${gone > 0 ? '+' : '−'}${Math.abs(gone)} s`; };
  const SAY = {
    softer: () => `Intensity ${dev.intensity}%`, harder: () => `Intensity ${dev.intensity}%`,
    peak: () => 'Next fast part',
    fwd: went(() => prefs.step), back: went(() => -prefs.step), fwd1: went(() => 1), back1: went(() => -1),
    slower: rated, faster: rated, louder: loud, quieter: loud, mute: loud, shorter: reached, longer: reached, earlier: offsetNow, later: offsetNow,
    loop: () => (!loop ? 'Loop off' : loop.b === null ? `Loop from ${hms(loop.a)}` : `Loop ${hms(loop.a)} to ${hms(loop.b)}`),
    mark: () => (marks.includes(t) ? `Moment ${marks.indexOf(t) + 1} marked` : 'Mark removed'),
    subsEarlier: () => `Subtitles ${delay > 0 ? '+' : ''}${delay} ms`, subsLater: () => SAY.subsEarlier(),
    turn: () => (pic.turn ? `Turned ${pic.turn}°` : 'Not turned'),
    subs: () => (subs.length ? `Subtitles ${prefs.subs ? 'on' : 'off'}` : 'No subtitles'),
    seen: () => (seen ? 'Watched' : 'Not watched'),
    ahead: () => `Motion ahead: ${AHEAD[prefs.ahead].toLowerCase()}`,
    script: () => src.name,
  };
  let said = $state(''), hush;
  function say(text) { said = text; clearTimeout(hush); hush = setTimeout(() => (said = ''), 1100); }
  // stop all works in a field, over the Stash list or Settings and held down, as in Pawscript
  const ANYWHERE = new Set(['Shift+Escape', 'Pause', 'Shift+Pause']);
  // a closed Stash list keeps the focus until the next frame is drawn, and would take the key pressed meanwhile
  $effect(() => { const el = document.activeElement; if (!stashOpen && el?.closest('.stash-pane')) el.blur(); });
  // Not while typing in a field. A list keeps the arrows, Space and letters (it jumps to the option they start), a slider
  // the arrows and Space, a checkbox Space, and a button Space when Tab gave it focus (a mouse press never does). On the
  // video the table wins over its own controls.
  // What stops the device is heard before anything else on the page can take the key. Esc stops one that runs, whatever it closes
  // besides; the way out to the library has stopped it by itself.
  function onstop(e) {
    if (e.key && ANYWHERE.has(keyName(e))) { e.preventDefault(); D.stopAll(); return; }
    if (e.key === 'Escape' && (dev.enabled || dev.testing || dev.beat != null)) setTimeout(() => { if (dev.testing || dev.beat != null || (session.video && seenNow)) D.stopAll(); });
  }
  function onkey(e) {
    if (!e.key) return; // an autofill keydown has no key
    const el = e.target, name = keyName(e);
    if (ANYWHERE.has(name)) return; // onstop did it
    // 0 to 9: that many tenths into the video
    if (/^[0-9]$/.test(name) && !keymap.has(name) && view === 'player' && video && !stashOpen && !setOpen && !sheet && !e.altKey && !el.closest?.('select, textarea, input:not([type=range], [type=checkbox])')) { e.preventDefault(); seek((dur * Number(name)) / 10); wake(); say(name === '0' ? 'Start' : `${name}0%`); return; }
    const id = name === 'Escape' ? 'esc' : name.startsWith('pad:') ? name.slice(4) : keymap.get(name);
    // the editor has no player or library under it: only Esc (leave, or dismiss its prompt) acts there
    if (view === 'edit' && name !== 'Escape') return;
    if (sheet && id === 'help') { sheet = false; e.preventDefault(); return; }
    if (stashOpen || setOpen || sheet || e.altKey || !id || el.closest?.('textarea, input:not([type=range], [type=checkbox])')) return;
    if (el.closest?.('select') && (name.length === 1 || /^(Shift\+)?Arrow/.test(name))) return;
    if (el.closest?.('input[type=range]') && /^(Shift\+)?Arrow| /.test(name)) return;
    if (el.closest?.('button, input[type=checkbox]') && name === ' ') return;
    if (e.repeat && !REPEATS.has(id)) { if (name === ' ' && video) e.preventDefault(); return; }
    if (ACT[id]() !== false) { e.preventDefault(); if (view === 'player' && SAY[id]) say(SAY[id]()); }
    wake(); // the controls show what the key did
  }
  // A gamepad presses the same keys (lib/pad.js). A plays and pauses, and in the library opens the card that has the focus;
  // the arrows there start at the first card. In the player a button is its command, whatever key Settings gave that.
  function press(name) {
    if (name === 'Pause') { D.stopAll(); return; }
    if (setOpen || sheet) { if (name === 'Escape') { setOpen = ''; sheet = false; } return; }
    const el = document.activeElement ?? document.body, lib = view === 'library' && !stashOpen;
    if (name === 'a' && view !== 'player') { if (el.matches('button, [data-testid=card], .go')) el.click(); return; }
    if (lib && name.startsWith('Arrow') && !el.closest('.scroll')) { document.querySelector('.scroll [data-testid=card]')?.focus(); return; }
    const id = view === 'player' && !stashOpen ? commandOf(prefs.pad, name) : '';
    if (!id && name !== 'Escape' && (view === 'player' || !name.startsWith('Arrow'))) return;
    (view === 'player' ? document.body : el).dispatchEvent(new KeyboardEvent('keydown', { key: id ? `pad:${id}` : name, bubbles: true, cancelable: true }));
  }
  onMount(() => {
    const read = padReader();
    let id = 0;
    const poll = (ts) => { const pads = navigator.getGamepads().filter(Boolean); for (const k of read(pads, ts)) press(k); id = pads.length ? requestAnimationFrame(poll) : 0; };
    const on = () => { id ||= requestAnimationFrame(poll); };
    addEventListener('gamepadconnected', on);
    return () => { removeEventListener('gamepadconnected', on); cancelAnimationFrame(id); };
  });
  // The keyboard's media keys, a headset's buttons and the system's own media panel. The panel can show over the lock
  // screen, so it is told the app's name and never the title.
  onMount(() => {
    const m = navigator.mediaSession;
    if (!m || typeof MediaMetadata === 'undefined') return;
    m.metadata = new MediaMetadata({ title: 'PawPlayer' });
    const acts = { play: () => video?.play().catch(() => {}), pause: () => video?.pause(), stop: () => D.stopAll(), previoustrack: () => jump(-1), nexttrack: () => jump(1), seekbackward: () => ACT.back(), seekforward: () => ACT.fwd() };
    for (const [k, f] of Object.entries(acts)) try { m.setActionHandler(k, () => { if (seenNow) f(); }); } catch { /* not known here */ }
  });
  // F fills the screen with the whole page, so the device panel comes along; the desktop window goes full screen with it,
  // since a WebView only fills its own bounds
  let leaving = false; // out of full screen by a key or a button of ours; the browser takes Esc there for itself, so without it that was Esc
  // Android's WebView has no full screen for a page, so there the page takes the whole screen itself. It is a step in the
  // history, so the phone's Back leaves it
  const fullscreen = () => (android ? (full ? history.back() : (history.pushState(null, ''), full = true)) : document.fullscreenElement ? (leaving = true, document.exitFullscreen()) : appEl?.requestFullscreen().catch(() => {}));
  $effect(() => { if (android) phoneFull(full, seenRatio > 1); });
  $effect(() => { if (android && full && (view !== 'player' || stashOpen)) history.back(); });
  // the sound as it was last set, muted the first time
  const AUDIO = 'pawplayer.audio';
  function sound(v) {
    let a = null;
    try { a = JSON.parse(localStorage.getItem(AUDIO)); } catch { /* none kept */ }
    v.muted = a?.muted ?? true;
    v.volume = a?.volume ?? 1;
    muted = v.muted; vol = v.volume;
    return { destroy: () => release(v) }; // off the page, it lets go of its file
  }
  const keepSound = (e) => { muted = e.currentTarget.muted; vol = e.currentTarget.volume; localStorage.setItem(AUDIO, JSON.stringify({ muted, volume: vol })); };
  // the script picked last for each item (lib/load.js itemKey), so the item opens on it again; the index keeps it
  const recall = (s) => libState[itemKey(s)]?.pick ?? '';
  function pickSource(name) {
    if (name === src?.name) return; // the one playing: its controls stay as they are
    picked = name; opts = [];
    const k = itemKey(session);
    if (k) remember(k, { pick: name });
  }
  function nextScript() {
    if (sources.length > 1) pickSource(sources[(sources.indexOf(src) + 1) % sources.length].name);
  }
  const fromStash = (s) => { keepPos(); opening++; session = s; picked = recall(s); opts = []; chosen = ''; t = 0; duration = 0; alt = false; offset = 0; running = false; goes = true; stashOpen = mini = false; view = 'player'; played(null); };
  const clear = () => { mini = false; cover = null; session = emptySession(); picked = ''; opts = []; chosen = ''; t = 0; duration = 0; alt = false; offset = 0; running = false; };
  let swapped = ''; // the note that a fallback plays
  let failed = $state(''); // the video cannot be played, and why
  $effect(() => { url; failed = ''; waiting(false); });
  function videoError() { // the browser cannot decode the file: try the fallback once, else say so
    if (vid?.fallback && !alt) {
      alt = true;
      swapped = `${decoder} cannot decode the file, so Stash's MP4 transcode plays instead. For an H.264 file Stash copies the video instead of re-encoding it, so a seek starts on a keyframe and the script can be off from the picture by up to one keyframe interval.`;
      session = { ...session, notes: [...session.notes, swapped] };
      return;
    }
    const why = vid?.fallback ? `${decoder} cannot play ${vid.name}, neither the file nor Stash's MP4 transcode.` : `${decoder} cannot play ${vid?.name}.`;
    session = { ...session, notes: session.notes.filter((n) => n !== swapped) };
    failed = why + codecHint;
    cover = null;
    if (mini) toFull(); // it is said there
  }

  // the desktop app: the files it was started with ("Open with", a double-click), and the window title
  // a file opened from Explorer while the editor is open waits for it: with unsaved changes the editor asks first
  onMount(() => { if (dev.auto) D.connect(); });
  onMount(() => shellFiles((files, missing, paths, { preview, at, subs }) => {
    const notes = missing.map((m) => `${m}: there is no such file.`);
    const go = () => (preview ? openPreview(files, notes, at) : open(files, notes, null, paths, at, subs));
    if (view === 'edit' && editor) editor.leave(go); else go();
  }));
  // the editor: what plays is closed first, so the pack is not held open while Save replaces it
  function edit(target) {
    keepPos();
    opening++;
    busy = '';
    clear();
    editing = target;
    view = 'edit';
  }
  // Settings' Open first, Last played: the item played last opens, paused where it stopped, unless a file came first
  function loaded(recents) {
    if (prefs.openFirst === 'last' && view === 'library' && recents[0]) openItem(recents[0], null, false);
  }
  const title = $derived([session.pack?.manifest.title ?? session.video?.name ?? session.pack?.name, 'PawPlayer'].filter(Boolean).join(' – '));
  $effect(() => { document.title = title; setTitle(title); });
  // the player's heading: the pack's title, else the video's name; under it who made the script, or that it is a preview
  const heading = $derived(session.pack?.manifest.title ?? (session.video ? (videoType(session.video.name) ? session.video.name.replace(/\.[^.]+$/, '') : session.video.name) : row?.label ?? src?.name ?? ''));
  const row = $derived(rows.find((r) => r.name === src?.name));
  const byline = $derived(session.preview ? 'Preview from Pawscript' : row?.author ?? '');

  const devNow = $derived(dev.devices.find((d) => d.index === dev.deviceIndex));
  const status = $derived(busy || (view === 'library' ? 'Library' : view === 'edit' ? 'Editing' : session.preview ? ['Preview from Pawscript', session.video?.name].filter(Boolean).join(' · ') : session.video || sources.length ? [session.pack?.manifest.title ?? session.pack?.name, session.video?.name, src && `playing ${src.name}`].filter(Boolean).join(' · ') : 'Nothing open.'));
</script>

<svelte:document onfullscreenchange={() => { full = !!document.fullscreenElement; windowFullscreen(full); if (!full && !leaving) onstop({ key: 'Escape' }); leaving = false; }} />
<svelte:window
  oncontextmenu={(e) => !e.target.closest?.('input, textarea, [contenteditable]') && e.preventDefault()}
  onpopstate={() => { if (android) full = false; }}
  onpagehide={() => { keepPos(); D.stopAll(false, ''); }}
  onkeydown={onkey}
  onkeydowncapture={onstop}
  onblur={() => D.blurred()}
  onpointerover={(e) => { const b = e.target.closest?.('button'); if (b && !b.contains(e.relatedTarget)) { const r = b.getBoundingClientRect(); b.dataset.from = e.clientX > r.left + r.width / 2 ? 'right' : 'left'; } }}
  onmousedown={(e) => e.target.closest?.('button') && e.preventDefault()}
  ondragover={(e) => { e.preventDefault(); dragging = true; }}
  ondragleave={(e) => { if (!e.relatedTarget) dragging = false; }}
  ondrop={(e) => { e.preventDefault(); dragging = false; if (view !== 'edit' && e.dataTransfer?.files.length) open(e.dataTransfer.files); }} />

<div class="app" class:dragging class:full bind:this={appEl} style:--deck={deckW ? `min(${deckW}px, 60%)` : null}>
  {#snippet notes()}
    <span class="status" data-testid="status"><span class:unseen={view !== 'edit' && !stashOpen && !busy}>{status}</span> <span class="unseen">{failed}</span> {#if measuring}<span class="note">Measuring the video's shots to find where the bean lands in it…</span>{:else if match && !match.match}<span class="note">The video does not match this bean.</span>{/if}{#each session.notes as n}<span class={view === 'library' ? 'unseen' : 'note'}>{` ${n}`}</span>{/each}</span>
  {/snippet}
  {#snippet deviceButton()}
    <button class="devbtn" title="Device playback: connect, pick a device, its range, speed limit and offset{hint('device')}" aria-pressed={devOpen} class:live={dev.enabled} style:--at={dev.enabled ? sent ?? 0 : null} onclick={() => (devOpen = !devOpen)} data-testid="device-open">{#if devNow}<span>{devNow.name}:</span> <b>{dev.testing ? 'testing' : dev.enabled ? 'on' : 'off'}</b>{:else}{dev.status === 'on' ? 'No device' : 'Device'}{/if}</button>
    {#if dev.enabled || dev.testing}<button class="stop" title="Pause the video, stop every device and turn playback off (Shift+Esc, Pause)" onclick={() => D.stopAll()} data-testid="stop">Stop</button>{/if}
  {/snippet}
  {#snippet tools()}
    <button title="Open a .paw, .bean, .funscript or video file" onclick={() => input.click()}>Open file</button>
    {@render deviceButton()}
    <button title="Playback, cards, dither and keys{hint('settings')}" onclick={() => (setOpen = 'look')} data-testid="settings-open">Settings</button>
  {/snippet}
  <!-- Android's picker turns accept into MIME types; .paw, .bean and .funscript have none, so it would offer only videos -->
  <input bind:this={input} type="file" multiple hidden accept={android ? null : '.paw,.pawpack,.bean,.funscript,.mp4,.m4v,.mov,.webm,.mkv,.srt,.vtt'} onchange={(e) => { open(e.currentTarget.files); e.currentTarget.value = ''; }} data-testid="file-input" />
  <!-- the editor and Stash have a header of their own, with these at its right -->
  {#snippet aside()}
    {@render deviceButton()}
    <button title="Playback, cards, dither and keys" onclick={() => (setOpen = 'look')}>Settings</button>
  {/snippet}

  <!-- what went wrong, over whatever is on screen, until it is dealt with -->
  <div class="alerts" role="alert">
    {#if dev.warn && !devOpen}<div class="alert"><span data-testid="device-alert">{dev.note}</span><button onclick={() => (devOpen = true)}>Open Device</button></div>{/if}
    {#if view === 'library' && !stashOpen && session.notes.length}<div class="alert" data-testid="alert"><span>{session.notes.join(' ')}</span><button onclick={() => (session = emptySession())}>Dismiss</button></div>{/if}
  </div>
  {#if sheet}<Sheet {prefs} onclose={() => (sheet = false)} onchange={() => { sheet = false; setOpen = 'keys'; }} />{/if}
  {#if setOpen}<Settings {prefs} set={setPref} onall={(p) => { prefs = p; savePrefs(p); }} part={setOpen === 'look' ? '' : setOpen} onclose={() => (setOpen = '')} />{/if}
  {#if devOpen}<div class="device-pane"><Device {dev} {D} {plan} {t} {sent} keys={offsetKeys} {hint} scripted={names} playing={running} onclose={() => (devOpen = false)} /></div>{/if}
  {#if devOpen || (panel && view === 'player' && !small)}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
    <div class="widen" role="separator" aria-orientation="vertical" aria-label="Width of the side panel" aria-valuenow={Math.round(deckW)} tabindex="0" title="Drag to resize, double-click for the first width" data-testid="grip"
      onpointerdown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }} onpointermove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && widen(appEl.getBoundingClientRect().right - e.clientX)} onpointerup={() => setPref('deck', deckW)}
      ondblclick={() => { deckW = 0; setPref('deck', 0); }} onkeydown={(e) => { const d = { ArrowLeft: 16, ArrowRight: -16 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); widen(e.currentTarget.getBoundingClientRect().right * -1 + appEl.getBoundingClientRect().right + d); setPref('deck', deckW); } }}></div>
  {/if}
  <div class="stash-pane edit-pane" style:display={stashOpen ? null : 'none'}><Stash open={stashOpen} onopen={fromStash} onclose={() => (stashOpen = false)} tools={aside} /></div>
  <div class="lib-pane" style:display={stashOpen || view !== 'library' ? 'none' : null}><Library active={view === 'library' && !stashOpen} {libState} details={prefs.card} {hint} onopen={(item, frame, list, at) => { queue = list; openItem(item, frame, true, at); }} onloaded={loaded} onedit={edit} onstate={(next) => { libState = { ...libState, ...next }; saveState(libState); }} onstash={() => (stashOpen = true)} {tools} {notes} /></div>
  {#if view === 'edit' && editing}<div class="edit-pane" style:display={stashOpen ? 'none' : null}>{#await import('./Edit.svelte') then { default: Edit }}<Edit bind:this={editor} target={editing} onclose={() => { editing = null; view = 'library'; }} tools={aside} {keymap} />{/await}</div>{/if}
  <main class="screen {small ? prefs.mini.at : ''}" class:mini={small} class:panel={!small && (panel || devOpen)} class:quiet bind:this={screenEl} style:display={small || (view === 'player' && !stashOpen) ? null : 'none'} style:--mini="{prefs.mini.w}px" style:--ratio={seenRatio || 16 / 9}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <section class="stage" class:slim={stageW <= 43.75 * REM} class:laned={lane} class:zoomed class:keep={zoomed && prefs.ahead === 'always'} class:footed={footStays} bind:clientWidth={stageW} bind:clientHeight={stageH} style:--foot="{footH}px" style:--tall="{prefs.tall}px" oncontextmenu={(e) => { if (session.video && !e.target.closest('input, .options, .box')) { e.preventDefault(); menuAt = { x: e.clientX, y: e.clientY }; } }} onpointermove={(e) => e.pointerType !== 'touch' && wake()} onpointerdown={() => (wasQuiet = quiet)}>
      {#if prefs.glow && barred && !full && video}<Glow film={video} playing={running} />{/if}
      {#if session.video}
        <!-- svelte-ignore a11y_media_has_caption, a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <video bind:this={video} use:sound use:hand class="film" class:held={pic.zoom > 1} style:object-fit={laid ? 'contain' : prefs.fit} style:object-position={ratio && !laid && prefs.fit === 'contain' ? `50% ${room.top}px` : null} style:transform={laid?.transform} style:clip-path={laid?.clip} style:filter={filter || null}
          src={url} preload="auto" onwheel={wheel} onclick={tap} ondblclick={dbl} onresize={(e) => (ratio = e.currentTarget.videoWidth / e.currentTarget.videoHeight || 0)}
          onplay={() => { running = true; over0 = false; wake(); }} onpause={() => { running = false; waiting(false); keepPos(); }} onvolumechange={keepSound} onratechange={(e) => (rate = e.currentTarget.playbackRate)} onended={ended} onerror={videoError}
          onloadeddata={firstFrame} onseeking={() => (over0 = false)} onseeked={() => { waiting(false); firstFrame(); }} onwaiting={() => waiting(true)} onplaying={() => waiting(false)}
          ontimeupdate={() => { if (document.hidden && vclock) { t = offset + Math.round(vclock.now(performance.now())); round(); } }}
          onloadedmetadata={(e) => { duration = Math.round(e.currentTarget.duration * 1000); audio = audioList(e.currentTarget); if (resume) { seek(resume); resume = 0; } if (goes) { goes = false; e.currentTarget.play().catch(() => {}); } }}></video>
        {#if sub && video}{#key sub}<Subs film={video} vtt={toVtt(sub.text)} delay={delay - offset} look={prefs.cue} bottom={small ? 8 : subsAt.bottom} top={small ? 8 : subsAt.top} />{/key}{/if}
      {:else}
        <div class="drop" class:busy class:covered={!!cover}>{busy || (sources.length ? 'No video yet. Add the video this script belongs to.' : android ? 'Open a .paw, or a .bean or .funscript together with its video, or open a scene from Stash.' : 'Drop a .paw, a .bean, a .funscript or a video here, or open a scene from Stash.')}</div>
      {/if}

      {#if cover && !shown}
        <div class="cover" aria-hidden="true" out:fade={{ duration: calm() ? 0 : 120 }} data-testid="cover">{#if typeof cover === 'string'}<img src={cover} alt="" style:object-fit={laid ? 'contain' : prefs.fit} style:object-position={!laid && prefs.fit === 'contain' ? `50% ${room.top}px` : null} style:transform={laid?.transform} style:clip-path={laid?.clip} style:filter={filter || null}
          onload={(e) => { if (!duration) ratio = e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || ratio; }} />{:else}<span use:put={cover} style:transform={laid?.transform} style:clip-path={laid?.clip} style:filter={filter || null}></span>{/if}</div>
      {/if}
      {#if waits && !failed}<p class="loading0" role="status" data-testid="wait">Loading</p>{/if}

      {#if failed}
        <div class="box" data-testid="failed">
          <h2>This video cannot be played</h2>
          <p>{failed}</p>
          <div class="row">{#if scans && current}<button onclick={() => edit(current)}>{session.pack ? 'Edit pack' : 'Make a pack'}</button>{/if}<button onclick={toLibrary}>Back to the library</button></div>
        </div>
      {:else if upNext}
        <div class="box next" data-testid="up-next">
          {#await thumbOf(upNext) then u}{#if u}<img src={u} alt="" />{/if}{/await}
          <p>Next</p>
          <h2>{upNext.title}</h2>
          <i style:--tile={nextTile.url} style:--tile-size="{nextTile.size}px" style:animation-duration="{NEXT_MS}ms"></i>
          <div class="row"><button class="go" onclick={() => jump(1)}>Play now</button><button onclick={() => (upNext = null)}>Cancel</button></div>
        </div>
      {/if}

      <div class="over head0" class:clear={headStays} bind:offsetHeight={headH} {...hold}>
        <button class="icon" title="Back to the library (Esc)" aria-label="Back to the library" onclick={leave} data-testid="to-library"><Glyph name="back" /></button>
        <div class="title">
          {#if heading}<h1><Title text={heading} sizes={[40, 28, 21]} share={t / dur} speeds={buckets} /></h1>{/if}
          {#if byline}<p>{byline}</p>{/if}
          {@render notes()}
        </div>
        {#if !sources.length && !session.video && !busy}<button title="Open a .paw, .bean, .funscript or video file{hint('open')}" onclick={() => input.click()}>Open file</button>{/if}
        {#if session.video}<button class="icon" title="Mini player over the library{hint('mini')}" aria-label="Mini player" onclick={toMini} data-testid="to-mini"><Glyph name="mini" /></button>{/if}
        {@render deviceButton()}
        {#if session.video || sources.length}<button title="Scripts, controls, motion and metadata{hint('details')}" aria-pressed={panel && !devOpen} onclick={details} data-testid="panel">Details</button>{/if}
      </div>

      {#if lane && !zoomed}<div class="ahead" class:stay={prefs.ahead === 'always'} bind:clientHeight={laneH} {...hold}><Ahead pts={coming.pts} want={coming.want} {t} {pos} span={prefs.span} cells={prefs.cells} film={video} hint={hint('ahead')} onscrub={scrub} onspan={(s) => setPref('span', s)} /></div>{/if}

      {#if more === 'motion' && sources.length}
        <div class="over options" role="group" aria-label="Motion" {...hold} data-testid="motion"><Motion {dev} {D} {own} {prefs} set={setPref} {hint} shift={itemKey(session) ? shift : null} onshift={retime} /></div>
      {:else if more === 'options' && session.video}
        <div class="over options" role="group" aria-label="Options" {...hold} data-testid="options"><Options bind:tab={optTab} {video} {rate} {rates} {prefs} set={setPref} {hint} {act} {loop} {marks} {t} {seen} {sleep} onsleep={setSleep} bind:audio {sub} {subs} onsubs={pickSubs} delay={itemKey(session) ? delay : null} ondelay={retimeSubs} {pic} onpic={setPic} onborders={vid?.blob ? borders : null} onzoom={(z) => zoomTo(z)} onopen={() => input.click()} /></div>
      {/if}

      {#if prefs.sim && K.length}<Sim at={dev.enabled && sent !== null ? sent : (pos ?? 0) / 1000} place={prefs.simAt} onplace={(p) => setPref('simAt', p)} />{/if}
      {#if blip}{#key blip}<span class="blip" aria-hidden="true" onanimationend={() => (blip = null)}><Glyph name={blip.name} size={45} /></span>{/key}{/if}
      {#if said}<p class="flash" role="status" data-testid="said">{said}</p>{/if}

      {#if still && session.video && !more && !upNext && !failed}<button class="skip" title="The script does nothing here. Skip to 2 s before its next move{hint('skip')}" onclick={skipStill} data-testid="skip">Skip to {hms(still.b - 2000)}</button>{/if}

      {#if session.video || sources.length}
        <div class="over foot" class:clear={footStays} bind:offsetHeight={footH} {...hold}>
          <Timeline {K} {marks} {loop} {buckets} {lanes} {t} {dur} film={alt || !duration ? '' : url} onscrub={scrub} ongo={(ms) => { seek(ms); t = ms; }} zoom={zoomed ? around : null} secs={prefs.span} onspan={(d) => { const s = SPANS[SPANS.indexOf(prefs.span) + d]; if (s) setPref('span', s); }} bind:tall={() => laneH, (h) => { if (zoomed) laneH = h; }} />
          {#snippet around(now, ms)}<Ahead inset {now} pts={coming.pts} want={coming.want} {t} {pos} span={ms / 1000} cells={prefs.cells} film={video} hint={hint('ahead')} onscrub={scrub} onspan={(s) => setPref('span', s)} />{/snippet}
          <Transport {video} {running} {t} {dur} {rate} {rates} {vol} {muted} {loop} {marks} {sources} {src} {rows} {place} queue={queue.length} first={!beside(-1)} last={!beside(1)} {prefs} {full} set={setPref} {more} onmore={openMore} {hint} {act} subs={!!subs.length} sub={!!sub} again={over0} {sleep} copies={!!vid?.blob} {onTop} onscript={pickSource} />
        </div>
      {/if}
      {#if small}<Mini box={screenEl} title={heading} {running} share={t / dur} at={prefs.mini} {hint} onplace={(at, was = screenEl.getBoundingClientRect()) => { setPref('mini', at); glide(was); }} onplay={toggle} onfull={toFull} onclose={toLibrary} />{/if}
    </section>

    <aside class="side">
      {#if src}<Details open={panel && view === 'player'} {session} {sources} {src} {rows} {facts} {match} {docs} {run} {names} {chan} {K} t={panel ? t : 0} pos={panel ? pos : null} ups={panel ? ups : 0} {dur} {buckets} {dev} {offsetKeys} {marks} {chapters} {hint} bind:opts next={rest6} left={queue.length - place - 1} onpick={pickSource} onchannel={(n) => (chosen = n)} onseek={(ms) => { seek(ms); t = ms; }} onjump={jump} onedit={scans && current ? () => edit(current) : null} />
      {:else if session.video}
        <div class="empty"><p>No script yet. {android ? 'Open' : 'Drop'} a .bean, a .funscript or a .paw pack.</p><button onclick={() => input.click()}>Open file</button></div>
      {/if}
    </aside>
  </main>
  {#if menuAt}<PlayerMenu x={menuAt.x} y={menuAt.y} items={menuItems} onclose={() => (menuAt = null)} />{/if}
</div>
