// dev/site.mjs -- the two pictures pawscript.app shows of PawPlayer, 1600 x 900, from the real window on the demo library
// (dev/demo-library.mjs: abstract moving pictures, invented names): the library with something to go on with, and the player
// playing, its controls on screen and no message over it.
//
//   tauri build && node dev/site.mjs        -> e2e/.out/site/library.png and player.png
//   ... node dev/site.mjs all               and the panels and pages, x-*.png, to look at as Windows draws them
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from '../e2e/shell.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url)), OUT = here('../e2e/.out/site'), DEMO = here('../e2e/.out/demo/library'), data = join(OUT, 'data');
const T = (t) => `[data-testid=${t}]`, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
execFileSync(process.execPath, [here('./demo-library.mjs'), DEMO], { stdio: 'inherit', windowsHide: true });
rmSync(OUT, { recursive: true, force: true });
mkdirSync(data, { recursive: true });
writeFileSync(join(data, 'index.json'), JSON.stringify({ folders: [DEMO] }));
const { page: p, errors, stop } = await start([], { width: 1600, height: 900 }, data);
try {
  const grid = `${T('grid')} ${T('card')}`;
  /** Opens an item found by its title and goes `share` of the way in. */
  const play = async (title, share) => {
    await p.fill(T('lib-q'), title);
    await p.locator(grid, { hasText: title }).first().click();
    await p.waitForFunction(() => { const v = document.querySelector('video.film'); return v?.readyState >= 2 && v.duration > 0; }, null, { timeout: 20000 });
    await p.evaluate((u) => new Promise((ok) => { const v = document.querySelector('video.film'); v.onseeked = ok; v.currentTime = v.duration * u; }), share);
    await sleep(700);
  };
  const back = async () => { await p.keyboard.press('Escape'); await p.waitForSelector(T('library')); await p.fill(T('lib-q'), ''); };
  await p.waitForSelector(grid);
  const titles = (await p.locator(`${grid}:not(:has-text("No video"))`).evaluateAll((l) => l.map((c) => c.querySelector('.t')?.textContent.trim()))).filter(Boolean);
  const some = [...new Set(titles)].filter((t) => t !== 'Ten Minute Horizon').slice(0, 6);
  for (const [i, t] of some.entries()) { await play(t, 0.25 + i * 0.09); await back(); }
  await play('Ten Minute Horizon', 0.437);
  await p.evaluate(() => document.querySelector('video.film').play());
  await sleep(2500); // whatever a key or the opening said is gone
  await p.mouse.move(800, 420); await p.mouse.move(806, 424);
  await sleep(500);
  if (await p.locator(`${T('said')}, .blip, .alert`).count()) throw new Error('a message lies over the player');
  await p.screenshot({ path: join(OUT, 'player.png') });
  await back();
  await p.evaluate(() => document.activeElement.blur());
  await p.mouse.move(2, 898);
  // every card on screen has its frame; the one no WebView can decode never gets one
  await p.waitForFunction(() => { const on = [...document.querySelectorAll('[data-testid=library] [data-testid=card]')].filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }); return on.length && on.every((c) => c.querySelector('img.on') || /No video/.test(c.textContent)); }, null, { timeout: 60000 }).catch(() => console.log('some cards have no frame'));
  await sleep(700);
  await p.screenshot({ path: join(OUT, 'library.png') });
  if (process.argv.includes('all')) {
    const shot = async (name) => { await sleep(600); await p.screenshot({ path: join(OUT, `x-${name}.png`) }); };
    await p.hover('.row [data-testid=card]'); await shot('row');
    await p.keyboard.press('Control+,'); await shot('settings'); await p.click(T('settings-close'));
    await p.click(T('tab-stats')); await shot('stats');
    await p.click(T('tab-problems')); await shot('problems');
    await p.click(T('tab-home'));
    await p.click(T('view-list')); await shot('list'); await p.click(T('view-wall'));
    await p.locator(grid).first().focus(); await p.keyboard.press('i'); await shot('info');
    await p.locator(`${T('info')} button`, { hasText: 'Edit pack' }).click().catch(() => {}); await sleep(2500); await shot('editor');
    await p.keyboard.press('Escape'); await sleep(500);
    await play('Ten Minute Horizon', 0.6);
    await p.keyboard.press('i'); await shot('details');
    await p.keyboard.press('d'); await shot('device'); await p.keyboard.press('d');
    await p.click(T('more')); await shot('options'); await p.keyboard.press('Escape');
    await p.keyboard.press('?'); await shot('keys');
  }
  if (errors.length) console.log(errors.join('\n'));
} finally { await stop(); }
