// bench.desktop.mjs -- how fast the desktop app reads files, in the real window on the hidden desktop (e2e/shell.mjs):
//  - card click to first frame, for a pack with a 10 minute, 2 GB video and for a loose 200 MB video (which is hashed)
//  - seek latency in the 10 minute video: currentTime set to seeked, 40 places in a fixed order
//  - thumbnails per second, from the times of the JPEGs the index gets
// The videos are H.264, 1920x1080, 30 fps, a keyframe every 2 s, about 27 Mb/s, made once into e2e/.out/ (4.5 GB with the
// pack). Run: npm run build:app && node e2e/bench.desktop.mjs
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { start, DIR } from './shell.mjs';
import { buildFixture, writeZipFile, OUT } from './fixture.mjs';

const THUMBS = 16, OPENS = 7, SEEKS = 40;
const fx = buildFixture(), at = (n) => fileURLToPath(new URL(n, OUT));
const minute = at('bench.1min.mp4'), ten = at('bench.10min.mp4'), pack = at('bench.paw');
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { windowsHide: true });
if (!existsSync(minute)) ff('-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', '-t', '60', '-vf', 'noise=alls=20:allf=t', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '60', '-b:v', '27M', '-minrate', '27M', '-maxrate', '27M', '-bufsize', '27M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', minute);
if (!existsSync(ten)) ff('-stream_loop', '9', '-i', minute, '-c', 'copy', '-movflags', '+faststart', ten);
if (!existsSync(pack)) {
  const size = statSync(ten).size, video = { name: 'bench.mp4', role: 'video', size, sha256: '0'.repeat(64) };
  const rest = fx.files.slice(1), m = { ...fx.manifest, created: '2026-12-23T00:00:00.000Z', video: { ...fx.manifest.video, name: 'bench.mp4', durationMs: 600000, size }, files: [video, ...fx.manifest.files.slice(1)] };
  writeZipFile(pack, [{ name: 'paw.json', data: Buffer.from(JSON.stringify(m)) }, { name: video.name, zeros: size, file: ten }, ...rest]);
}
const lib = join(DIR, 'bench-library'), data = join(DIR, 'bench-data');
for (const d of [lib, data]) { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); }
linkSync(pack, join(lib, 'bench.paw'));
for (let i = 1; i < THUMBS; i++) { linkSync(minute, join(lib, `v${i}.mp4`)); writeFileSync(join(lib, `v${i}.funscript`), fx.files[3].data); }
writeFileSync(join(data, 'index.json'), JSON.stringify({ folders: [lib] }));

const stats = (v) => { const s = [...v].sort((a, b) => a - b), q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1); return `median ${q(0.5)} ms, p95 ${q(0.95)} ms, first ${v[0].toFixed(1)} ms (${v.length})`; };
const a = await start([], { width: 1600, height: 1800 }, data);
try {
  const P = a.page, jpegs = () => { try { return readdirSync(join(data, 'thumbs')); } catch { return []; } };
  for (let i = 0; i < 600 && jpegs().length < THUMBS; i++) await new Promise((ok) => setTimeout(ok, 200));
  const t = jpegs().map((n) => statSync(join(data, 'thumbs', n)).mtimeMs).sort((x, y) => x - y);
  console.log(`thumbnails: ${((t.length - 1) / ((t.at(-1) - t[0]) / 1000)).toFixed(2)} a second (${t.length})`);
  const kb = jpegs().map((n) => statSync(join(data, 'thumbs', n)).size / 1024);
  console.log(`JPEG per frame: ${(kb.reduce((x, y) => x + y) / kb.length).toFixed(1)} KB on average, a noisy test pattern`);
  await P.waitForTimeout(3000); // the rescan after the last frame
  const open = (sel) => P.evaluate(async (s) => {
    const t0 = performance.now();
    document.querySelector(s).click();
    for (;;) {
      await new Promise((ok) => requestAnimationFrame(ok));
      const v = document.querySelector('main video');
      if (v?.readyState >= 2) return performance.now() - t0;
      if (performance.now() - t0 > 30000) throw new Error('no frame within 30 s');
    }
  }, sel);
  for (const [name, sel] of [['pack, 10 min', '[data-testid=grid] [data-key^="paw:bench.paw"]'], ['loose, 1 min', '[data-testid=grid] [data-key^="video:v1.mp4"]']]) {
    const took = [];
    for (let i = 0; i < OPENS; i++) {
      await P.waitForSelector(sel);
      took.push(await open(sel));
      if (i === 0 && name.startsWith('pack')) {
        const seeks = await P.evaluate(async (n) => {
          const v = document.querySelector('main video'), out = [];
          let x = 7;
          for (let i = 0; i < n; i++) {
            x = (x * 16807) % 2147483647;
            const t0 = performance.now(), done = new Promise((ok) => { v.onseeked = ok; });
            v.currentTime = (x / 2147483647) * (v.duration - 1);
            await done;
            out.push(performance.now() - t0);
          }
          return out;
        }, SEEKS);
        console.log(`seek: ${stats(seeks)}`);
      }
      await P.click('[data-testid=to-library]');
      await P.waitForSelector('[data-testid=library]');
      await P.waitForTimeout(500);
    }
    console.log(`click to first frame, ${name}: ${stats(took)}`);
  }
  if (a.errors.length) console.log('page errors:', a.errors);
} finally { await a.stop(); }
