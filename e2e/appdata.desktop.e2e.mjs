// Files under the real %LOCALAPPDATA%, where Pawscript keeps its library, play in the real window (npm run build:app
// first). WebView2 gives a page no file from there, so the app reads them itself (src-tauri/src/media.rs): a preview of a
// video and a bean, a pack, and a library folder. The files are made here, in a folder of their own that is removed.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { start, DIR } from './shell.mjs';
import { buildFixture } from './fixture.mjs';

const fx = buildFixture(), dir = mkdtempSync(join(process.env.LOCALAPPDATA, 'PawPlayer-e2e-')), lib = join(dir, 'Library'), data = join(DIR, 'appdata-index');
rmSync(data, { recursive: true, force: true });
for (const d of [lib, data]) mkdirSync(d, { recursive: true });
const at = (n) => join(lib, n);
copyFileSync(fx.paths['clip.mp4'], at('scene.mp4'));
copyFileSync(fx.paths['clip.bean'], at('scene.bean'));
copyFileSync(fx.paths['clip.paw'], at('pack.paw'));
writeFileSync(join(data, 'index.json'), JSON.stringify({ folders: [lib] }));
/** The video decodes, plays on, and the page has its script; it came from the app's own server and not as a file of the page's. */
async function plays(page, what) {
  await page.waitForFunction(() => { const v = document.querySelector('video'); return v?.readyState >= 2 && v.videoWidth > 0; }, null, { timeout: 20000 }).catch(async (e) => { throw new Error(`${what}: ${await page.textContent('body')}`, { cause: e }); });
  await page.evaluate(() => document.querySelector('video').play());
  const t = await page.evaluate(() => document.querySelector('video').currentTime);
  await page.waitForFunction((x) => document.querySelector('video').currentTime > x + 0.3 || document.querySelector('video').ended, t);
  assert.match(await page.getAttribute('video', 'src'), /^http:\/\/127\.0\.0\.1:\d+\//, what);
  assert.ok(await page.locator('[data-testid=scripts] [data-name]').count() >= 1, `${what}: its script`);
  console.log(`${what} plays from ${lib}`);
}
const open = [];
try {
  let a = await start(['--preview', '--at=1000', at('scene.mp4'), at('scene.bean')]);
  open.push(a);
  await plays(a.page, 'a preview');
  assert.deepEqual(a.errors, []);
  await a.stop();
  a = await start([at('pack.paw')]);
  open.push(a);
  await plays(a.page, 'a pack');
  assert.deepEqual(a.errors, []);
  await a.stop();
  a = await start([], undefined, data);
  open.push(a);
  await a.page.locator('[data-testid=grid] [data-testid=card]', { hasText: 'scene' }).first().click();
  await plays(a.page, 'a library item');
  assert.deepEqual(a.errors, []);
  console.log('appdata e2e ok');
} finally {
  for (const x of open) await x.stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
