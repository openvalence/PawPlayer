// dev/demo-library.mjs -- a library that is safe to show in screenshots, made with ffmpeg on the machine it runs on:
// abstract moving pictures, invented titles, artists, tags and characters, no real footage.
//
//   node dev/demo-library.mjs <dir>                 43 items: packs, loose videos with beans and funscripts, scripts with no
//                                                   video, a 10 minute video with sections, one file WebView2 cannot decode
//   node dev/demo-library.mjs <dir> --scale 3000    that many small items instead, for scrolling and scanning
//
// Files that are there already are kept, so a second run is quick. The videos have a very quiet hum, so the player's sound
// controls look as they do on a real video.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeZip } from '../e2e/fixture.mjs';
import { writeBean, packManifest, parse, bake } from '../src/vendor/paw.js';

const [dir, flag, count] = process.argv.slice(2);
if (!dir || (flag && (flag !== '--scale' || !(+count > 0)))) { console.error('usage: node dev/demo-library.mjs <dir> [--scale <items>]'); process.exit(2); }
mkdirSync(dir, { recursive: true });
const sha = (b) => createHash('sha256').update(b).digest('hex');
/** The same numbers on every run: a small seeded generator (mulberry32). */
const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const ffmpeg = (args) => new Promise((ok, no) => {
  const p = spawn('ffmpeg', ['-v', 'error', '-y', '-threads', '4', ...args], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  p.on('error', no).on('close', (c) => (c ? no(new Error(`ffmpeg ended with ${c}: ${args.join(' ')}`)) : ok()));
});
/** f over the list, n at a time. */
const pool = async (list, n, f) => { const q = [...list.entries()]; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = q.shift());) await f(x[1], x[0]); })); };

// ---- the pictures ----
const PALETTES = [
  ['0x0b1026', '0x3a1c71', '0xd76d77', '0xffaf7b'], ['0x021b2b', '0x0f5e73', '0x2ec4b6', '0xe0fbfc'], ['0x1a0b1f', '0x6a0572', '0xab83a1', '0xf5e6cc'],
  ['0x0a1f12', '0x1f6f4a', '0x9bc53d', '0xfde74c'], ['0x120a2a', '0x3d2c8d', '0x916bbf', '0xc996cc'], ['0x240a0a', '0x8c1c13', '0xe07a1f', '0xf6d186'],
  ['0x050b18', '0x1d3f72', '0x4da6ff', '0xf2f7ff'], ['0x101010', '0x3b3b45', '0xa39ba8', '0xf0ead6'],
];
const rgb = (c) => [2, 4, 6].map((i) => parseInt(c.slice(i, i + 2), 16));
const small = (w, h, k) => `${2 * Math.round(w / k / 2)}x${2 * Math.round(h / k / 2)}`;
const plane = (p, f) => { const v = p.map(rgb); return ['r', 'g', 'b'].map((n, k) => `${n}='${f(v.map((c) => c[k]))}'`).join(':'); };
const gradient = (type, n = 4) => (w, h, fps, p, s) => `gradients=s=${w}x${h}:r=${fps}:type=${type}:n=${n}:c0=${p[0]}:c1=${p[2]}:c2=${p[1]}:c3=${p[3]}:speed=0.0${2 + (s % 5)}:seed=${s}`;
// the three upper colours over the darkest, each following its own slow wave
const waves = (a, b) => (w, h, fps, p, s) => `nullsrc=s=${small(w, h, 8)}:r=${fps},format=gbrp,geq=${plane(p, (c) =>
  `${c[0]}+${(c[1] - c[0])}*(0.5+0.5*sin(X/${a}+T*1.3+${s}))+${(c[2] - c[1])}*pow(0.5+0.5*sin(hypot(X-W/2,Y-H/2)/${b}-T*2.1),2)+${(c[3] - c[2])}*pow(0.5+0.5*sin((X+Y)/${a + 5}+T*1.7+2*sin(Y/${b}+T)),6)`)},scale=${w}:${h}:flags=bicubic`;
const LOOKS = [
  gradient('radial'), waves(14, 9), gradient('spiral', 4),
  (w, h, fps, p, s) => `mandelbrot=s=${w}x${h}:r=${fps}:start_scale=${0.9 / (1 + (s % 6))}:end_pts=${4 + (s % 5)}00:maxiter=600:inner=black,hue=h=${(s * 47) % 360}:s=0.75`,
  (w, h, fps, p, s) => `life=s=${small(w, h, 5)}:r=${fps}:mold=60:ratio=0.32:seed=${s}:life_color=${p[3]}:death_color=${p[1]}:mold_color=${p[0]},scale=${w}:${h}:flags=bicubic,gblur=2`,
  waves(23, 5), gradient('circular', 3),
  (w, h, fps, p, s) => `cellauto=s=${small(w, h, 4)}:r=${fps}:rule=${[30, 110, 73, 150][s % 4]}:random_seed=${s}:full=1,format=gray,format=gbrp,lutrgb=${plane(p, (c) => `${c[0]}+(${c[3] - c[0]})*val/255`)},scale=${w}:${h}:flags=neighbor,gblur=1.2`,
  gradient('linear'), waves(8, 17),
];
const SIZES = { wide: [1280, 720], four: [960, 720], tall: [720, 1280], ultra: [1680, 720] };

// ---- the scripts ----
/** Strokes over `ms`: parts [{t0, t1, slow, fast, lo, hi}], the stroke time gliding between slow and fast ms, the depth between lo and hi. */
function strokes(parts, r) {
  const K = [[0, 500]];
  for (const p of parts) {
    if (p.rest) { K.push([p.t0 + 400, 80], [p.t1, 80]); continue; }
    let t = Math.max(p.t0, K.at(-1)[0] + 200), up = true;
    while (t < p.t1) {
      const f = (t - p.t0) / (p.t1 - p.t0), beat = p.slow + (p.fast - p.slow) * f + 90 * Math.sin(f * 14 + p.t0), d = 0.75 + 0.25 * Math.sin(f * 9 + p.t0);
      const at = up ? p.hi - (1 - d) * 300 * r() : p.lo + (1 - d) * 300 * r();
      K.push([Math.round(t), Math.max(0, Math.min(1000, Math.round(at)))]);
      up = !up;
      t += Math.max(110, beat * (0.92 + 0.16 * r()));
    }
  }
  return K.filter((k, i) => !i || k[0] > K[i - 1][0]);
}
const sway = (ms, every, r) => Array.from({ length: Math.floor(ms / every) + 1 }, (_, i) => [i * every, Math.round(500 + (i % 2 ? 1 : -1) * (120 + 280 * r()))]);
function paw(ms, axes, r, parts = null) {
  const n = ms > 9000 ? 3 : 2, cut = (i) => Math.round((ms * i) / n);
  parts ??= Array.from({ length: n }, (_, i) => { const slow = 380 + 520 * r(); return { t0: cut(i), t1: cut(i + 1), slow, fast: slow * (0.4 + 0.7 * r()), lo: 60 + 200 * r(), hi: 750 + 240 * r() }; });
  const channels = Object.fromEntries(axes.map((a, i) => [a, i ? sway(ms, [700, 950, 1300][i % 3], r) : strokes(parts, r).filter((k) => k[0] <= ms)]));
  return parse(JSON.stringify({ format: 'paw', version: 1, durationMs: ms, meta: { creator: 'Demo library', tool: 'dev/demo-library.mjs' }, channels,
    layers: [{ id: 'depth', kind: 'range', label: 'Depth', keys: [[0, 250, 750]] }],
    controls: [{ id: 'depth', type: 'number', label: 'Depth', default: 0, min: 0, max: 1, step: 0.05, binds: [{ layer: 'depth', param: 'strength' }] }],
    presets: [{ id: 'full', label: 'Full', values: { depth: 0 } }, { id: 'soft', label: 'Soft', values: { depth: 1 } }], defaultPreset: 'full',
    sections: parts.filter((p) => p.name || !p.rest).map((p, i) => ({ name: p.name ?? ['intro', 'loop', 'outro'][i], t0: p.t0, t1: Math.min(p.t1, ms), ...(p.label ? { label: p.label } : {}) })) }));
}

// ---- the names ----
const TITLES = ['Copper Tide', 'Lantern Season', 'Slow Orbit', 'Paper Aurora', 'The Glass Orchard', 'Night Ferry', 'Ember Field', 'Low Sun, Long Shadow', 'Marble Weather', 'Second Hand Stars',
  'Velvet Static', 'A Map of Small Rivers', 'Quiet Engine', 'Harbour Lights', 'Fern and Wire', 'Halcyon Loop', 'Winter Arcade', 'Soft Machine Hours', 'Tangerine Drift', 'North of the Dunes',
  'Cinder Path', 'Blue Hour Radio', 'Moss Cathedral', 'The Long Way Round: an extended evening in four movements, with an encore', 'Kite String', 'Saltwater Clock', 'Pale Comet', 'Rooftop Rain', 'Opal Traffic', 'Sundial',
  'Honey and Slate', 'Falling Upstairs', 'Thistle Down', 'Mirror Lake', 'Afterglow Avenue', 'Tin Moon', 'Silk Horizon', 'Driftwood Choir', 'Amber Signal', 'Undertow', 'Far Lantern'];
const ARTISTS = ['Studio Perigee', 'Marlo Finch', 'Oddwater', 'Juniper Vale', 'Halfmoon Works', 'Tessel', 'Kestrel & Co'];
const TAGS = ['Ambient', 'Loop', 'Slow', 'Fast', 'Gradient', 'Fractal', 'Night', 'Warm', 'Cold', 'Grain', 'Two axes', 'Short', 'Favourite', 'Series one', 'Series two'];
const CHARACTERS = ['Rook', 'Isolde', 'Bramble', 'Captain Ash', 'Wren', 'Nim'];
const pickSome = (list, n, r) => { const l = [...list]; return Array.from({ length: n }, () => l.splice(Math.floor(r() * l.length), 1)[0]); };

const APP = { name: 'Pawscript', version: '0.3.0', commit: null }, NOW = Date.UTC(2026, 11, 20, 18), aged = (f, i) => { const t = new Date(NOW - i * 7.3 * 3600e3); utimesSync(f, t, t); };
/** A .paw of the parts given: bean and funscripts are texts, scripts {name: text}. */
function pack({ title, tags, artist, characters, i, video, name, meta, beans, scripts }) {
  const files = [{ name, role: 'video', data: video }, ...Object.entries(beans).map(([n, t]) => ({ name: n, role: 'bean', data: Buffer.from(t) })), ...Object.entries(scripts).map(([n, t]) => ({ name: n, role: 'script', data: Buffer.from(t) }))];
  const m = { ...packManifest({ title, tags, artist, characters, created: new Date(NOW - i * 7.3 * 3600e3).toISOString(), app: APP, video: { name, ...meta, size: video.length } }), files: files.map((f) => ({ name: f.name, role: f.role, size: f.data.length, sha256: sha(f.data) })) };
  return writeZip([{ name: 'paw.json', data: Buffer.from(JSON.stringify(m)) }, ...files]);
}
const funscripts = (doc, stem) => Object.fromEntries(Object.entries(bake(doc).funscripts).map(([c, f]) => [c === 'stroke' ? `${stem}.funscript` : `${stem}.${c}.funscript`, JSON.stringify(f)]));
const HUM = (s, sec) => ['-f', 'lavfi', '-t', String(sec), '-i', `sine=f=${90 + (s % 7) * 20}:r=48000,volume=0.02`];
/** One video, by way of a temp name, so a stopped run leaves no half file. */
async function render(out, src, sec, frames, extra = []) {
  if (existsSync(out)) return;
  const tmp = out.replace(/(\.\w+)$/, '.part$1');
  await ffmpeg(['-f', 'lavfi', '-i', src, ...HUM(sec, sec), '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', ...extra, tmp]);
  renameSync(tmp, out);
}

if (flag) await scale(+count); else await demo();

async function demo() {
  const made = join(dir, '..', 'demo-video');   // the plain videos the packs are made of; not in the library
  mkdirSync(made, { recursive: true });
  const shapes = { 3: 'four', 7: 'tall', 11: 'ultra', 15: 'tall', 18: 'four', 22: 'ultra', 27: 'four', 30: 'tall', 33: 'ultra' };
  const items = TITLES.map((title, i) => {
    const r = rng(1000 + i), shape = shapes[i] ?? 'wide', fps = i % 9 === 4 ? 60 : i % 5 === 0 ? 24 : 30;
    // the last five are scripts with no video, every third of the rest a loose video, the others packs
    return { title, i, r, shape, fps, sec: 3 + Math.round(17 * r()), kind: i >= TITLES.length - 5 ? 'script' : i % 3 === 1 ? 'video' : 'pack', axes: i % 4 === 2 ? ['stroke', 'roll'] : i % 11 === 5 ? ['stroke', 'twist', 'surge'] : ['stroke'] };
  });
  const about = (r) => ({ artist: ARTISTS[Math.floor(r() * ARTISTS.length)], tags: pickSome(TAGS, 1 + Math.floor(r() * 5), r), characters: pickSome(CHARACTERS, Math.floor(r() * 3), r) });
  await pool(items, 4, async (it) => {
    const { title, i, r, fps, sec, axes } = it, stem = title.replace(/[:,].*/, ''), ms = sec * 1000, frames = sec * fps;
    const doc = paw(ms, axes, r), info = about(r), label = i % 2 ? 'Main script' : `${stem}, full`;
    if (it.kind === 'script') { // two beans (which keep the length of the video they were made for) and three funscripts
      const f = join(dir, 'Scripts', stem + (i % 2 ? '.bean' : '.funscript'));
      mkdirSync(join(dir, 'Scripts'), { recursive: true });
      writeFileSync(f, i % 2 ? writeBean({ label, author: info.artist, tool: 'demo', fingerprint: { durationMs: ms, fps: [fps, 1], frames }, documents: [{ apply: 'replace', paw: doc }] }) : funscripts(doc, stem)[`${stem}.funscript`]);
      return aged(f, i);
    }
    const [w, h] = SIZES[it.shape], mp4 = join(made, `${stem}.mp4`);
    await render(mp4, LOOKS[i % LOOKS.length](w, h, fps, PALETTES[(i * 3 + 1) % PALETTES.length], i + 1), sec, frames);
    const video = readFileSync(mp4), fingerprint = { sha256: sha(video), durationMs: ms, fps: [fps, 1], frames, size: video.length };
    const beans = { [`${stem}.bean`]: writeBean({ label, author: info.artist, tool: 'demo', fingerprint, documents: [{ apply: 'replace', paw: doc }] }) };
    if (i % 6 === 0) beans[`${stem}.gentle.bean`] = writeBean({ label: 'Gentle cut', author: 'Marlo Finch', tool: 'demo', fingerprint, documents: [{ apply: 'replace', paw: paw(ms, ['stroke'], rng(i), [{ t0: 0, t1: ms, slow: 1100, fast: 800, lo: 300, hi: 760 }]) }] });
    if (it.kind === 'pack') {
      const f = join(dir, `${stem}.paw`);
      writeFileSync(f, pack({ title, ...info, i, video, name: `${stem}.mp4`, meta: { durationMs: ms, fps, width: w, height: h }, beans, scripts: funscripts(doc, stem) }));
      return aged(f, i);
    }
    mkdirSync(join(dir, 'Loose'), { recursive: true });
    const all = { [`${stem}.mp4`]: video, ...(i % 2 ? beans : {}), ...(i % 2 && i % 4 !== 1 ? {} : funscripts(doc, stem)) };
    for (const [n, b] of Object.entries(all)) { writeFileSync(join(dir, 'Loose', n), b); aged(join(dir, 'Loose', n), i); }
  });

  // ten minutes in eight parts, one of them still
  const M = 60e3, parts = [
    { name: 'intro', label: 'Opening', t0: 0, t1: 0.75 * M, slow: 1500, fast: 1000, lo: 320, hi: 720 }, { name: 'loop', label: 'First movement', t0: 0.75 * M, t1: 2.5 * M, slow: 850, fast: 520, lo: 180, hi: 860 },
    { name: 'filler', label: 'Breather', t0: 2.5 * M, t1: 3 * M, slow: 1400, fast: 1700, lo: 350, hi: 640 }, { name: 'loop', label: 'Second movement', t0: 3 * M, t1: 5 * M, slow: 600, fast: 330, lo: 90, hi: 930 },
    { name: 'intermission', label: 'Still', t0: 5 * M, t1: 5.4 * M, rest: true }, { name: 'loop', label: 'Third movement', t0: 5.4 * M, t1: 7.6 * M, slow: 700, fast: 260, lo: 60, hi: 960 },
    { name: 'loop', label: 'Fast finish', t0: 7.6 * M, t1: 9.1 * M, slow: 240, fast: 170, lo: 150, hi: 900 }, { name: 'outro', label: 'Closing', t0: 9.1 * M, t1: 10 * M, slow: 900, fast: 1900, lo: 300, hi: 700 }];
  const long = join(made, 'Ten Minute Horizon.mp4'), ms = 10 * M, frames = 600 * 24;
  await render(long, gradient('spiral')(1280, 720, 24, PALETTES[6], 77), 600, frames, ['-b:v', '300k', '-maxrate', '400k', '-bufsize', '800k', '-g', '120', '-crf', '32']);
  const video = readFileSync(long), doc = paw(ms, ['stroke', 'roll'], rng(77), parts), stem = 'Ten Minute Horizon', fingerprint = { sha256: sha(video), durationMs: ms, fps: [24, 1], frames, size: video.length };
  writeFileSync(join(dir, `${stem}.paw`), pack({ title: stem, artist: 'Studio Perigee', tags: ['Ambient', 'Favourite', 'Slow', 'Two axes'], characters: ['Rook', 'Wren'], i: 1, video, name: `${stem}.mp4`, meta: { durationMs: ms, fps: 24, width: 1280, height: 720 },
    beans: { [`${stem}.bean`]: writeBean({ label: 'Full evening', author: 'Studio Perigee', tool: 'demo', fingerprint, documents: [{ apply: 'replace', paw: doc }] }) }, scripts: funscripts(doc, stem) }));
  aged(join(dir, `${stem}.paw`), 0.5);

  // MPEG-2, which no Chromium plays
  const old = join(dir, 'Loose', 'Old Broadcast.mkv');
  if (!existsSync(old)) await ffmpeg(['-f', 'lavfi', '-i', waves(14, 9)(720, 576, 25, PALETTES[5], 5), '-t', '8', '-c:v', 'mpeg2video', '-b:v', '2M', old]);
  writeFileSync(join(dir, 'Loose', 'Old Broadcast.funscript'), funscripts(paw(8000, ['stroke'], rng(5)), 'x')['x.funscript']);
  for (const e of ['mkv', 'funscript']) aged(join(dir, 'Loose', `Old Broadcast.${e}`), 9.5);
  console.log(`demo library: ${items.length + 2} items in ${dir}`);
}

/** n items around 24 one second videos: 6 in 10 loose videos with a funscript, 3 packs, 1 script alone. */
async function scale(n) {
  const made = join(dir, '..', 'demo-tiny');
  mkdirSync(made, { recursive: true });
  const videos = [], WORDS = [...new Set(TITLES.flatMap((t) => t.match(/[A-Z][a-z]{3,}/g)))];
  await pool(Array.from({ length: 24 }), 4, async (_, k) => {
    const f = join(made, `${k}.mp4`);
    await render(f, LOOKS[[0, 1, 2, 5, 6, 8, 9][k % 7]](320, 180, 24, PALETTES[k % 8], k + 1), 1, 24, ['-crf', '34', '-b:a', '16k']);
    videos[k] = readFileSync(f);
  });
  for (let i = 0; i < n; i++) {
    const r = rng(i), sub = join(dir, `Shelf ${String(1 + Math.floor(i / 250)).padStart(2, '0')}`), title = `${pickSome(WORDS, 2, r).join(' ')} ${i + 1}`, at = join(sub, title), video = videos[i % 24];
    if (i % 250 === 0) mkdirSync(sub, { recursive: true });
    const doc = paw(1000, ['stroke'], r, [{ t0: 0, t1: 1000, slow: 150 + 300 * r(), fast: 150, lo: 100, hi: 900 }]), fs = funscripts(doc, title), k = i % 10;
    if (k < 6) { writeFileSync(`${at}.mp4`, video); aged(`${at}.mp4`, i / 20); }
    const out = k < 6 || k === 9 ? `${at}.funscript` : `${at}.paw`;
    writeFileSync(out, k < 6 || k === 9 ? fs[`${title}.funscript`] : pack({ title, artist: ARTISTS[i % 7], tags: pickSome(TAGS, 3, r), characters: [CHARACTERS[i % 6]], i: i / 20, video, name: `${title}.mp4`, meta: { durationMs: 1000, fps: 24, width: 320, height: 180 },
      beans: { [`${title}.bean`]: writeBean({ label: 'Main script', author: ARTISTS[i % 7], fingerprint: { sha256: sha(video), durationMs: 1000, fps: [24, 1], frames: 24, size: video.length }, documents: [{ apply: 'replace', paw: doc }] }) }, scripts: fs }));
    aged(out, i / 20);
  }
  console.log(`scale library: ${n} items in ${dir}`);
}
