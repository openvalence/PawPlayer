// The tracks in the real window (npm run build:app first): WebView2 lists the audio tracks and switches them, and the .srt
// beside a video shows, both for a video named by a launch and for a library card.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { start, DIR } from './shell.mjs';
import { tracksFixture } from './fixture.mjs';

const { dir, film } = tracksFixture(), data = join(DIR, 'tracks-index');
rmSync(data, { recursive: true, force: true });
mkdirSync(data, { recursive: true });
writeFileSync(join(data, 'index.json'), JSON.stringify({ folders: [dir] }));
let a;
async function check(what) {
  const { page } = a;
  await page.waitForFunction(() => { const v = document.querySelector('video.film'); return v?.currentTime > 0.2 && document.querySelector('[data-testid=cue]'); }, null, { timeout: 20000 });
  await page.click('[data-testid=more]');
  await page.click('[data-testid=opt-tracks]');
  assert.deepEqual(await page.locator('[data-testid=subs] option').allTextContents(), ['Off', 'English'], what);
  assert.deepEqual(await page.locator('[data-testid=audio] option').allTextContents(), ['Track 1 \u00b7 English', 'Track 2 \u00b7 Japanese'], what);
  await page.selectOption('[data-testid=audio]', '1');
  const t = await page.evaluate(() => document.querySelector('video.film').currentTime);
  await page.waitForFunction((x) => document.querySelector('video.film').currentTime > x + 0.5, t);
  assert.deepEqual(await page.evaluate(() => [...document.querySelector('video.film').audioTracks].map((x) => x.enabled)), [false, true], what);
  assert.deepEqual(a.errors, []);
}
try {
  a = await start([film]);
  await check('a launch');
  await a.stop();
  a = await start([], undefined, data);
  await a.page.locator('[data-testid=grid] [data-testid=card]').first().click();
  await check('a library card');
  await a.page.screenshot({ path: join(DIR, 'tracks.png') });
  console.log('tracks desktop e2e ok');
} finally { await a?.stop(); }
