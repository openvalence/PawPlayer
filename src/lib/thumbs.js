// thumbs.js -- the library's frames on the desktop. A frame from 10% into the video is taken by a <video> element of the
// page (so no ffmpeg ships), drawn to a 640 px wide canvas, and kept by Rust as a JPEG in the index's thumbs folder. A
// pack's video is a slice of the .paw, read the way the player reads it. One frame is taken at a time, the newest request
// first, so the cards on screen go first and a big folder costs one video decode at a time. A Stash item uses Stash's
// screenshot. The frames a card shows under the pointer (scrub) come from the file the same way, and none is taken meanwhile.
import { readZip } from './zip.js';
import { keyTimes, probeMp4 } from './mp4.js';
import { videoType } from './load.js';
import { filesAt } from './desktop.js';
import { frameVideo } from './file.js';

const W = 640, // the width in library.rs's FRAME
  AT = 0.1, TIMEOUT = 20000;
const invoke = (...a) => import('@tauri-apps/api/core').then((m) => m.invoke(...a));
const urls = new Map(); // thumbId -> a Promise of the blob URL, or of null when the video gives no frame
const queue = [];
const reprobe = new Set(); // thumbIds taken again this session for their facts, once each
let running = false;
/** paused: no frame is taken (the player is in front). taken(): called after a frame was saved, so the library can rescan
 *  for what came with it: the picture's size, a loose video's length and frame rate. */
export const thumbs = { paused: false, taken: () => {} };

/** The URL of an item's frame, or null when it has none. */
export function thumbOf(item) {
  if (item.image) return Promise.resolve(item.image);
  if (!item.thumbId) return Promise.resolve(null);
  // a loose video whose length did not reach the index (the index was deleted, say) is taken again for it, and so is
  // one whose frame rate was read as the most common frame step rather than the average a bean has (fpsAvg, Dec 18), and a
  // pack whose resolution the index does not have (its manifest does not say it). The frame that is kept shows meanwhile
  const known = item.thumb && !(item.kind === 'video' ? !item.video?.durationMs || (item.video.fps && !item.video.fpsAvg) : item.kind === 'pack' && !item.video?.width);
  if (!urls.has(item.thumbId)) {
    urls.set(item.thumbId, item.thumb
      ? invoke('thumb', { id: item.thumbId }).then((b) => URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })), () => null)
      : new Promise((ok) => { queue.push({ item, ok }); pump(); }));
    if (item.thumb && !known && !reprobe.has(item.thumbId)) { reprobe.add(item.thumbId); queue.unshift({ item, ok: URL.revokeObjectURL }); pump(); } // after those with no frame
  }
  return urls.get(item.thumbId);
}

async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    if (thumbs.paused || live) { await new Promise((ok) => setTimeout(ok, 500)); continue; }
    const { item, ok } = queue.pop();
    let url = null;
    try { url = await take(item); thumbs.taken(); } catch { /* no frame: the card shows none */ }
    ok(url);
  }
  running = false;
}

const once = (el, name) => new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error('timed out')), TIMEOUT);
  el.addEventListener(name, () => { clearTimeout(t); ok(); }, { once: true });
  el.addEventListener('error', () => { clearTimeout(t); no(new Error('cannot decode')); }, { once: true });
});

/** The video of a card's item: {file, blob}; a pack's is a slice of the .paw. */
async function videoOf(item) {
  const { files: [file] } = await filesAt([item.path]);
  if (!file) throw new Error('gone');
  const blob = item.kind === 'pack' ? (await readZip(file)).find((z) => z.name === item.video?.name)?.blob : file;
  if (!blob) throw new Error('no video in the pack');
  return { file, blob: blob.slice(0, blob.size, videoType(item.video?.name ?? file.name)) };
}

const STOPS = 24; // for a file that does not say where its keyframes are, or has too few of them to go through
let live = null; // the one card that has a video open
/** Frames of a local video in `host`, for the pointer to go through: {to(0..1), stop()}. The frame shown is the keyframe
 *  nearest the place, which costs the decoder one frame however long the video is; any other frame costs all those from the
 *  keyframe before it (0.2 s and more at 1080p). One seek at a time and one file open; the last frame stays until the next is there. */
export function scrub(item, host) {
  live?.stop();
  let v = null, close, keys = [], u = 0, at = -1, over = false;
  const place = () => {
    const t = v.duration * u;
    if (keys.length < STOPS / 2) return (v.duration * (Math.min(STOPS - 1, Math.floor(u * STOPS)) + 0.5)) / STOPS;
    let a = 0, b = keys.length - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (keys[m] <= t) a = m; else b = m - 1; }
    return a + 1 < keys.length && keys[a + 1] - t < t - keys[a] ? keys[a + 1] : keys[a];
  };
  const next = () => { if (!v?.readyState || v.seeking || keys === null) return; const t = place(); if (t !== at) v.currentTime = at = t; };
  const me = {
    to(x) { u = Math.min(1, Math.max(0, x)); next(); },
    stop() { if (over) return; over = true; if (live === me) live = null; if (v) { v.remove(); close(); } },
  };
  live = me;
  videoOf(item).then(({ blob }) => {
    if (over) return;
    keys = null;
    keyTimes(blob).catch(() => []).then((k) => { keys = k; next(); });
    ({ v, close } = frameVideo(blob));
    v.preload = 'metadata';
    v.onloadedmetadata = () => (Number.isFinite(v.duration) ? next() : me.stop());
    v.onseeked = () => { v.classList.add('on'); next(); };
    v.onerror = me.stop;
    host.append(v);
  }).catch(me.stop);
  return me;
}

async function take(item) {
  const { file, blob } = await videoOf(item);
  let facts = {}; // kept with the file: the picture's size
  if (item.kind !== 'pack') { // and a loose video's length and frame rate, for the card's length and match
    const p = await probeMp4(file).catch(() => null);
    if (p) facts = { fps: p.fps, frames: p.frames, fpsAvg: true };
  }
  const { v, close } = frameVideo(blob);
  try {
    await once(v, 'loadeddata');
    const seeked = once(v, 'seeked');
    v.currentTime = Number.isFinite(v.duration) ? v.duration * AT : 0; // a stream with no known length: its first frame
    await seeked;
    const h = Math.round((W * v.videoHeight) / v.videoWidth) || Math.round((W * 9) / 16);
    const c = document.createElement('canvas');
    c.width = W; c.height = h;
    c.getContext('2d').drawImage(v, 0, 0, W, h);
    const jpeg = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.8));
    Object.assign(facts, { width: v.videoWidth, height: v.videoHeight }, item.kind !== 'pack' && Number.isFinite(v.duration) && { durationMs: Math.round(v.duration * 1000) });
    // ponytail: the JPEG goes over IPC as a JSON array of bytes (about 4x its size); raw bodies if thumbnails get large
    await invoke('thumb_save', { id: item.thumbId, path: item.path, facts, jpeg: [...new Uint8Array(await jpeg.arrayBuffer())] });
    return URL.createObjectURL(jpeg);
  } finally { close(); }
}
