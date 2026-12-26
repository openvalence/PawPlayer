// desktop.js -- what the page does differently inside the app (src-tauri). In a browser none of it runs.
//  - The files the app was started with ("Open with", a double-click) and the ones a second launch hands to this window
//    come from Rust as LocalFiles (file.js), read by ranges like a dropped file. The library asks for its files by path the
//    same way (filesAt). On Android files come from the system's picker instead.
//  - Stash is asked from Rust through the http plugin, so Stash's CORS settings never matter.
import { LocalFile } from './file.js';

export const desktop = '__TAURI_INTERNALS__' in globalThis;
/** The Android app: files come from the system file picker, there is no drop, and the WebView is Android's. */
export const android = desktop && /Android/.test(navigator.userAgent);
/** The Windows app: its WebView is WebView2, and the Stash API key is in Credential Manager. On Linux the WebView is
 *  WebKitGTK, on macOS WebKit. */
export const windows = desktop && /Windows/.test(navigator.userAgent);
const linux = desktop && !android && /Linux/.test(navigator.userAgent);
/** What decodes the videos, for a message, and what a video it can't decode may need. */
export const decoder = android ? 'The Android WebView' : windows ? 'WebView2' : linux ? 'WebKitGTK' : desktop ? 'WebKit' : 'The browser';
export const codecHint = linux ? ' WebKitGTK decodes with GStreamer, so the GStreamer plugin for its codec may be missing.' : '';
/** What a LAN address that does not answer may need: Android 17 refuses it without this permission (MainActivity.kt asks). */
export const lanHint = android ? ' PawPlayer needs the Nearby devices permission to reach it: Android Settings > Apps > PawPlayer > Permissions.' : '';

const invoke = (...a) => import('@tauri-apps/api/core').then((m) => m.invoke(...a));
// what Rust hands over, {files: [{id, name, size, url, path}], missing} -> {files, missing, paths (the files', in order)}
const local = (l) => l.map((f) => new LocalFile(f));
const handed = (r) => ({ files: local(r.files), subs: local(r.subs ?? []), missing: r.missing, paths: r.files.map((f) => f.path) });

/** onfiles(files, missing, paths, {preview, at, subs}) for what the app was started with, and for each later launch's. preview:
 *  a script being made in Pawscript; at: where to start, ms, or null. */
export async function shellFiles(onfiles) {
  if (!desktop || android) return;
  const open = (r) => {
    if (r.ignored?.length) console.warn(`PawPlayer does not know these options, so it ignores them: ${r.ignored.join(' ')}`);
    const { files, subs, missing, paths } = handed(r);
    if (files.length || missing.length) onfiles(files, missing, paths, { preview: !!r.preview, at: r.at ?? null, subs });
  };
  const { listen } = await import('@tauri-apps/api/event');
  await listen('opened', (e) => open(e.payload));
  open(await invoke('launch'));
}

/** Files by path, those of the last scan and those opened or picked: -> {files, subs, missing, paths (the files' paths, in
 *  order)}. subs: with `subtitles`, the subtitle files beside them. The desktop app only. */
export const filesAt = async (paths, subtitles = false) => handed(await invoke('files', { paths, subtitles }).catch((e) => { throw new Error(String(e?.message ?? e)); }));

/** The window's title: what plays, then the app. */
export function setTitle(text) {
  if (desktop) import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().setTitle(text)).catch(() => {});
}

/** The window full screen or not, with the page's own full screen (a WebView alone only fills the window). */
export function windowFullscreen(on) {
  if (desktop && !android) import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().setFullscreen(on)).catch(() => {});
}

/** The phone's screen full or not, turned sideways for a wide video (MainActivity.kt). */
export const phoneFull = (on, wide) => globalThis.PawPhone?.full(on, wide);

/** The window over every other one, or not. */
export const keepOnTop = (on) => import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().setAlwaysOnTop(on));

const native = desktop ? import('@tauri-apps/plugin-http').then((m) => m.fetch) : null;
/** fetch for Stash: the http plugin's in the desktop app, the browser's otherwise. */
export const stashFetch = native ? async (...a) => (await native)(...a) : (...a) => fetch(...a);
