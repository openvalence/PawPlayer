// file.js -- a file as the page reads it. In a browser and on Android it is the File that was picked or dropped. In the
// desktop app a file named by its path (a library card, "Open with", the editor's dialogs) is a LocalFile: the part of
// File's interface this app uses, over a file Rust handed over by an id (src-tauri/src/media.rs). The readers (zip.js,
// mp4.js, load.js) and the videos take either one.

const call = (cmd, args) => import('@tauri-apps/api/core').then((m) => m.invoke(cmd, args)).catch((e) => { throw new Error(String(e?.message ?? e)); });

/** A file on disk, or a part of one, as a Blob is: slice() reads nothing, and arrayBuffer() and text() read this part
 *  alone. url is where a <video> plays it from: the app's own server on 127.0.0.1, which answers byte ranges. */
export class LocalFile {
  #of; #at;
  /** of: {id, name, size, url} as Rust hands it over. */
  constructor(of, start = 0, end = of.size, type = '') {
    this.#of = of; this.#at = start;
    this.name = of.name; this.size = end - start; this.type = type;
  }
  slice(start = 0, end = this.size, type = '') {
    const at = (x) => (x < 0 ? Math.max(this.size + x, 0) : Math.min(x, this.size)), a = at(start);
    return new LocalFile(this.#of, this.#at + a, this.#at + Math.max(a, at(end)), type);
  }
  get #part() { return { id: this.#of.id, start: this.#at, end: this.#at + this.size }; }
  arrayBuffer() { return call('file_read', this.#part); }
  async text() { return new TextDecoder().decode(await this.arrayBuffer()); }
  /** The SHA-256 as hex, taken in Rust: the bytes never come to the page. */
  sha256() { return call('file_sha256', this.#part); }
  get url() { return `${this.#of.url}/${this.#at}-${this.#at + this.size}${this.type && `?type=${this.type}`}`; }
}

/** The address a <video> plays a file from; freeUrl gives it back once nothing plays it. */
export const mediaUrl = (file) => file.url ?? URL.createObjectURL(file);
export const freeUrl = (url) => { if (url.startsWith('blob:')) URL.revokeObjectURL(url); };

/** Lets go of what a <video> reads. One taken off the page keeps its connection to the server until it is collected as
 *  garbage, and a WebView opens only 6 to one server, so the next videos would wait. */
export const release = (v) => { v.removeAttribute('src'); v.load(); };

/** A <video> off the page whose frames are drawn to a canvas: -> {v, close}. crossOrigin asks for the server's CORS
 *  header; without it the canvas could not be read back. */
export function frameVideo(file) {
  const v = document.createElement('video'), url = mediaUrl(file);
  v.muted = true; v.preload = 'auto'; v.crossOrigin = 'anonymous'; v.src = url;
  return { v, close: () => { release(v); freeUrl(url); } };
}
