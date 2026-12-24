<script>
  import { addFiles, pickAfter, emptySession, sourcesOf, docsOf, evaluateSource, matchReport, videoFacts, scriptRows, itemKey, mapSource, videoType } from './lib/load.js';
  import { scanShots } from './lib/align.js';
  import { matchBean } from './vendor/paw.js';
  import { videoClock, frameStep } from './lib/clock.js';
  import { AHEAD, ENDS, FITS, SPANS, TALL, loadPrefs, savePrefs } from './lib/prefs.js';
  import { REPEATS, COMMANDS, keyName, keyLabel, keyOf, bound } from './lib/keys.js';
  import { pictureRoom } from './lib/room.js';
  import { INTERP, quietParts } from './lib/interp.js';
  import { isSubs, toVtt, subsLabel, audioList, pickAudio } from './lib/tracks.js';
  import { padReader } from './lib/pad.js';
  import { ditherTile, ditherVars, lineAt } from './lib/dither.js';
  import { applyLook } from './lib/look.js';
  import PlayerMenu from './PlayerMenu.svelte';
  import Glow from './Glow.svelte';
  import Queue from './Queue.svelte';
  import Sim from './Sim.svelte';
  import { thumbOf } from './lib/thumbs.js';
  import { positionAt, heatBuckets, sectionLanes, motionEnd, scriptStats, clock, hms } from './lib/play.js';
  import Timeline from './Timeline.svelte';
  import Ahead from './Ahead.svelte';
  import Bar from './Bar.svelte';
  import Glyph from './Glyph.svelte';
  import Title from './Title.svelte';
  import Strip from './Strip.svelte';
  import Controls from './Controls.svelte';
  import Meta from './Meta.svelte';
  import Stash from './Stash.svelte';
  import Library from './Library.svelte';
  import Device from './Device.svelte';
  import Edit from './Edit.svelte';
  import Settings from './Settings.svelte';
  import { devicePlayer } from './lib/device.js';
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import { mediaUrl, freeUrl, release, frameVideo } from './lib/file.js';
  import { shellFiles, filesAt, setTitle, windowFullscreen, keepOnTop, desktop, android, decoder, codecHint } from './lib/desktop.js';
  import { saveState, resumeAt, atEnd, isSeen, cardOf, loadState, scans } from './lib/library.js';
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
  let panel = $state(prefs.details); // Details, the side panel, is open
  let view = $state('library');      // 'library', 'player' or 'edit'; a file opened any way goes to the player
  let current = $state.raw(null);    // {paths, title} of what plays, when its files are known by path: it can be edited
  let editing = $state.raw(null);    // {paths, title, stash} in the editor: a pack or video by its paths, a Stash scene's tags alone
  let editor = $state(null);
  let devOpen = $state(false);       // the device panel is open
  let setOpen = $state('');          // Settings is open, at this part
  let more = $state('');             // what is open over the player's controls: 'motion', 'options' or nothing
  let vclock = null;                 // the video's clock (lib/clock.js), which the device reads too
  let libState = $state.raw({});     // per item key {pick, pos, played}: the index keeps it (lib/library.js)
  let resume = 0;                    // ms to seek to once the video has its length, for an item opened from the library
  // the kept state, read before any file opens so the item opens on its pick
  const stateRead = loadState().then((s) => { libState = { ...s, ...libState }; }, () => {});
  let input, appEl, screenEl;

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
  const lanes = $derived(sectionLanes(docs.flatMap((d) => d.sections || [])));
  const rows = $derived(scriptRows(sources, facts));
  // every script's speeds over this film, for the list in Details: each as it opens, at its own defaults
  const strips = $derived(panel ? sources.map((s) => {
    try {
      const m = s.kind === 'bean' && facts ? matchReport(s.bean, facts) : null, c = evaluateSource(m?.match ? mapSource(s, m, facts.durationMs) : s, []).channels;
      return heatBuckets(c.stroke ?? Object.values(c)[0], dur, 300);
    } catch { return []; }
  }) : []);
  const stats = $derived(panel ? scriptStats(K) : null);
  let listW = $state(0);
  const played01 = $derived(Math.round((t / dur) * 150) / 150);

  $effect(() => { const u = url; return () => freeUrl(u); });
  $effect(() => { // the playhead reads the one clock (lib/clock.js) on every animation frame
    if (!video) return;
    const clock = (vclock = videoClock(video));
    let id;
    const draw = (ts) => { t = offset + Math.round(clock.now(ts)); round(); id = requestAnimationFrame(draw); };
    draw(performance.now());
    return () => { cancelAnimationFrame(id); clock.stop(); if (vclock === clock) vclock = null; };
  });
  // Device playback (lib/device.js) reads the same clock every 5 ms, and the picked script's stroke channel. Out of the
  // player there is nothing to play, so it stops.
  let dev = $state.raw(null), rate = $state(1);
  const D = devicePlayer({
    // src: the url, which a new video, pack or Stash transcode (a strip seek on one) changes, together with offset
    transport: (now) => (video && vclock && view === 'player' ? { src: url, playing: !video.paused, rate: video.playbackRate, mediaMs: offset + vclock.now(now) } : null),
    channel: (name) => channels[name] ?? null,
    pause: () => { upNext = null; video?.pause(); },
    onChange: (s) => { dev = s; },
  });
  dev = D.state;
  // what the device will do with this script at this speed, and where that has it now (0..1): the scope and the meters show it
  const plan = $derived(dev && (devOpen || dev.enabled) ? D.plan(channels.stroke, rate) : null);
  const sent = $derived(plan ? lineAt(plan.pts, t) : null);
  // the strokes ahead: what the device will do while it plays them, else the script along the curve chosen in Motion
  const coming = $derived(plan && dev.enabled && chan === 'stroke' ? plan : { pts: (dev, D.curve(K, rate)), want: null });
  const own = $derived((dev, D.own()));
  const lane = $derived(prefs.ahead !== 'off' && K.length > 1);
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
    stashOpen = false;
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
    stashOpen = false;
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
    const me = ++opening;
    keepPos();
    grow(frame);
    aim = item.key;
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
    if (loop?.b) { seek(loop.a); video.play().catch(() => {}); }
    else if (prefs.end === 'repeat') { seek(0); video.play().catch(() => {}); }
    else if (prefs.end === 'next') upNext = beside(1);
  }
  $effect(() => { if (!upNext) return; const id = setTimeout(() => jump(1), NEXT_MS); return () => clearTimeout(id); });
  $effect(() => { if (view !== 'player' || running) upNext = null; }); // played on, sought back or left: it stays

  // the card's frame grows into the video's place as the player opens: a copy of it, moved on the compositor, then gone
  async function grow(frame) {
    if (!frame || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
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
      { transform: `translate(${x - a.left}px, ${y - a.top}px) scale(${k})`, opacity: 0 },
    ], { duration: 420, easing: 'cubic-bezier(.2, .7, .2, 1)' }).finished.finally(() => ghost.remove());
  }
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
  $effect(() => { if (view !== 'player') return; const id = setInterval(keepPos, 10000); return () => clearInterval(id); });
  function toLibrary() {
    keepPos();
    opening++; // an open still on its way is dropped
    busy = '';
    clear();
    view = 'library';
  }
  const startAt = (u, ms) => (ms ? `${u}${u.includes('?') ? '&' : '?'}start=${ms / 1000}` : u);
  function seek(ms) {
    ms = Math.round(Math.max(0, Math.min(ms, dur)));
    if (!video) { t = ms; return; }
    if (!alt) { video.currentTime = ms / 1000; return; }
    if (ms === offset) { video.currentTime = 0; return; } // the same transcode, from its first frame
    // the transcode has no byte ranges, so Stash starts a new one at ms; it plays on if it was playing
    if (!video.paused) video.addEventListener('loadeddata', () => video.play(), { once: true });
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
  // ---- the tracks: the audio the engine lists, and the subtitle files opened or found beside the video ----
  // ponytail: on a Stash transcode started by a seek the subtitles run from its first frame; shift them if anyone uses both
  let audio = $state.raw([]), subName = $state('');
  const sub = $derived(prefs.subs ? session.subs?.find((s) => s.name === subName) ?? session.subs?.[0] ?? null : null);
  const subUrl = $derived(sub ? URL.createObjectURL(new Blob([toVtt(sub.text)], { type: 'text/vtt' })) : '');
  $effect(() => { const u = subUrl; return () => { if (u) URL.revokeObjectURL(u); }; });
  function pickSubs(name) { if (name) subName = name; setPref('subs', !!name); }
  let textTrack = null;
  // above what lies over the picture: the controls while they show, and the strokes ahead. A line is 5.3% of the height
  const placeSubs = () => { const over = quiet && !footStays ? (lane && prefs.ahead === 'always' ? laneH + 16 : 0) : Math.max(footH - 3 * REM, 0); for (const c of textTrack?.cues ?? []) c.line = -1 - Math.ceil(over / ((screenEl?.querySelector('.stage').clientHeight || 900) * 0.053)); };
  function subtitles(node) { textTrack = node.track; textTrack.mode = 'showing'; node.onload = placeSubs; return { destroy() { textTrack = null; } }; }
  $effect(() => { quiet; footStays; footH; laneH; lane; prefs.ahead; placeSubs(); });
  // ---- the picture: kept with the item, but for Fit or Fill, which is every video's ----
  const PLAIN = { brightness: 1, contrast: 1, saturate: 1 };
  let pic = $state.raw(PLAIN);
  const filter = $derived(Object.keys(PLAIN).filter((k) => pic[k] !== 1).map((k) => `${k}(${pic[k]})`).join(' '));
  function keepPic() { const k = itemKey(session); if (k) remember(k, { pic: filter ? pic : undefined }); }
  $effect(() => { vid; untrack(() => { loop = null; audio = []; pic = { ...PLAIN, ...libState[itemKey(session)]?.pic }; }); });

  // The controls lie over the video. While it plays they go prefs.hide s after the last movement or key, unless the pointer is on
  // them, a list or the device panel is open, or the device needs a word. A finger's tap shows and hides them.
  let running = $state(false), idle = $state(false), over = $state(false), rest;
  const quiet = $derived(view === 'player' && running && idle && !over && !devOpen && !more && !menuAt && !dev.warn);
  // where the picture sits, and what may stay on screen because it covers none of it. Full screen hides everything. The 3rem
  // and 4rem are the shade over the controls and under the title (app.css), which may lie on the picture
  const REM = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const room = $derived(pictureRoom({ w: stageW, h: stageH, ratio: prefs.fit === 'contain' ? ratio : 0, foot: footH - 3 * REM, head: headH - 4 * REM, lane: lane && prefs.ahead === 'always' }));
  const barred = $derived(!!ratio && prefs.fit === 'contain' && Math.abs(stageW / stageH / ratio - 1) > 0.01); // black beside the picture
  const footStays = $derived(room.foot && !full), headStays = $derived(room.head && !full);
  function wake() {
    idle = false;
    clearTimeout(rest);
    if (prefs.hide) rest = setTimeout(() => { if (document.activeElement?.matches('select')) wake(); else idle = true; }, prefs.hide * 1000);
  }
  // Options closed under the pointer say nothing of it leaving
  $effect(() => { if (!more) tick().then(() => { over = !!screenEl?.querySelector('.head0:hover, .foot:hover, .ahead:hover'); }); });
  let wasQuiet = false;
  function tap(e) {
    if (more) { more = ''; return; }
    if (e.pointerType === 'touch') { if (wasQuiet) wake(); else idle = true; } else toggle();
  }
  let blip = $state.raw(null); // play or pause, over the picture for a moment
  const toggle = () => { if (!video) return; blip = { name: video.paused ? 'play' : 'pause' }; video.paused ? video.play().catch(() => {}) : video.pause(); };
  const hold = { onpointerenter: (e) => { over = e.pointerType !== 'touch'; }, onpointerleave: () => { over = false; } };
  let vol = $state(1), muted = $state(false);
  const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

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
    null,
    { label: 'Details', key: label('details'), on: panel && !devOpen, run: details, id: 'details' },
    { label: 'Device', key: label('device'), on: devOpen, run: ACT.device, id: 'device' },
    { label: 'Settings', key: label('settings'), run: () => { setOpen = 'player'; }, id: 'settings' },
  ]);
  // the wheel over the picture; a touchpad sends many small ones, so they add up
  let rolled = 0;
  function wheel(e) {
    if (prefs.wheel === 'off' || e.ctrlKey) return;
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
    esc: () => (upNext ? (upNext = null, true) : more ? (more = '', true) : document.fullscreenElement ? (document.exitFullscreen(), true) : view === 'player' ? (toLibrary(), true) : view === 'edit' ? (editor?.leave(), true) : false),
    script: () => nextScript(),
    peak: playing(() => nextPeak()),
    skip: playing(() => skipStill()),
    mark: () => (video && view === 'player' ? mark() : false),
    seen: () => (view === 'player' ? setSeen() : false),
    shot: () => { if (!video || view !== 'player') return false; copyFrame(); },
    top: () => { if (!desktop || android) return false; pin(); },
    help: () => { setOpen = 'keys'; },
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
  };
  // what a command did, said over the picture for a moment: those whose result is not on screen by itself
  const offsetNow = () => `Offset ${dev.offsetMs > 0 ? '+' : ''}${dev.offsetMs} ms`, reached = () => `Stroke ${dev.range[0]} to ${dev.range[1]}%`, loud = () => (video.muted ? 'Muted' : `Volume ${Math.round(video.volume * 100)}%`), rated = () => `${video.playbackRate}x`;
  // seeks pressed one after another add up while the word is on screen
  let gone = 0;
  const went = (d) => () => { gone = said && Math.sign(gone) === Math.sign(d()) ? gone + d() : d(); return `${gone > 0 ? '+' : '−'}${Math.abs(gone)} s`; };
  const SAY = {
    peak: () => 'Next fast part',
    fwd: went(() => prefs.step), back: went(() => -prefs.step), fwd1: went(() => 1), back1: went(() => -1),
    slower: rated, faster: rated, louder: loud, quieter: loud, mute: loud, shorter: reached, longer: reached, earlier: offsetNow, later: offsetNow,
    loop: () => (!loop ? 'Loop off' : loop.b === null ? `Loop from ${hms(loop.a)}` : `Loop ${hms(loop.a)} to ${hms(loop.b)}`),
    mark: () => (marks.includes(t) ? `Moment ${marks.indexOf(t) + 1} marked` : 'Mark removed'),
    subs: () => (session.subs?.length ? `Subtitles ${prefs.subs ? 'on' : 'off'}` : 'No subtitles'),
    seen: () => (seen ? 'Watched' : 'Not watched'),
    ahead: () => `Motion ahead: ${AHEAD[prefs.ahead].toLowerCase()}`,
    script: () => src.name,
  };
  // what the bar can hold as a button: its key in prefs.bar, the command, the glyph, whether it is on
  const QUICK = [['loop', 'loop', 'loop', () => !!loop], ['mark', 'mark', 'mark', () => marks.some((m) => Math.abs(m - t) < 1000)], ['subs', 'subs', 'subs', () => !!sub], ['shot', 'shot', 'shot', () => undefined], ['top', 'top', 'top', () => onTop]];
  let said = $state(''), hush;
  function say(text) { said = text; clearTimeout(hush); hush = setTimeout(() => (said = ''), 1100); }
  // stop all works in a field, over the Stash list or Settings and held down, as in Pawscript
  const ANYWHERE = new Set(['Shift+Escape', 'Pause', 'Shift+Pause']);
  // a closed Stash list keeps the focus until the next frame is drawn, and would take the key pressed meanwhile
  $effect(() => { const el = document.activeElement; if (!stashOpen && el?.closest('.stash-pane')) el.blur(); });
  // Not while typing in a field. A list keeps the arrows, Space and letters (it jumps to the option they start), a slider
  // the arrows and Space, a checkbox Space, and a button Space when Tab gave it focus (a mouse press never does). On the
  // video the table wins over its own controls.
  function onkey(e) {
    if (!e.key) return; // an autofill keydown has no key
    const el = e.target, name = keyName(e);
    if (ANYWHERE.has(name)) { e.preventDefault(); D.stopAll(); return; }
    // 0 to 9: that many tenths into the video
    if (/^[0-9]$/.test(name) && !keymap.has(name) && view === 'player' && video && !stashOpen && !setOpen && !e.altKey && !el.closest?.('select, textarea, input:not([type=range], [type=checkbox])')) { e.preventDefault(); seek((dur * Number(name)) / 10); wake(); say(name === '0' ? 'Start' : `${name}0%`); return; }
    const id = name === 'Escape' ? 'esc' : name.startsWith('pad:') ? name.slice(4) : keymap.get(name);
    // the editor has no player or library under it: only Esc (leave, or dismiss its prompt) acts there
    if (view === 'edit' && name !== 'Escape') return;
    if (stashOpen || setOpen || e.altKey || !id || el.closest?.('textarea, input:not([type=range], [type=checkbox])')) return;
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
    if (setOpen && name === 'Escape') { setOpen = ''; return; }
    const el = document.activeElement ?? document.body, lib = view === 'library' && !stashOpen;
    if (name === 'a' && view !== 'player') { if (el.matches('button, [data-testid=card], .go')) el.click(); return; }
    if (lib && name.startsWith('Arrow') && !el.closest('.scroll')) { document.querySelector('.scroll [data-testid=card]')?.focus(); return; }
    const key = name === 'a' ? ' ' : name, id = view === 'player' && Object.keys(COMMANDS).find((c) => COMMANDS[c][1] === key);
    (view === 'player' ? document.body : el).dispatchEvent(new KeyboardEvent('keydown', { key: id ? `pad:${id}` : key, bubbles: true, cancelable: true }));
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
    for (const [k, f] of Object.entries(acts)) try { m.setActionHandler(k, () => { if (view === 'player') f(); }); } catch { /* not known here */ }
  });
  // F fills the screen with the whole page, so the device panel comes along; the desktop window goes full screen with it,
  // since a WebView only fills its own bounds
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : appEl?.requestFullscreen().catch(() => {}));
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
  const matchWord = { exact: 'exact match', coarse: 'coarse match', perceptual: 'matched by shots', null: 'no match' };
  const fromStash = (s) => { keepPos(); opening++; session = s; picked = recall(s); opts = []; chosen = ''; t = 0; duration = 0; alt = false; offset = 0; running = false; goes = true; stashOpen = false; view = 'player'; played(null); };
  const clear = () => { session = emptySession(); picked = ''; opts = []; chosen = ''; t = 0; duration = 0; alt = false; offset = 0; running = false; };
  let swapped = ''; // the note that a fallback plays
  let failed = $state(''); // the video cannot be played, and why
  $effect(() => { url; failed = ''; });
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
  const heading = $derived(session.pack?.manifest.title ?? (session.video ? (videoType(session.video.name) ? session.video.name.replace(/\.[^.]+$/, '') : session.video.name) : src?.name ?? ''));
  const row = $derived(rows.find((r) => r.name === src?.name));
  const byline = $derived(session.preview ? 'Preview from Pawscript' : row?.author ?? '');

  const devNow = $derived(dev.devices.find((d) => d.index === dev.deviceIndex));
  const status = $derived(busy || (view === 'library' ? 'Library' : view === 'edit' ? 'Editing' : session.preview ? ['Preview from Pawscript', session.video?.name].filter(Boolean).join(' · ') : session.video || sources.length ? [session.pack?.manifest.title ?? session.pack?.name, session.video?.name, src && `playing ${src.name}`].filter(Boolean).join(' · ') : 'Nothing open.'));
</script>

<svelte:document onfullscreenchange={() => { full = !!document.fullscreenElement; windowFullscreen(full); }} />
<svelte:window
  oncontextmenu={(e) => !e.target.closest?.('input, textarea, [contenteditable]') && e.preventDefault()}
  onpagehide={() => { keepPos(); D.stopAll(false, ''); }}
  onkeydown={onkey}
  onblur={() => D.blurred()}
  onpointerover={(e) => { const b = e.target.closest?.('button'); if (b && !b.contains(e.relatedTarget)) { const r = b.getBoundingClientRect(); b.dataset.from = e.clientX > r.left + r.width / 2 ? 'right' : 'left'; } }}
  onmousedown={(e) => e.target.closest?.('button') && e.preventDefault()}
  ondragover={(e) => { e.preventDefault(); dragging = true; }}
  ondragleave={(e) => { if (!e.relatedTarget) dragging = false; }}
  ondrop={(e) => { e.preventDefault(); dragging = false; if (view !== 'edit' && e.dataTransfer?.files.length) open(e.dataTransfer.files); }} />

<div class="app" class:dragging bind:this={appEl}>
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
  {#if view === 'edit' || stashOpen}
    <header class="top">
      <h1 class="mark">PawPlayer</h1>
      {@render tools()}
      <button title="List the scenes of a Stash server and play one with its beans" onclick={() => (stashOpen = !stashOpen)} data-testid="stash-open">{stashOpen ? 'Close Stash' : 'Open from Stash'}</button>
      {@render notes()}
    </header>
  {/if}

  <!-- what went wrong, over whatever is on screen, until it is dealt with -->
  <div class="alerts" role="alert">
    {#if dev.warn && !devOpen}<div class="alert"><span data-testid="device-alert">{dev.note}</span><button onclick={() => (devOpen = true)}>Open Device</button></div>{/if}
    {#if view === 'library' && !stashOpen && session.notes.length}<div class="alert" data-testid="alert"><span>{session.notes.join(' ')}</span><button onclick={() => (session = emptySession())}>Dismiss</button></div>{/if}
  </div>
  {#if setOpen}<Settings {prefs} set={setPref} part={setOpen === 'look' ? '' : setOpen} onclose={() => (setOpen = '')} />{/if}
  {#if devOpen}<div class="device-pane"><Device {dev} {D} {plan} {t} {sent} keys={offsetKeys} scripted={names} playing={running} onclose={() => (devOpen = false)} /></div>{/if}
  <div class="stash-pane" style:display={stashOpen ? null : 'none'}><Stash open={stashOpen} onopen={fromStash} onclose={() => (stashOpen = false)} /></div>
  <div class="lib-pane" style:display={stashOpen || view !== 'library' ? 'none' : null}><Library active={view === 'library' && !stashOpen} {libState} details={prefs.card} {hint} onopen={(item, frame, list, at) => { queue = list; openItem(item, frame, true, at); }} onloaded={loaded} onedit={edit} onstate={(next) => { libState = { ...libState, ...next }; saveState(libState); }} onstash={() => (stashOpen = true)} {tools} {notes} /></div>
  {#if view === 'edit' && editing}<div class="edit-pane" style:display={stashOpen ? 'none' : null}><Edit bind:this={editor} target={editing} onclose={() => { editing = null; view = 'library'; }} /></div>{/if}
  <main class="screen" class:panel={panel || devOpen} class:quiet bind:this={screenEl} style:display={stashOpen || view !== 'player' ? 'none' : null}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <section class="stage" class:laned={lane} class:footed={footStays} bind:clientWidth={stageW} bind:clientHeight={stageH} style:--foot="{footH}px" style:--tall="{prefs.tall}px" oncontextmenu={(e) => { if (session.video && !e.target.closest('input, .options, .box')) { e.preventDefault(); menuAt = { x: e.clientX, y: e.clientY }; } }} onpointermove={(e) => e.pointerType !== 'touch' && wake()} onpointerdown={() => (wasQuiet = quiet)}>
      {#if prefs.glow && barred && !full && video}<Glow film={video} playing={running} />{/if}
      {#if session.video}
        <!-- svelte-ignore a11y_media_has_caption, a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <video bind:this={video} use:sound class="film" style:object-fit={prefs.fit} style:object-position={ratio && prefs.fit === 'contain' ? `50% ${room.top}px` : null} onresize={(e) => (ratio = e.currentTarget.videoWidth / e.currentTarget.videoHeight || 0)} style:filter={filter || null} src={url} preload="auto" onwheel={wheel} onclick={tap} ondblclick={(e) => e.pointerType !== 'touch' && fullscreen()}
          onplay={() => { running = true; wake(); }} onpause={() => { running = false; keepPos(); }} onvolumechange={keepSound} onratechange={(e) => (rate = e.currentTarget.playbackRate)} onended={ended} onerror={videoError}
          ontimeupdate={() => { if (document.hidden && vclock) { t = offset + Math.round(vclock.now(performance.now())); round(); } }}
          onloadedmetadata={(e) => { duration = Math.round(e.currentTarget.duration * 1000); audio = audioList(e.currentTarget); if (resume) { seek(resume); resume = 0; } if (goes) { goes = false; e.currentTarget.play().catch(() => {}); } }}>{#if subUrl}{#key subUrl}<track kind="subtitles" src={subUrl} label={subsLabel(sub.name)} use:subtitles />{/key}{/if}</video>
      {:else}
        <div class="drop" class:busy>{busy || (sources.length ? 'No video yet. Add the video this script belongs to.' : android ? 'Open a .paw, or a .bean or .funscript together with its video, or open a scene from Stash.' : 'Drop a .paw, a .bean, a .funscript or a video here, or open a scene from Stash.')}</div>
      {/if}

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

      <div class="over head0" class:clear={headStays} bind:clientHeight={headH} {...hold}>
        <button class="icon" title="Back to the library (Esc)" aria-label="Back to the library" onclick={toLibrary} data-testid="to-library"><Glyph name="back" /></button>
        <div class="title">
          {#if heading}<h1><Title text={heading} share={t / dur} speeds={buckets} /></h1>{/if}
          {#if byline}<p>{byline}</p>{/if}
          {@render notes()}
        </div>
        {#if !sources.length && !session.video && !busy}<button title="Open a .paw, .bean, .funscript or video file{hint('open')}" onclick={() => input.click()}>Open file</button>{/if}
        {@render deviceButton()}
        {#if session.video || sources.length}<button title="Scripts, controls, motion and metadata{hint('details')}" aria-pressed={panel && !devOpen} onclick={details} data-testid="panel">Details</button>{/if}
      </div>

      {#if lane}<div class="ahead" class:stay={prefs.ahead === 'always'} bind:clientHeight={laneH} {...hold}><Ahead pts={coming.pts} want={coming.want} {t} {pos} span={prefs.span} cells={prefs.cells} film={video} hint={hint('ahead')} onscrub={scrub} onspan={(s) => setPref('span', s)} /></div>{/if}

      {#if more === 'motion' && sources.length}
        <div class="over options" role="group" aria-label="Motion" {...hold} data-testid="motion">
          <div class="curve"><span id="interp">Between points</span>
            <span class="seg" role="group" aria-labelledby="interp">{#each Object.entries(INTERP) as [k, [name, what]]}<button aria-pressed={dev.interp === k} title={what} disabled={own} onclick={() => D.set('interp', k)} data-testid="interp-{k}">{name}</button>{/each}</span>
            <p data-testid="interp-says">{own ? 'This device plans its own motion between points.' : `${INTERP[dev.interp][1]}.`}</p></div>
          <label class="opt" title="When the strokes ahead show over the timeline{hint('ahead')}"><span>Motion ahead</span><select value={prefs.ahead} onchange={(e) => setPref('ahead', e.currentTarget.value)} data-testid="ahead-when">
            {#each Object.entries(AHEAD) as [k, name]}<option value={k}>{name}</option>{/each}</select></label>
          <label class="opt" title="How much time the lane shows. The wheel over it does the same"><span>Lane length</span><select value={prefs.span} disabled={prefs.ahead === 'off'} onchange={(e) => setPref('span', Number(e.currentTarget.value))} data-testid="ahead-span">
            {#each SPANS as s}<option value={s}>{s} s</option>{/each}</select></label>
          <div class="opt"><span id="tall">Lane height</span><span class="seg" role="group" aria-labelledby="tall">{#each Object.entries(TALL) as [k, name]}<button aria-pressed={prefs.tall === Number(k)} onclick={() => setPref('tall', Number(k))} data-testid="tall-{k}">{name}</button>{/each}</span></div>
          <label class="opt" title="Cells under the line, denser near it"><span>Cells under the line</span><input type="checkbox" checked={prefs.cells} onchange={(e) => setPref('cells', e.currentTarget.checked)} data-testid="lane-cells" /></label>
          <label class="opt" title="The stroke as a tube over the picture. Drag it, wheel to resize"><span>Position tube</span><input type="checkbox" checked={prefs.sim} onchange={(e) => setPref('sim', e.currentTarget.checked)} data-testid="sim-on" /></label>
          {#if itemKey(session)}<div class="opt" title="Moves the script in this video only, and is kept with it. The device's own offset is in Device"><span>Script timing</span><span class="two"><button class="icon" title="10 ms earlier" aria-label="10 ms earlier" onclick={() => retime(shift - 10)} data-testid="shift-less">−</button><button class="bare num at0" title="Back to 0" onclick={() => retime(0)} data-testid="shift">{shift > 0 ? '+' : ''}{shift} ms</button><button class="icon" title="10 ms later" aria-label="10 ms later" onclick={() => retime(shift + 10)} data-testid="shift-more">+</button></span></div>{/if}
        </div>
      {:else if more === 'options' && session.video}
        <div class="over options" role="group" aria-label="Options" {...hold} data-testid="options">
          <label class="opt"><span>Speed</span><select value={rate} title="Playback speed{hint('slower')}{hint('faster')}" onchange={(e) => { video.playbackRate = Number(e.currentTarget.value); }} data-testid="rate">
            {#each RATES.includes(rate) ? RATES : [...RATES, rate].sort((a, b) => a - b) as r}<option value={r}>{r}x</option>{/each}</select></label>
          <label class="opt" title="What happens when the video ends. Next follows the library's list"><span>At the end</span><select value={prefs.end} onchange={(e) => setPref('end', e.currentTarget.value)} data-testid="end">
            {#each Object.entries(ENDS) as [k, name]}<option value={k}>{name}</option>{/each}</select></label>
          <div class="opt"><span>A-B loop</span><button title="Repeat a part of the video{hint('loop')}" onclick={setLoop} data-testid="set-loop">{!loop ? 'Set A' : loop.b === null ? `${hms(loop.a)} to: set B` : `${hms(loop.a)} to ${hms(loop.b)}: clear`}</button></div>
          <label class="opt" title="Set by itself when the video is played to its end{hint('seen')}"><span>Watched</span><input type="checkbox" checked={seen} onchange={setSeen} data-testid="seen" /></label>
          <div class="opt"><span>Moments</span><span class="two">{#if marks.length}<button title="Go to the next marked moment{hint('moment')}" onclick={nextMark} data-testid="next-mark">Next of {marks.length}</button>{/if}<button title="Mark this moment, or remove the mark that is here{hint('mark')}" onclick={mark} data-testid="mark">{marks.some((m) => Math.abs(m - t) < 1000) ? 'Remove' : 'Mark'}</button></span></div>
          {#if audio.length > 1}
            <label class="opt"><span>Audio</span><select value={audio.findIndex((a) => a.on)} onchange={(e) => { pickAudio(video, Number(e.currentTarget.value)); audio = audioList(video); }} data-testid="audio">
              {#each audio as a}<option value={a.i}>{a.label}</option>{/each}</select></label>
          {/if}
          <div class="opt"><label for="subs">Subtitles</label>
            {#if session.subs?.length}
              <select id="subs" title="Subtitle files beside the video, or opened{hint('subs')}" value={sub?.name ?? ''} onchange={(e) => pickSubs(e.currentTarget.value)} data-testid="subs"><option value="">Off</option>{#each session.subs as s (s.name)}<option value={s.name}>{subsLabel(s.name)}</option>{/each}</select>
            {:else}<button title="Open a .srt or .vtt file" onclick={() => input.click()}>Open file</button>{/if}
          </div>
          <div class="opt"><span>Picture</span><span class="seg">{#each Object.entries(FITS) as [k, name]}<button aria-pressed={prefs.fit === k} title={k === 'cover' ? 'Fill the window and cut off what does not fit' : 'Show the whole picture'} onclick={() => setPref('fit', k)} data-testid="fit-{k}">{name}</button>{/each}</span></div>
          {#each [['brightness', 'Brightness'], ['contrast', 'Contrast'], ['saturate', 'Saturation']] as [k, name] (k)}
            <div class="opt"><span>{name} <span class="num">{Math.round(pic[k] * 100)}%</span></span><Bar w={128} min={0.5} max={1.5} step={0.05} reset={1} bind:value={() => pic[k], (v) => (pic = { ...pic, [k]: v })} onchange={keepPic} aria-label={name} title="{name} of this video" data-testid="pic-{k}" /></div>
          {/each}
          {#if filter}<button onclick={() => { pic = PLAIN; keepPic(); }} data-testid="pic-reset">Reset picture</button>{/if}
        </div>
      {/if}

      {#if prefs.sim && K.length}<Sim at={dev.enabled && sent !== null ? sent : (pos ?? 0) / 1000} place={prefs.simAt} onplace={(p) => setPref('simAt', p)} />{/if}
      {#if blip}{#key blip}<span class="blip" aria-hidden="true" onanimationend={() => (blip = null)}><Glyph name={blip.name} size={45} /></span>{/key}{/if}
      {#if said}<p class="flash" role="status" data-testid="said">{said}</p>{/if}

      {#if still && session.video && !more && !upNext && !failed}<button class="skip" title="The script does nothing here. Skip to 2 s before its next move{hint('skip')}" onclick={skipStill} data-testid="skip">Skip to {hms(still.b - 2000)}</button>{/if}

      {#if session.video || sources.length}
        <div class="over foot" class:clear={footStays} bind:clientHeight={footH} {...hold}>
          <Timeline {marks} {loop} {buckets} {lanes} {t} {dur} film={alt || !duration ? '' : url} onscrub={scrub} />
          <div class="row">
            {#if place >= 0 && queue.length > 1}<button class="icon" title="Previous in the library's list{hint('prev')}" aria-label="Previous" disabled={!beside(-1)} onclick={() => jump(-1)} data-testid="prev"><Glyph name="prev" /></button>{/if}
            <button class="play go" title={(running ? 'Pause' : 'Play') + hint('play')} aria-label={running ? 'Pause' : 'Play'} disabled={!session.video} onclick={toggle} data-testid="play"><Glyph name={running ? 'pause' : 'play'} size={27} /></button>
            {#if place >= 0 && queue.length > 1}<button class="icon" title="Next in the library's list{hint('next')}" aria-label="Next" disabled={!beside(1)} onclick={() => jump(1)} data-testid="next"><Glyph name="next" /></button>{/if}
            {#if prefs.bar.includes('seek') && session.video}<button class="icon x" title="Back {prefs.step} s{hint('back')}" aria-label="Seek back" onclick={() => act('back')} data-testid="bar-back"><Glyph name="seekb" /></button><button class="icon x" title="Forward {prefs.step} s{hint('fwd')}" aria-label="Seek forward" onclick={() => act('fwd')} data-testid="bar-fwd"><Glyph name="seekf" /></button>{/if}
            <button class="bare time" title={prefs.left ? 'Show the length' : 'Show what is left'} onclick={() => setPref('left', !prefs.left)} data-testid="time"><b>{hms(t)}</b> / {prefs.left ? `−${hms(Math.max(0, dur - t))}` : hms(dur)}</button>
            {#if session.video}
              <button class="icon" title={(muted ? 'Unmute' : 'Mute') + hint('mute')} aria-label={muted ? 'Unmute' : 'Mute'} aria-pressed={muted} onclick={() => (video.muted = !video.muted)} data-testid="mute"><Glyph name={muted || !vol ? 'mute' : 'sound'} /></button>
              {#if prefs.bar.includes('volume')}<Bar reset={1} bind:value={() => (muted ? 0 : vol), (v) => { video.volume = v; video.muted = !v; }} aria-label="Volume" title="Volume ({['louder', 'quieter'].map(label).filter(Boolean).join(' and ') || 'no keys'})" data-testid="volume" />{/if}
              {#each QUICK as [k, id, name, on] (k)}{#if prefs.bar.includes(k) && (k !== 'subs' || session.subs?.length) && (k !== 'shot' || vid?.blob) && (k !== 'top' || (desktop && !android))}<button class="icon x" title="{COMMANDS[id][0]}{hint(id)}" aria-label={COMMANDS[id][0]} aria-pressed={on()} onclick={() => act(id)} data-testid="bar-{k}"><Glyph {name} /></button>{/if}{/each}
            {/if}
            <span class="gap"></span>
            {#if prefs.bar.includes('speed') && session.video}<select class="x" aria-label="Speed" title="Playback speed{hint('slower')}{hint('faster')}" value={rate} onchange={(e) => { video.playbackRate = Number(e.currentTarget.value); e.currentTarget.blur(); }} data-testid="bar-speed">{#each RATES.includes(rate) ? RATES : [...RATES, rate].sort((a, b) => a - b) as r}<option value={r}>{r}x</option>{/each}</select>{/if}
            {#if sources.length > 1 && prefs.bar.includes('script')}
              <label title="The script that plays{hint('script')}"><span class="word">Script</span> <select aria-label="Script" value={src.name} onchange={(e) => { pickSource(e.currentTarget.value); e.currentTarget.blur(); }} data-testid="script">
                {#each rows as r (r.name)}<option value={r.name}>{r.label}</option>{/each}
              </select> <span class="n">{sources.indexOf(src) + 1}/{sources.length}</span></label>
            {/if}
            <span class="ends">
            {#if sources.length && (prefs.bar.includes('motion') || more === 'motion')}<button aria-expanded={more === 'motion'} title="The curve between points, and the strokes ahead" onclick={() => (more = more === 'motion' ? '' : 'motion')} data-testid="motion-open">Motion</button>{/if}
            {#if session.video}
              <button aria-expanded={more === 'options'} title="Speed, loop, tracks and picture" onclick={() => (more = more === 'options' ? '' : 'options')} data-testid="more">Options{rate === 1 ? '' : ` ${rate}x`}</button>
            {/if}
            <button class="icon" title="Full screen{hint('full')}" aria-label="Full screen" onclick={fullscreen} data-testid="full"><Glyph name="full" /></button>
            </span>
          </div>
        </div>
      {/if}
    </section>

    <aside class="side">
      {#if src}<div class="deck">
        <section>
          <h2>Scripts <b>{sources.length}</b>{#if scans && current}<button title="Edit the pack's title, video, beans and funscripts, or make a pack from this video and its scripts" onclick={() => edit(current)} data-testid="edit-open">{session.pack ? 'Edit pack' : 'Make a pack'}</button>{/if}</h2>
          <div class="scripts" data-testid="scripts" bind:clientWidth={listW}>
            {#each rows as r, i (r.name)}
              <button class="script bare" aria-pressed={r.name === src.name} data-name={r.name} title="Play this script{hint('script')}" onclick={() => pickSource(r.name)}>
                <span class="t">{r.label}</span>
                {#if r.match !== undefined}<span class="m" class:ok={r.match} class:warn={!r.match}>{matchWord[r.match]}</span>{/if}
                <span class="by">{[r.author, r.axes.join(', ')].filter(Boolean).join(' · ')}</span>
                {#if strips[i]?.length}<Strip strip={{ buckets: r.name === src.name ? buckets : strips[i], width: 100 }} w={Math.max(0, listW - 20)} h={24} progress={r.name === src.name ? played01 : 0} />{/if}
              </button>
            {/each}
          </div>
          {#if match}<p class="says" class:warn={!match.match} data-testid="match">{match.text}</p>{/if}
          {#if run?.error}<p class="says bad">{run.error}</p>{/if}
        </section>
        <section>
          <h2>Motion{#if names.length > 1}<select id="chan" aria-label="Channel" title="Channel shown over and in the timeline" value={chan} onchange={(e) => (chosen = e.currentTarget.value)}>
                {#each names as n}<option>{n}</option>{/each}
              </select>{:else if names.length}<b>{chan}</b>{/if}</h2>
          <div class="readout">
            <span>Pos <b class="n" data-testid="pos">{pos ?? '–'}</b></span>
            <span title="The script's speed here, in % of the stroke a second">Speed <b class="n">{Math.round(ups)}</b></span>
            <span>T <b>{clock(t)}</b></span>
            {#if dev.status === 'on'}<span title="Device offset, negative is earlier{offsetKeys && ` (${offsetKeys} step 10 ms)`}">Offset <b data-testid="offset">{dev.offsetMs > 0 ? '+' : ''}{dev.offsetMs} ms</b></span>{/if}
          </div>
          {#if stats}<dl class="stats" data-testid="stats">
            <div title="From one turn to the next"><dt>Strokes</dt><dd>{stats.strokes.toLocaleString()}</dd></div>
            <div title="Strokes a minute, while it moves"><dt>A minute</dt><dd>{stats.perMin}</dd></div>
            <div title="The mean length of a stroke"><dt>Length</dt><dd>{stats.length}%</dd></div>
            <div title="Mean speed while it moves, % of the stroke a second"><dt>Mean speed</dt><dd>{stats.mean}</dd></div>
            <div title="Passed 5% of the moving time"><dt>Top speed</dt><dd>{stats.top}</dd></div>
            <div title="The share of the script's time in which it moves"><dt>Moving</dt><dd>{Math.round(stats.moving * 100)}%</dd></div>
          </dl>{/if}
        </section>
        {#if marks.length}<section>
          <h2>Moments <b>{marks.length}</b></h2>
          <div class="spots">{#each marks as m (m)}<button title="Go to this moment" onclick={() => { seek(m); t = m; }} data-testid="spot">{hms(m)}</button>{/each}</div>
        </section>{/if}
        {#if rest6.length}<section data-testid="queue"><h2>Next <b>{queue.length - place - 1}</b></h2><Queue items={rest6} total={queue.length - place - 1} onpick={jump} /></section>{/if}
        <Controls {docs} bind:opts />
        <section><Meta {session} {src} {docs} {match} {run} /></section>
      </div>{:else if session.video}
        <p class="empty">No script yet. {android ? 'Open' : 'Drop'} a .bean or a .funscript, or a .paw pack.</p>
      {/if}
    </aside>
  </main>
  {#if menuAt}<PlayerMenu x={menuAt.x} y={menuAt.y} items={menuItems} onclose={() => (menuAt = null)} />{/if}
</div>
