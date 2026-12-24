// shell.mjs -- the desktop app's release exe started on a hidden Win32 desktop (e2e/hidden-desktop.cs), so it never shows
// on screen or takes focus, and attached over CDP. Each start has its own WebView2 profile and debugging port, so nothing
// mixes with an installed PawPlayer. Muted. Used by e2e/desktop.e2e.mjs.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isFake, refused, watch } from './guard.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export const EXE = process.env.PAWPLAYER_EXE || here('../src-tauri/target/release/pawplayer.exe'), DIR = here('./.out/desktop/');
if (!existsSync(EXE)) { console.error(`no ${EXE}: npm run build:app first`); process.exit(2); }
// a build from before the switch below, with device code in it: only on the rig, where no device is
const exe = readFileSync(EXE);
if (exe.includes('buttplug') && !exe.includes('The built-in device server does not start in a test.') && !process.env.PAWPLAYER_RIG) { console.error(`${EXE} could reach a real device: it is older than e2e/guard.mjs`); process.exit(2); }
mkdirSync(DIR, { recursive: true });

// the launcher, built by the C# compiler that ships with Windows
const launcher = join(DIR, 'hidden-desktop.exe'), cs = here('./hidden-desktop.cs');
if (!existsSync(launcher) || statSync(launcher).mtimeMs < statSync(cs).mtimeMs) {
  execFileSync(join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:winexe', `/out:${launcher}`, cs], { windowsHide: true });
}
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

let runs = 0;
/** The switch that keeps the app off every real device (guard.mjs): its index, and the one device address its page may
 *  open, a fakeIntiface()'s, or none. It names what it refused in a file beside the index. */
function sealed(data, device = '', tcode = '') {
  if (device && !isFake(device)) throw new Error(`${device} is not a fakeIntiface()`);
  if (tcode && !isFake(`udp://${tcode}`)) throw new Error(`${tcode} is not a fakeTcode()`);
  watch(`${data}.refused`);
  return { PAWPLAYER_DATA: data, PAWPLAYER_DEVICE: device, PAWPLAYER_TCODE: tcode };
}
/** A second launch on the same index, the way Open with starts one while PawPlayer runs: it hands its files to the
 *  window that runs and ends. -> its exit code, or null if it was still running after 10 s (then it is ended). */
export function launchAgain(args, data) {
  const id = `again${++runs}`;
  const p = spawn(launcher, [id], {
    stdio: 'ignore', windowsHide: true,
    env: { ...process.env, PAWTEST_CMD: [EXE, ...args].map((a) => `"${a}"`).join(' '), PAWTEST_OUT: join(DIR, `${id}.log`), PAWTEST_ERR: join(DIR, `${id}.err.log`), ...sealed(data) },
  });
  return new Promise((ok) => {
    const t = setTimeout(() => { try { execFileSync('taskkill', ['/T', '/F', '/PID', String(p.pid)], { stdio: 'ignore', windowsHide: true }); } catch { /* gone */ } ok(null); }, 10000);
    p.on('exit', (code) => { clearTimeout(t); ok(code); });
  });
}
/** The exe started with args on the hidden desktop. Its library index is in `data` (PAWPLAYER_DATA), a new empty folder
 *  unless one is given, so a test never touches the real one. env: more environment for the app;
 *  PAWPLAYER_DEVICE is the url of the fakeIntiface() it may reach and PAWPLAYER_TCODE the host:port of the UDP fakeTcode(),
 *  none unless given. -> {page, errors, stop, data, close, t0 (when
 *  it was started, epoch ms), launcher (its parent's process id)}; close() posts WM_CLOSE
 *  to the window, as its title bar's X does, and -> the ms until the app had ended, or null if it was still running after 10 s. */
export async function start(args = [], viewport = { width: 1280, height: 860 }, data, env = {}) {
  const port = await freePort(), id = `run${++runs}`, profile = join(DIR, id);
  rmSync(profile, { recursive: true, force: true });
  if (!data) { data = join(DIR, `${id}-data`); rmSync(data, { recursive: true, force: true }); }
  const cmd = [EXE, ...args].map((a) => `"${a}"`).join(' '), t0 = Date.now();
  const p = spawn(launcher, [id], {
    stdio: 'ignore', windowsHide: true,
    env: { ...process.env, ...env, PAWTEST_CMD: cmd, PAWTEST_OUT: join(DIR, `${id}.log`), PAWTEST_ERR: join(DIR, `${id}.err.log`),
      WEBVIEW2_USER_DATA_FOLDER: env.WEBVIEW2_USER_DATA_FOLDER ?? profile, ...sealed(data, env.PAWPLAYER_DEVICE, env.PAWPLAYER_TCODE), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --mute-audio --autoplay-policy=no-user-gesture-required` },
  });
  const stop = async () => { await browser?.close().catch(() => {}); try { execFileSync('taskkill', ['/T', '/F', '/PID', String(p.pid)], { stdio: 'ignore', windowsHide: true }); } catch { /* gone */ } };
  let browser;
  for (let i = 0; i < 100 && !browser; i++) browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => new Promise((ok) => setTimeout(ok, 200)));
  if (!browser) { await stop(); throw new Error(`the app did not open its debugging port (${id}.err.log)`); }
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    page = browser.contexts().flatMap((c) => c.pages()).find((pg) => pg.url().startsWith('http://tauri.localhost'));
    if (!page) await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.ok(page, 'the app page');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() !== 'error') return; errors.push(m.text()); if (/wss?:/.test(m.text()) && /Content Security Policy/.test(m.text())) refused(`the app: ${m.text()}`); });
  await page.setViewportSize(viewport);   // held over CDP: the rig's ssh logon has a 1024 x 768 screen, and no window there can be larger
  await page.waitForSelector('[data-testid=status]', { state: 'attached' }); // the player's own, hidden while the library is open
  const pid = () => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${p.pid}").ProcessId`], { windowsHide: true }).toString().trim();
  const close = async () => {
    const app = pid(), t0 = Date.now(), ended = new Promise((ok) => p.on('exit', ok));
    execFileSync(launcher, ['close', app], { windowsHide: true });
    return Promise.race([ended.then(() => Date.now() - t0), new Promise((ok) => setTimeout(() => ok(null), 10000))]);
  };
  return { page, errors, stop, data, close, t0, launcher: p.pid };
}

