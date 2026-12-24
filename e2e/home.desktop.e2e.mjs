// The first start of a package signed for another publisher takes over what the old one kept (src-tauri/src/home.rs), in the
// real window: a run sets the look, a rating's state and a folder, a second one with another, empty data folder finds them,
// and a third keeps its own. Temporary folders only. npm run build:app first.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { start, DIR } from './shell.mjs';

const root = join(DIR, 'home'), old = join(root, 'old'), now = join(root, 'new'), lib = join(root, 'Videos');
rmSync(root, { recursive: true, force: true });
for (const d of [old, lib]) mkdirSync(d, { recursive: true });
writeFileSync(join(lib, 'evening.funscript'), JSON.stringify({ actions: [{ at: 0, pos: 0 }, { at: 500, pos: 100 }, { at: 1000, pos: 0 }] }));
writeFileSync(join(old, 'index.json'), JSON.stringify({ folders: [lib] }));
const card = '[data-testid=grid] [data-testid=card]';
const accent = (p) => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--highlight').trim());
/** One run whose data and WebView profile are both in `data`, as a package's are; do(page) in it, then its window is closed. */
async function run(data, act, env = {}) {
  const a = await start([], undefined, data, { WEBVIEW2_USER_DATA_FOLDER: data, ...env });
  try {
    await a.page.waitForSelector(card);
    await act(a.page);
    assert.notEqual(await a.close(), null, 'the app ended');
    assert.deepEqual(a.errors, []);
  } finally { await a.stop(); }
}
const theme = async (p, name) => { await p.keyboard.press('Control+,'); await p.click(`[data-testid=set-theme-${name}]`); await p.click('[data-testid=settings-close]'); };
await run(old, async (p) => {
  await theme(p, 'ember');
  await p.locator(card).first().focus();
  await p.keyboard.press('4');
  await p.waitForSelector('text=rated 4');
  await p.waitForTimeout(1500); // the page's storage and the index reach the disk
});
assert.ok(existsSync(join(old, 'EBWebView/Default/Local Storage/leveldb')), 'the settings are where home.rs looks');
const files = (d) => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const f = join(e.parentPath, e.name); return `${f} ${statSync(f).size}`; }).sort();
const before = files(old), index = readFileSync(join(old, 'index.json'), 'utf8');

await run(now, async (p) => {
  assert.equal(await accent(p), '#FF6B3D', 'the look came along');
  assert.match(await p.locator(card).first().textContent(), /evening/);
  await p.locator(card, { hasText: '4' }).first().waitFor();
  await theme(p, 'reef');
  await p.waitForTimeout(1500);
}, { PAWPLAYER_TEST_OLD: old });
assert.deepEqual(files(old), before, 'the old folder is as it was');
assert.equal(readFileSync(join(old, 'index.json'), 'utf8'), index);

await run(now, async (p) => assert.equal(await accent(p), '#A3E635', 'the copy is made once'), { PAWPLAYER_TEST_OLD: old });
console.log('home e2e ok');
