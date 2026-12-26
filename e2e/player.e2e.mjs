// The player's screen in a headless browser over a made-up 90 s video (slow waves of colour) and script: the video fills the
// window, plays when it opens, the controls go while it plays and come back, the timeline seeks, previews a frame and is
// not redrawn while the video plays. Pictures go to e2e/.out/player-*.png. Muted.
// Run: npm run build && node e2e/player.e2e.mjs
import { launch } from './guard.mjs';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { writeBean, parse } from '../src/vendor/paw.js';

const out = (n) => fileURLToPath(new URL(`./.out/${n}`, import.meta.url));
mkdirSync(out(''), { recursive: true });
const film = out('Glasshouse, Night Shift.mp4'), LEN = 90000;
// drawn small and scaled up, so it is soft and quick to make
const U = '(0.5+0.5*sin(X/21+T/9+1.6*sin(Y/15+T/13)))', V = '(0.5+0.5*sin(Y/13-T/11+1.3*sin(X/24+T/17)))';
const waves = `color=black:s=96x54:r=24:d=90,format=gbrp,geq=r='18+205*${U}*${V}+22*${V}':g='12+135*${U}*${V}*${V}+26*(1-${U})*${V}':b='44+95*(1-${V})*${U}+70*${V}',scale=960:540:flags=bicubic`;
if (!existsSync(film)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', waves, '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '900k', '-g', '48', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', film]);
// strokes whose length follows a slow wave, with a still part
const strokes = (k, still) => { const K = []; for (let t = 0, up = false; t < LEN; up = !up) { K.push([Math.round(t), up ? 900 : 100]); const s = Math.sin((t / LEN) * Math.PI * k); t += t > still && t < still + 6000 ? 6000 : 230 + 900 * (1 - s * s); } return K; };
const bean = (label, author, k, still) => writeBean({ label, author, fingerprint: { durationMs: LEN, fps: [24, 1] }, documents: [{ apply: 'replace', paw: parse(JSON.stringify({ format: 'paw', version: 1, durationMs: LEN, channels: { stroke: strokes(k, still) }, sections: [{ name: 'loop', t0: 12000, t1: 40000 }, { name: 'climax', t0: 70000, t1: 88000 }] })) }] });
const files = [film, out('teaser.bean'), out('full.bean')]; // the last one named plays
writeFileSync(files[2], bean('Full length', 'Ember Lane', 3, 45000));
writeFileSync(files[1], bean('Slow start', 'Ember Lane', 1.3, 20000));

const server = await preview({ preview: { port: 0, host: '127.0.0.1' } });
const browser = await launch({ args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
try {
  const open = async ({ prefs, ...o } = {}) => {
    const p = await browser.newPage({ viewport: { width: 1600, height: 900 }, ...o });
    if (prefs) await p.addInitScript((j) => { if (!localStorage.getItem('pawplayer.prefs')) localStorage.setItem('pawplayer.prefs', j); }, JSON.stringify(prefs));
    p.errors = [];
    p.on('pageerror', (e) => p.errors.push(e.message));
    p.on('console', (m) => m.type() === 'error' && p.errors.push(m.text()));
    // every cell drawn on a canvas, counted; for the film of the strokes ahead, how many times it was drawn
    await p.addInitScript(() => { window.draws = window.films = 0; let last = -1; const f = CanvasRenderingContext2D.prototype.fillRect; CanvasRenderingContext2D.prototype.fillRect = function (...a) { if (this.canvas.closest?.('.reel')) { if (performance.now() - last > 50) window.films++; last = performance.now(); } else window.draws++; return f.apply(this, a); }; });
    await p.goto(server.resolvedUrls.local[0]);
    await p.setInputFiles('[data-testid=file-input]', files);
    await p.waitForFunction(() => document.querySelector('video.film')?.currentTime > 0.2, null, { timeout: 20000 });
    return p;
  };
  const shot = (p, n) => p.screenshot({ path: out(`player-${n}.png`) });
  const still = (p, s) => p.evaluate((x) => new Promise((ok) => { const v = document.querySelector('video.film'); v.pause(); v.onseeked = () => requestAnimationFrame(() => requestAnimationFrame(ok)); v.currentTime = x; }), s);
  const quiet = (p) => p.evaluate(() => document.querySelector('main.screen').classList.contains('quiet'));

  const p = await open({ prefs: { lens: false } }); // the motion in a lane of its own; in the timeline it is below
  const box = await p.locator('video.film').boundingBox();
  assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 1600, 900], 'the video has the whole window');
  assert.equal(await p.textContent('.head0 h1'), 'Glasshouse, Night Shift');
  assert.equal(await p.textContent('.head0 .title p'), 'Ember Lane');
  // it plays, nothing moves: the controls go, and the timeline draws nothing
  await p.mouse.move(800, 300);
  await p.waitForFunction(() => document.querySelector('main.screen').classList.contains('quiet'), null, { timeout: 5000 });
  await p.waitForTimeout(300);
  await shot(p, 'quiet');
  await p.mouse.move(820, 320);
  await p.waitForFunction(() => !document.querySelector('main.screen').classList.contains('quiet'));
  await p.evaluate(() => { window.draws = window.films = 0; });
  const t0 = await p.evaluate(() => Number(document.querySelector('[data-testid=head]').dataset.t));
  await p.waitForTimeout(1000);
  assert.ok(await p.evaluate(() => Number(document.querySelector('[data-testid=head]').dataset.t)) > t0 + 500, 'it plays');
  assert.equal(await p.evaluate(() => window.draws), 0, 'no cell is drawn while the video plays');
  assert.ok(await p.evaluate(() => window.films) <= 1, 'the strokes ahead slide, they are not drawn for each frame');
  // on the controls they stay
  const line = await p.locator('[data-testid=strip]').boundingBox();
  await p.mouse.move(line.x + 300, line.y + 100);
  await p.waitForTimeout(3000);
  assert.equal(await quiet(p), false, 'the pointer rests on the controls');
  // a click on the video pauses, and paused the controls stay
  await p.mouse.click(700, 300);
  assert.equal(await p.evaluate(() => document.querySelector('video.film').paused), true);
  // the timeline: a click seeks, hovering shows the frame there
  await p.mouse.click(line.x + line.width * 0.42, line.y + 20);
  await p.waitForFunction(() => Math.abs(document.querySelector('video.film').currentTime - 37.8) < 0.2);
  await p.mouse.move(line.x + line.width * 0.62, line.y + 20);
  await p.waitForFunction(() => { const v = document.querySelector('.peek video'); return v?.classList.contains('seen') && !v.seeking && Math.abs(v.currentTime - 55.8) < 0.2; }, null, { timeout: 10000 });
  assert.match(await p.textContent('[data-testid=peek] p'), /^0:55/);
  await p.waitForTimeout(300);
  await shot(p, 'hover');
  await p.mouse.move(line.x + line.width * 0.8, line.y + 20);
  assert.match(await p.textContent('[data-testid=peek] p'), /^1:12\s*Climax/);
  assert.ok(Math.abs(await p.evaluate(() => document.querySelector('video.film').currentTime) - 37.8) < 0.2, 'hovering does not seek');
  // the strokes ahead: the dot is the script's position, a drag pulls the film along, a click goes there, the wheel shows more
  const ahead = await p.locator('[data-testid=ahead]').boundingBox(), sec = () => p.evaluate(() => document.querySelector('video.film').currentTime), near = (s) => p.waitForFunction((x) => Math.abs(document.querySelector('video.film').currentTime - x) < 0.06, s, { timeout: 5000 });
  await still(p, 30);
  await p.mouse.move(ahead.x + 900, ahead.y + 40);
  await p.mouse.down();
  await p.mouse.move(ahead.x + 900 - ahead.width / 4, ahead.y + 40, { steps: 5 });
  await p.mouse.up();
  await near(32); // a quarter of 8 s
  await p.mouse.click(ahead.x + ahead.width * 0.62, ahead.y + 40);
  await near(36);
  await p.mouse.wheel(0, 100);
  await p.waitForSelector('[data-testid=ahead][data-span="12"]');
  await p.mouse.wheel(0, -100);
  await p.waitForSelector('[data-testid=ahead][data-span="8"]');
  // moments: H marks and says so, J goes round them, H on one takes it away
  await p.keyboard.press('h');
  assert.equal(await p.textContent('[data-testid=said]'), 'Moment 1 marked');
  await still(p, 60);
  await p.keyboard.press('h');
  assert.equal(await p.locator('[data-testid=moment]').count(), 2);
  await shot(p, 'moments');
  await p.keyboard.press('j');
  assert.equal(await p.textContent('[data-testid=said]'), 'Moment 1 of 2');
  await near(36);
  await p.keyboard.press('j');
  await near(60);
  await p.keyboard.press('h');
  assert.equal(await p.locator('[data-testid=moment]').count(), 1);
  await p.waitForSelector('[data-testid=said]', { state: 'detached' });
  // a digit goes that many tenths in, and says so; the wheel over the picture is the volume
  await p.keyboard.press('5');
  await near(45);
  assert.equal(await p.textContent('[data-testid=said]'), '50%');
  await p.mouse.move(800, 300);
  await p.mouse.wheel(0, 120);
  await p.waitForFunction(() => /Volume \d+%|Muted/.test(document.querySelector('[data-testid=said]')?.textContent));
  // C copies the frame at the video's own size; the clipboard here is a stand-in, never this PC's
  await p.evaluate(() => { navigator.clipboard.write = async ([item]) => { const b = await createImageBitmap(await item.getType('image/png')); window.copied = [b.width, b.height]; }; });
  await p.keyboard.press('c');
  await p.waitForFunction(() => window.copied);
  assert.deepEqual(await p.evaluate(() => window.copied), await p.evaluate(() => { const v = document.querySelector('video.film'); return [v.videoWidth, v.videoHeight]; }));
  // X goes to a fast part; the time shows what is left
  await p.keyboard.press('x');
  assert.equal(await p.textContent('[data-testid=said]'), 'Next fast part');
  await p.click('[data-testid=time]');
  assert.match(await p.textContent('[data-testid=time]'), /\/ −\d:\d\d/);
  await p.click('[data-testid=time]');
  // ---- the picture: Ctrl and the wheel zoom at the pointer, a drag moves it and does not pause, a double-click has all of it again
  const film = () => p.locator('video.film').boundingBox(), fit = (b) => [b.x, b.y, b.width, b.height].map(Math.round);
  await still(p, 30);
  await p.mouse.move(400, 225); // a quarter in from the left and the top
  await p.keyboard.down('Control');
  for (let i = 0; i < 4; i++) await p.mouse.wheel(0, -120);
  await p.keyboard.up('Control');
  const near4 = await film(), k = near4.width / 1600;
  assert.ok(k > 2, `${k}`);
  assert.ok(Math.abs(near4.x - 400 * (1 - k)) < 2 && Math.abs(near4.y - 225 * (1 - k)) < 2, 'what is under the pointer stays there');
  assert.equal(await p.evaluate(() => scrollX + document.documentElement.scrollLeft), 0);
  await p.mouse.down(); await p.mouse.move(300, 175, { steps: 5 }); await p.mouse.up();
  const moved = await film();
  assert.deepEqual([Math.round(moved.x - near4.x), Math.round(moved.y - near4.y)], [-100, -50]);
  assert.equal(await p.evaluate(() => document.querySelector('video.film').paused), true, 'a drag is not a click');
  await shot(p, 'zoom');
  await p.mouse.move(700, 300); await p.mouse.down(); await p.mouse.move(1590, 890, { steps: 5 }); await p.mouse.up();
  await p.mouse.move(100, 100); await p.mouse.down(); await p.mouse.move(1590, 890, { steps: 5 }); await p.mouse.up();
  assert.deepEqual(fit(await film()).slice(0, 2), [0, 0], 'its edge stops at the edge');
  await p.mouse.dblclick(800, 300);
  assert.deepEqual(fit(await film()), [0, 0, 1600, 900]);
  assert.equal(await p.evaluate(() => !!document.fullscreenElement), false);
  // R turns it: its width is the window's height; kept with the video, and Reset has it as it was
  await p.keyboard.press('r');
  const turned = await film();
  assert.ok(turned.height <= 901 && turned.width < 520 && Math.abs(turned.x + turned.width / 2 - 800) < 1, JSON.stringify(turned));
  await p.click('[data-testid=more]'); await p.click('[data-testid=opt-picture]'); await p.click('[data-testid=flip]');
  await shot(p, 'turned');
  await p.waitForTimeout(400);
  assert.deepEqual(await p.evaluate(() => { const { turn, flip } = Object.values(JSON.parse(localStorage.getItem('pawplayer.library'))).find((x) => x.pic).pic; return [turn, flip]; }), [90, true]);
  await p.click('[data-testid=pic-reset]');
  assert.deepEqual(fit(await film()), [0, 0, 1600, 900]);
  // a video with no black borders is told so; one that is said to have them fills the window with what is inside
  await p.click('[data-testid=crop-find]');
  await p.waitForFunction(() => /No black borders/.test(document.querySelector('[data-testid=said]')?.textContent), null, { timeout: 10000 });
  await p.selectOption('[data-testid=crop]', '1');
  assert.ok((await film()).width <= 1601 && await p.evaluate(() => getComputedStyle(document.querySelector('video.film')).clipPath.startsWith('inset')));
  await p.click('[data-testid=pic-reset]');
  await p.click('[data-testid=more]');
  // ---- chapters: named on the timeline and in Details, a key apart
  await still(p, 5);
  await p.keyboard.press('PageDown');
  assert.equal(await p.textContent('[data-testid=said]'), 'Loop');
  await near(12);
  await p.keyboard.press('PageDown'); await near(70);
  await still(p, 75);
  await p.keyboard.press('PageUp'); await near(70);
  await p.keyboard.press('PageUp'); await near(12);
  await p.click('[data-testid=section] >> text=Climax');
  await near(70);
  // ---- closer on the timeline: the wheel shows a part, a click in it seeks there, and that part goes on with the playhead
  const win = async () => (await p.getAttribute('[data-testid=strip]', 'data-win'))?.split(',').map(Number);
  await still(p, 45);
  await p.mouse.move(line.x + line.width / 2, line.y + 20);
  for (let i = 0; i < 8; i++) await p.mouse.wheel(0, -120);
  const [w0, w1] = await win();
  assert.ok(w1 - w0 >= 10000 && w1 - w0 < 10010 && w0 < 45000 && w1 > 45000, `${w0} to ${w1}`);
  await p.mouse.click(line.x + line.width * 0.25, line.y + 20);
  await near((w0 + (w1 - w0) / 4) / 1000);
  await shot(p, 'closer');
  await p.mouse.move(800, 300);
  await still(p, 80);
  await p.waitForFunction(() => { const [a, b] = document.querySelector('[data-testid=strip]').dataset.win.split(','); return a < 80000 && b > 80000; });
  await p.click('[data-testid=whole]');
  assert.equal(await win(), undefined);
  // ---- ? is every key; the side panel's edge is dragged, and kept
  await p.keyboard.press('?');
  assert.match(await p.textContent('[data-testid=sheet]'), /Zoom in.*Ctrl.*=/);
  await shot(p, 'sheet');
  await p.keyboard.press('?');
  await p.waitForSelector('[data-testid=sheet]', { state: 'detached' });
  await p.keyboard.press('i');
  const edge = await p.locator('[data-testid=grip]').boundingBox();
  await p.mouse.move(edge.x + 4, 400); await p.mouse.down(); await p.mouse.move(1000, 400, { steps: 4 }); await p.mouse.up();
  assert.ok(Math.abs((await p.locator('aside.side').boundingBox()).width - 600) < 3);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('pawplayer.prefs')).deck), 600);
  await p.click('[data-testid=chapter] >> text=Loop'); await near(12);
  await p.waitForTimeout(150);
  await shot(p, 'details-wide');
  await p.mouse.dblclick(1000, 400);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('pawplayer.prefs')).deck), 0);
  await p.keyboard.press('i');
  // the sleep timer says so on the bar, and as the video ends everything stops
  await p.click('[data-testid=more]'); await p.click('[data-testid=opt-play]'); await p.click('[data-testid=sleep-30]');
  assert.equal(await p.textContent('[data-testid=nap]'), 'Sleep 30 min');
  await p.click('[data-testid=sleep-end]');
  await p.evaluate(() => { const v = document.querySelector('video.film'); v.currentTime = 89.8; return v.play(); });
  await p.waitForFunction(() => /Sleep timer/.test(document.querySelector('[data-testid=said]')?.textContent));
  assert.equal(await p.locator('[data-testid=nap]').count(), 0);
  assert.match(await p.getAttribute('[data-testid=play]', 'title'), /^Play again/);
  await p.click('[data-testid=more]');
  await p.keyboard.press('w'); // it was watched to its end
  // the picture's own menu: its commands with their keys, inside the window, gone on Esc
  await p.mouse.click(1590, 200, { button: 'right' });
  const pm = await p.locator('[data-testid=player-menu]').boundingBox();
  assert.ok(pm.x >= 0 && pm.x + pm.width <= 1600 && pm.y + pm.height <= 900);
  assert.match(await p.textContent('[data-testid=pm-loop]'), /Set loop start.*L/);
  await p.keyboard.press('Escape');
  await p.waitForSelector('[data-testid=player-menu]', { state: 'detached' });
  // this video's own script timing moves the script, not the video
  await still(p, 37.8);
  const posAt = () => p.evaluate(() => document.querySelector('[data-testid=marker]').dataset.pos);
  const before = await posAt();
  await p.click('[data-testid=motion-open]');
  for (let i = 0; i < 5; i++) await p.click('[data-testid=shift-more]');
  assert.equal(await p.textContent('[data-testid=shift]'), '+50 ms');
  assert.notEqual(await posAt(), before);
  await p.click('[data-testid=shift]');
  assert.equal(await posAt(), before);
  // the tube: at the script's place, dragged, kept
  await p.check('[data-testid=sim-on]');
  assert.ok(Math.abs(Number(await p.getAttribute('[data-testid=sim]', 'data-at')) - Number(before) / 1000) < 0.002);
  const tube = await p.locator('[data-testid=sim]').boundingBox();
  await p.mouse.move(tube.x + 10, tube.y + 50); await p.mouse.down(); await p.mouse.move(400, 250, { steps: 4 }); await p.mouse.up();
  assert.ok((await p.locator('[data-testid=sim]').boundingBox()).x > 330);
  assert.ok(await p.evaluate(() => JSON.parse(localStorage.getItem('pawplayer.prefs')).simAt.x) > 0.2);
  await shot(p, 'tube');
  await p.uncheck('[data-testid=sim-on]');
  await p.click('[data-testid=motion-open]');
  // W: watched, and not
  await p.keyboard.press('w');
  assert.equal(await p.textContent('[data-testid=said]'), 'Watched');
  await p.keyboard.press('w');
  assert.equal(await p.textContent('[data-testid=said]'), 'Not watched');
  // a window taller than the picture: what lies clear of it stays when the controls hide, the rest goes
  for (const [w, h, y, foot, head] of [[1280, 860, 0, 0, 0], [1000, 940, null, 1, 1], [1600, 900, 0, 0, 0]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.evaluate(() => document.querySelector('video.film').play());
    await p.mouse.move(w / 2, 250); await p.mouse.move(w / 2 + 4, 250);
    await p.waitForFunction(() => document.querySelector('main.screen').classList.contains('quiet'), null, { timeout: 5000 });
    await p.waitForTimeout(300);
    const s = await p.evaluate(() => { const o = (q) => Number(getComputedStyle(document.querySelector(q)).opacity), v = document.querySelector('video.film'), top = parseFloat(v.style.objectPosition.split(' ')[1]), film = top + (v.clientWidth * v.videoHeight) / v.videoWidth; return { top, foot: o('.foot'), head: o('.head0'), lane: document.querySelector('.ahead').getBoundingClientRect().top - film }; });
    assert.deepEqual([s.foot, s.head], [foot, head], `${w}x${h}`);
    if (y !== null) assert.equal(s.top, y, `${w}x${h}`);
    if (h * 16 > w * 9 + 1600) assert.ok(s.lane >= -2, `${w}x${h}: the motion ahead lies under the picture (${s.lane})`);
  }
  // G: they go with the controls, or stay while those are hidden
  const seen = () => p.evaluate(() => Number(getComputedStyle(document.querySelector('.ahead')).opacity));
  const rest = async () => { await p.mouse.move(800, 300); await p.waitForFunction(() => document.querySelector('main.screen').classList.contains('quiet'), null, { timeout: 5000 }); await p.waitForTimeout(400); };
  await p.evaluate(() => document.querySelector('video.film').play());
  await rest();
  assert.equal(await seen(), 1);
  const low = await p.locator('[data-testid=ahead]').boundingBox();
  assert.ok(low.y > ahead.y + 60 && low.y + low.height <= 900, 'at the bottom edge');
  await p.keyboard.press('g');
  assert.equal(await p.textContent('[data-testid=said]'), 'Motion ahead: with the controls');
  await rest();
  assert.equal(await seen(), 0);
  await p.keyboard.press('g');
  await still(p, 37.8);
  // Motion, with no device: the curve between points is drawn as it is picked, and kept
  const reel = () => p.evaluate(() => document.querySelector('.ahead canvas').toDataURL());
  await p.click('[data-testid=motion-open]');
  assert.equal(await p.getAttribute('[data-testid=interp-pchip]', 'aria-pressed'), 'true');
  const drawn = new Set([await reel()]);
  for (const k of ['makima', 'linear', 'step']) { await p.click(`[data-testid=interp-${k}]`); await p.waitForTimeout(60); drawn.add(await reel()); await shot(p, `motion-${k}`); }
  assert.equal(drawn.size, 4, 'each curve is drawn');
  assert.match(await p.textContent('[data-testid=interp-says]'), /^Waits at each point/);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('pawplayer.device')).interp), 'step');
  await p.selectOption('[data-testid=ahead-span]', '12');
  await p.waitForSelector('[data-testid=ahead][data-span="12"]');
  await p.selectOption('[data-testid=ahead-span]', '8');
  await p.click('[data-testid=interp-pchip]');
  await p.waitForTimeout(60);
  await shot(p, 'motion');
  await p.click('[data-testid=more]');
  assert.equal(await p.locator('[data-testid=motion]').count(), 0, 'Options takes its place');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('[data-testid=options]').count(), 0);
  // B: the other script, drawn anew
  await p.keyboard.press('b');
  assert.equal(await p.inputValue('[data-testid=script]'), 'teaser.bean');
  await p.waitForTimeout(400);
  assert.ok(await p.evaluate(() => window.draws) > 0);
  // the controls' own values, both ways
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.inputValue('[data-testid=volume]'), '0', 'muted reads as nothing');
  await p.keyboard.press('m');
  await p.waitForFunction(() => document.querySelector('[data-testid=volume]').value === '0.9', null, { timeout: 3000 }); // volumechange is an event of its own
  await p.click('[data-testid=more]');
  await p.click('[data-testid="rate-1.5"]');
  assert.equal(await p.evaluate(() => document.querySelector('video.film').playbackRate), 1.5);
  await p.click('[data-testid=rate-1]');
  await p.click('[data-testid=more]');
  await p.keyboard.press('i');
  await p.mouse.move(500, 300);
  await p.waitForTimeout(200);
  assert.ok((await p.locator('video.film').boundingBox()).width < 1300, 'the panel takes a column');
  await shot(p, 'details');
  await p.keyboard.press('f');
  await p.waitForFunction(() => document.fullscreenElement?.matches('.app'));
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.fullscreenElement);
  assert.deepEqual(p.errors, []);
  await p.close();

  await Promise.all([['small', { viewport: { width: 900, height: 560 } }], ['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true }], ['150', { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 }]].map(async ([n, o]) => {
    const q = await open(o);
    await still(q, 30);
    await q.waitForTimeout(300);
    await shot(q, n);
    assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), `${n}: nothing runs off the window`);
    if (n === 'phone') { // a tap hides the controls, another shows them; it never pauses
      const hidden = (on) => q.waitForFunction((x) => document.querySelector('main.screen').classList.contains('quiet') === x, on, { timeout: 2000 });
      await q.evaluate(() => document.querySelector('video.film').play());
      await q.touchscreen.tap(190, 300);
      await hidden(true);
      await q.touchscreen.tap(190, 300);
      await hidden(false);
      assert.equal(await q.evaluate(() => document.querySelector('video.film').paused), false);
      // hidden, two near a side seek and the controls never show; two in the middle pause, and paused they show
      await q.touchscreen.tap(190, 300);
      await hidden(true);
      await q.evaluate(() => { window.showed = 0; new MutationObserver(() => { if (!document.querySelector('main.screen').classList.contains('quiet')) window.showed++; }).observe(document.querySelector('main.screen'), { attributeFilter: ['class'] }); });
      const was = await q.evaluate(() => document.querySelector('video.film').currentTime);
      await q.touchscreen.tap(350, 300); await q.touchscreen.tap(350, 300);
      await q.waitForFunction((x) => document.querySelector('video.film').currentTime > x + 4.5, was);
      await q.waitForTimeout(400);
      assert.equal(await q.evaluate(() => window.showed), 0, 'two taps leave the controls hidden');
      await q.touchscreen.tap(190, 300); await q.touchscreen.tap(190, 300);
      await q.waitForFunction(() => document.querySelector('video.film').paused);
      // two taps near a side seek and say so; a finger up the right half is the volume
      await q.waitForSelector('[data-testid=said]', { state: 'detached' }); // the next seek counts from 0
      await still(q, 30);
      await q.touchscreen.tap(350, 300); await q.touchscreen.tap(350, 300);
      await q.waitForFunction(() => Math.abs(document.querySelector('video.film').currentTime - 35) < 0.1);
      assert.equal(await q.textContent('[data-testid=said]'), '+5 s');
      const cdp = await q.context().newCDPSession(q), finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      await q.evaluate(() => { const v = document.querySelector('video.film'); v.muted = false; v.volume = 0.5; });
      await finger('touchStart', 300, 400);
      for (let y = 390; y >= 280; y -= 10) await finger('touchMove', 300, y);
      await finger('touchEnd');
      assert.ok(await q.evaluate(() => document.querySelector('video.film').volume) > 0.6);
      assert.match(await q.textContent('[data-testid=said]'), /^Volume/);
      await q.click('[data-testid=panel]');
      await q.waitForTimeout(200);
      await shot(q, 'phone-details');
    }
    assert.deepEqual(q.errors, []);
    await q.context().close();
  }));
  // the motion in the timeline: half of the width is the 8 s around the playhead, what comes before and after has the other half
  const z = await open(), f = await z.locator('[data-testid=strip]').boundingBox(), y = f.y + 40, when = (s, near = 0.15) => z.waitForFunction(([x, n]) => [document.querySelector('video.film').currentTime, document.querySelector('[data-testid=head]').dataset.t / 1000].every((v) => Math.abs(v - x) < n), [s, near]); // the video is there and the line shows it, so the next press lands where X says
  const X = (s, t) => { const a = Math.min(82, Math.max(0, t - 2)); return f.x + f.width * (s < a ? s / 164 : s > a + 8 ? 0.5 + (s - 8) / 164 : a / 164 + (s - a) / 16); };
  const head = () => z.locator('[data-testid=head]').boundingBox();
  assert.equal(await z.locator('.ahead').count(), 0);
  for (const t of [0, 1, 30, 75, 88, 90]) { await still(z, t); assert.ok(Math.abs((await head()).x + 1 - X(t, t)) < 2, `the playhead at ${t} s`); }
  await still(z, 30);
  await z.mouse.click(X(75, 30), y); await when(75);
  await z.mouse.click(X(12, 75), y); await when(12);
  await z.mouse.click(X(15, 12), y); await when(15, 0.06); // among the strokes
  await z.mouse.move(X(60, 15), y); await z.mouse.down(); await z.mouse.move(X(60, 15) - (f.width * 20) / 164, y, { steps: 5 }); await when(40); await z.mouse.up(); // outside them a drag goes at the film's scale
  await z.mouse.move(X(43, 40), y); await z.mouse.down(); await z.mouse.move(X(43, 40) - f.width / 8, y, { steps: 5 }); await z.mouse.up(); await when(42, 0.06); // on them it pulls the film
  await z.mouse.wheel(0, 100); await z.waitForSelector('[data-testid=ahead][data-span="12"]');
  await z.mouse.move(f.x + 4, y); await z.mouse.wheel(0, -100); await z.waitForSelector('[data-testid=ahead][data-span="8"]');
  await still(z, 30); await shot(z, 'lens');
  await z.evaluate(() => document.querySelector('video.film').play());
  await z.mouse.move(800, 300);
  await z.waitForFunction(() => document.querySelector('main.screen').classList.contains('quiet'), null, { timeout: 5000 });
  await z.waitForTimeout(400);
  await z.evaluate(() => { window.draws = window.films = 0; });
  await z.waitForTimeout(1000);
  assert.deepEqual(await z.evaluate(() => [window.draws, window.films <= 1]), [0, true], 'nothing is drawn for each frame');
  const alone = await z.evaluate(() => { const o = (q) => Number(getComputedStyle(document.querySelector(q)).opacity), b = document.querySelector('.tl').getBoundingClientRect(); return [o('.foot'), o('.foot > .tl'), o('.foot .row'), o('.secs'), b.bottom <= innerHeight && b.bottom > innerHeight - 30]; });
  assert.deepEqual(alone, [1, 1, 0, 0, true], 'the line stays alone at the bottom edge');
  await shot(z, 'lens-quiet');
  await z.keyboard.press('g');
  await z.waitForFunction(() => document.querySelector('main.screen').classList.contains('quiet'), null, { timeout: 5000 });
  await z.waitForFunction(() => getComputedStyle(document.querySelector('.foot')).opacity === '0');
  await z.keyboard.press('g');
  await z.click('[data-testid=motion-open]'); await z.uncheck('[data-testid=lens]');
  await z.waitForSelector('.ahead');
  assert.deepEqual(z.errors, []);
  await z.close();

  // the lane on a phone on its side: too low for it between the controls, it shows once they are hidden; and a navigation bar never pushes it onto the timeline
  const s = await open({ prefs: { lens: false }, viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  await s.touchscreen.tap(420, 100);
  await s.waitForFunction(() => document.querySelector('main.screen.quiet') && document.querySelector('.ahead').getBoundingClientRect().height > 40);
  await s.context().close();

  // the Android app: its WebView has no full screen for a page, so MainActivity is told, and the phone's Back leaves it. Leaving never stops a device
  const a = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 17) Chrome/159.0 Mobile Safari/537.36' });
  await a.addInitScript(() => {
    window.told = [];
    window.PawPhone = { full: (on, wide) => window.told.push([on, wide]) };
    window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, transformCallback: () => 0, invoke: async () => null };
    Element.prototype.requestFullscreen = () => { throw new Error('the page cannot'); };
  });
  await a.goto(server.resolvedUrls.local[0]);
  await a.setInputFiles('[data-testid=file-input]', files);
  await a.waitForFunction(() => document.querySelector('video.film')?.currentTime > 0.2, null, { timeout: 20000 });
  const fullNow = (on) => a.waitForFunction((x) => document.querySelector('.app').classList.contains('full') === x && window.told.at(-1)[0] === x, on, { timeout: 3000 });
  await a.click('[data-testid=full]');
  await fullNow(true);
  assert.deepEqual(await a.evaluate(() => window.told.at(-1)), [true, true], 'a wide video turns the phone');
  assert.equal(await a.getAttribute('[data-testid=full]', 'aria-label'), 'Leave full screen');
  await a.screenshot({ path: out('player-phone-full.png') });
  await a.click('[data-testid=motion-open]'); await a.uncheck('[data-testid=lens]'); await a.click('[data-testid=motion-open]');
  await (await a.context().newCDPSession(a)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 0, right: 0, bottom: 24 } });
  await a.waitForTimeout(150);
  assert.ok(await a.evaluate(() => document.querySelector('.ahead').getBoundingClientRect().bottom <= document.querySelector('.tl').getBoundingClientRect().top), 'the lane is over the timeline');
  await a.click('[data-testid=full]');
  await fullNow(false);
  await a.click('[data-testid=full]');
  await fullNow(true);
  await a.goBack();
  await fullNow(false);
  assert.equal(await a.isVisible('main.screen'), true, 'Back left full screen alone');
  await a.click('[data-testid=full]');
  await fullNow(true);
  await a.click('[data-testid=to-library]');
  await fullNow(false);
  await a.context().close();
  console.log('player e2e ok');
} finally {
  await browser.close();
  await new Promise((ok) => server.httpServer.close(ok));
}
