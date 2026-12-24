// The window opens where it was left (src-tauri/src/place.rs), in the real window on the hidden desktop: the place and size
// a run was given are what it writes when it closes, maximised keeps the size it goes back to, and a place on a screen
// that is gone is not used. npm run build:app first.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { start, DIR } from './shell.mjs';

async function run(name, spot) {
  const data = join(DIR, `place-${name}`), file = join(data, 'window.json');
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  if (spot) writeFileSync(file, JSON.stringify(spot));
  const a = await start([], undefined, data);
  if (name === 'first') { // T keeps the window on top, and not
    const onTop = () => a.page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:window|is_always_on_top', { label: 'main' }));
    const until = async (want) => { for (let i = 0; i < 30 && (await onTop()) !== want; i++) await a.page.waitForTimeout(100); assert.equal(await onTop(), want, `on top: ${want}`); };
    await a.page.waitForSelector('[data-testid=library]');
    await a.page.keyboard.press('t'); await until(true);
    await a.page.keyboard.press('t'); await until(false);
  }
  try { assert.notEqual(await a.close(), null, `${name}: the app ended`); assert.deepEqual(a.errors, []); } finally { await a.stop(); }
  return JSON.parse(readFileSync(file, 'utf8'));
}
const left = { x: 40, y: 30, w: 700, h: 520, max: false };
const first = await run('first');
assert.ok(first.w >= 480 && first.h >= 400 && !first.max, JSON.stringify(first));
assert.deepEqual(await run('left', left), left);
assert.deepEqual(await run('max', { ...left, max: true }), { ...left, max: true });
const gone = await run('gone', { ...left, x: -20000 });
assert.ok(gone.x > -5000 && gone.w === first.w, JSON.stringify(gone));
console.log('place e2e ok', JSON.stringify(first));
