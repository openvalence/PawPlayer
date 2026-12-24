// guard.mjs -- no test reaches a real device. The PC that runs the tests can have Intiface Central open with a stroker on
// it, so everything that could reach one is refused unless it is the address of a fakeIntiface() in this process, and a test
// in which something tried ends with exit code 1, whatever else it found:
//  - a test's own WebSocket, in Node: importing this file replaces the global one. npm test imports it first.
//  - a page's WebSocket, Web Bluetooth, serial, HID and USB, and any request to port 12345, Intiface's: launch() below is
//    the only way a test gets a browser.
//  - the desktop app: started with PAWPLAYER_DATA, as shell.mjs always does, its page may open a WebSocket to
//    PAWPLAYER_DEVICE alone, its built-in Buttplug server does not start (src-tauri/src/lib.rs, fn test_devices), it sees no
//    serial port, and UDP goes to PAWPLAYER_TCODE alone (src-tauri/src/tcode.rs, fn allowed).
// test/guard.test.mjs keeps the list whole; e2e/guard.e2e.mjs and e2e/guard.desktop.e2e.mjs show the refusals.
import { readFileSync, rmSync } from 'node:fs';

const fakes = new Set(), tried = [], logs = new Set();
const origin = (url) => { try { const u = new URL(url); return u.host && `${u.protocol}//${u.host}`; } catch { return ''; } };
/** fakeintiface.mjs and faketcode.mjs name each fake they start. */
export const isFake = (url) => fakes.has(origin(url));
export const addFake = (url) => fakes.add(origin(url));
export function refused(what) { tried.push(what); console.error(`REFUSED by e2e/guard.mjs: ${what}. No test may reach a real device; use fakeIntiface().`); }
/** A file the app names its refusals in, read when the test ends. */
export function watch(file) { if (!logs.has(file)) rmSync(file, { force: true }); logs.add(file); }
const read = () => [...tried, ...[...logs].flatMap((f) => { try { return readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch { return []; } })];
/** For the tests of this guard: what was refused so far, and none of it counts against the test. */
export function expected() { const l = read(); tried.length = 0; for (const f of logs) rmSync(f, { force: true }); return l; }
process.on('exit', () => {
  const l = read();
  if (l.length) { console.error(`This test tried to reach a device that is not a fake:\n  ${l.join('\n  ')}`); process.exitCode = 1; }
});

const Real = globalThis.WebSocket;
globalThis.WebSocket = class WebSocket extends Real {
  constructor(url, ...a) {
    if (!isFake(url)) { refused(`a WebSocket to ${url}, from the test itself`); throw new Error(`refused: ${url}`); }
    super(url, ...a);
  }
};

/** A headless, muted browser whose every page is guarded. */
export async function launch({ args = [], ...o } = {}) {
  const { chromium } = await import('playwright');
  const b = await chromium.launch({ channel: process.env.PAWPLAYER_E2E_BROWSER, ...o, headless: true, args: ['--mute-audio', ...args] });
  const context = b.newContext.bind(b);
  b.newContext = async (x) => {
    const c = await context(x);
    await c.routeWebSocket(() => true, (ws) => { if (isFake(ws.url())) ws.connectToServer(); else { refused(`a WebSocket to ${ws.url()}, from a page`); ws.close(); } });
    await c.route((u) => u.port === '12345', (r) => { refused(`a request to ${r.request().url()}`); return r.abort(); });
    await c.exposeBinding('__refused', (_, what) => refused(what));
    await c.addInitScript(() => { for (const k of ['bluetooth', 'serial', 'hid', 'usb']) Object.defineProperty(navigator, k, { get() { window.__refused(`navigator.${k}`); } }); });
    return c;
  };
  b.newPage = async (x) => (await b.newContext(x)).newPage();
  return b;
}
