<script>
  // The editor's picture: the video Save would put in the pack, with the motion of one script over it. While another video
  // takes the pack's place, the old one lies under it at the same moment of the mapping (old = (new - offset) / scale):
  // wiped over each other, side by side, or their difference, which is black where they are the same. Both play together;
  // the new one keeps the time, and the old one is sped up or slowed a little to stay with it.
  import { untrack } from 'svelte';
  import { release } from './lib/file.js';
  import { videoClock } from './lib/clock.js';
  import { ditherMask } from './lib/dither.js';
  import { decoder } from './lib/desktop.js';
  import { hms } from './lib/play.js';
  import Scope from './Scope.svelte';
  import Glyph from './Glyph.svelte';
  // url, oldUrl: '' for none; t: ms in the new video; off, scale: the mapping; dur, oldDur: ms; motion: {pts, off, scale, name}
  // of the script shown; image: a picture in place of a video; still: a save runs, so nothing here may hold the pack open
  let { url, oldUrl = '', image = '', name = '', t = $bindable(0), off = 0, scale = 1, dur, oldDur = 0, fps = null, motion = null, still = false, bar } = $props();
  let main = $state(null), old = $state(null), playing = $state(false), slow = $state(false), mode = $state('wipe'), cut = $state(50), failed = $state(false), box = $state(null);
  const MODES = [['wipe', 'Wipe', 'Drag the line to uncover one video or the other'], ['side', 'Side by side', 'Show both videos beside each other'], ['diff', 'Difference', 'Subtract one video from the other: black where they are the same']];
  const oldT = $derived((t - off) / scale), within = $derived(oldT >= 0 && oldT < oldDur);
  const kept = (v) => ({ destroy: () => release(v) });
  $effect(() => { url; failed = false; });
  $effect(() => { if (!oldUrl) mode = untrack(() => mode === 'diff' ? 'wipe' : mode); });

  // ---- paused: each video goes to its place, one seek at a time ----
  function put(v, ms) { if (v?.readyState && !v.seeking && Math.abs(v.currentTime * 1000 - ms) > 1) v.currentTime = Math.max(0, ms) / 1000; }
  const place = () => { if (playing) return; put(main, Math.min(t, dur - 1)); put(old, Math.min(Math.max(0, oldT), oldDur - 1)); };
  $effect(() => { t; oldT; main; old; place(); });

  // ---- playing ----
  $effect(() => {
    if (!playing || !main) return;
    const clock = videoClock(main);
    let id;
    untrack(() => { main.playbackRate = slow ? 0.25 : 1; });
    main.play().catch(() => (playing = false));
    const step = (now) => { t = Math.min(dur, clock.now(now)); follow(); id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(id); clock.stop(); main?.pause(); old?.pause(); };
  });
  $effect(() => { const r = slow ? 0.25 : 1; if (main) main.playbackRate = r; });
  function follow() {
    if (!old?.readyState) return;
    if (!within) { if (!old.paused) old.pause(); return; }
    if (old.paused) { old.currentTime = oldT / 1000; old.play().catch(() => {}); return; }
    const ahead = old.currentTime - oldT / 1000, rate = (slow ? 0.25 : 1) / scale;
    if (Math.abs(ahead) > 0.4) { if (!old.seeking) old.currentTime = oldT / 1000; } else old.playbackRate = rate * (1 - Math.max(-0.5, Math.min(0.5, ahead * 3)));
  }
  export const toggle = () => { if (!url || failed) return; if (!playing && t >= dur - 50) t = 0; playing = !playing; };
  export const pause = () => { playing = false; };
  /** To ms, playing on if it played. */
  export function seek(ms) { t = Math.max(0, Math.min(dur, ms)); if (playing && main) { main.currentTime = t / 1000; } }
  export const step = (d) => { playing = false; const f = fps ? (1000 * fps[1]) / fps[0] : 1000 / 30; seek((Math.floor(t / f + 1e-6) + d + 0.5) * f); };

  // a save replaces the file these videos read, so they let go of it; the last frame stays in their place
  let last = $state(null);
  $effect.pre(() => {
    if (!still) return;
    untrack(() => {
      playing = false;
      if (!main?.videoWidth || !last) return;
      last.width = main.videoWidth; last.height = main.videoHeight;
      last.getContext('2d').drawImage(main, 0, 0);
    });
  });

  function drag(e) { if (e.buttons & 1) { const r = box.getBoundingClientRect(); cut = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)); } }
</script>

<div class="stage0" data-testid="edit-stage" data-playing={playing}>
  <div class="film0 {oldUrl ? mode : ''}" bind:this={box} role="presentation" onclick={(e) => !e.target.closest('.wiper') && toggle()}>
    {#if image}<img src={image} alt="" />
    {:else if !url && !still}<span class="field" style:mask-image={ditherMask(name)} style:-webkit-mask-image={ditherMask(name)}></span><p class="none">No video</p>{/if}
    <canvas class="last" class:on={still} bind:this={last}></canvas>
    <!-- svelte-ignore a11y_media_has_caption -->
    {#if oldUrl && !still}<figure class="was" class:out={!within}><video bind:this={old} use:kept src={oldUrl} muted playsinline preload="auto" onloadedmetadata={place} onseeked={place} data-testid="edit-old"></video><figcaption>{within ? 'Old' : 'Not in the old video'}</figcaption></figure>{/if}
    <!-- svelte-ignore a11y_media_has_caption -->
    {#if url && !still}{#key url}<figure class="now" style:--cut="{cut}%"><video bind:this={main} use:kept src={url} muted playsinline preload="auto" onloadedmetadata={place} onseeked={place} onended={() => (playing = false)} onerror={() => { failed = true; playing = false; }} data-testid="edit-new"></video>{#if oldUrl}<figcaption>New</figcaption>{/if}</figure>{/key}{/if}
    {#if failed}<p class="none">{decoder} cannot play {name}. Everything else can still be edited.</p>{/if}
    {#if oldUrl && mode === 'wipe' && !still}
      <span class="wiper" style:left="{cut}%" role="slider" tabindex="0" aria-label="Wipe between the old and the new video" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(cut)} title="Drag to uncover the old video on the left or the new one on the right" data-testid="edit-wipe"
        onpointerdown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); }} onpointermove={drag}
        onkeydown={(e) => { const d = { ArrowLeft: -5, ArrowRight: 5 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); cut = Math.max(0, Math.min(100, cut + d)); } }}></span>
    {/if}
    {#if motion?.pts.length && !failed}<div class="lane"><span class="mono">{motion.name}</span><Scope pts={motion.pts} t={(t - motion.off) / motion.scale} span={8000 / motion.scale} now={0.3} label="Motion of {motion.name} around the playhead" /></div>{/if}
  </div>
  {#if !image}<div class="acts">
    <button class="play" disabled={!url || failed || still} title="{playing ? 'Pause' : 'Play'} (Space)" aria-label={playing ? 'Pause' : 'Play'} onclick={toggle} data-testid="edit-play"><Glyph name={playing ? 'pause' : 'play'} size={27} /></button>
    <span class="mono time"><b>{hms(t)}</b> / {hms(dur)}</span>
    {#if oldUrl}
      <span class="seg" role="group" aria-label="Compare">{#each MODES as [id, text, tip]}<button aria-pressed={mode === id} title={tip} onclick={() => (mode = id)} data-testid="edit-mode-{id}">{text}</button>{/each}</span>
    {/if}
    {#if url}<button class="quarter" aria-pressed={slow} title="Play at a quarter of the speed" onclick={() => (slow = !slow)}>0.25x</button>{/if}
    {@render bar?.()}
  </div>{/if}
</div>

<style>
  .stage0 { min-width: 0; }
  .film0 { position: relative; flex: 1 0 auto; height: clamp(13rem, 46vh, 38rem); overflow: hidden; background: #000; isolation: isolate; cursor: pointer; }
  figure { position: absolute; inset: 0; margin: 0; }
  video, img, .last { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; display: block; }
  .last:not(.on) { visibility: hidden; }
  .last.on { opacity: .45; }
  .field { position: absolute; inset: 0; background: var(--line-2); mask-size: cover; -webkit-mask-size: cover; }
  .none { position: absolute; inset: 0; display: grid; place-items: center; padding: 1rem 2rem; text-align: center; color: var(--tx); }
  figcaption { position: absolute; top: .7rem; padding: .3rem .55rem; background: rgb(8 9 11 / .78); color: var(--tx-hi); font: 500 .68rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; pointer-events: none; }
  .was figcaption { left: .7rem; } .now figcaption { right: .7rem; }
  .was.out video { opacity: .15; }
  .wipe .now { clip-path: inset(0 0 0 var(--cut)); background: #000; }
  .side .was { right: calc(50% + 1px); } .side .now { left: calc(50% + 1px); }
  .diff .now { mix-blend-mode: difference; }
  .diff figcaption { display: none; }
  .wiper { position: absolute; z-index: 2; top: 0; bottom: 0; width: 28px; margin-left: -14px; cursor: ew-resize; touch-action: none; background: linear-gradient(var(--tx-hi) 0 0) 50% 0 / 2px 100% no-repeat; }
  .wiper::after { content: ''; position: absolute; left: 50%; top: 50%; width: 14px; height: 34px; margin: -17px 0 0 -7px; background: linear-gradient(90deg, var(--bg) 0 0) 4px 50% / 2px 14px no-repeat, linear-gradient(var(--bg) 0 0) 8px 50% / 2px 14px no-repeat, var(--tx-hi); }
  .wiper:hover::after, .wiper:active::after { background-color: var(--highlight); }
  .wiper:hover, .wiper:active { background-image: linear-gradient(var(--highlight) 0 0); }
  .wiper:focus-visible { outline: none; }
  .wiper:focus-visible::after { outline: 2px solid var(--highlight); outline-offset: 2px; }
  .lane { position: absolute; z-index: 1; left: 0; right: 0; bottom: 0; height: 5.2rem; padding: 1rem 0 .4rem; background: linear-gradient(transparent, rgb(0 0 0 / .75)); pointer-events: none; }
  .lane .mono { position: absolute; z-index: 1; right: .8rem; top: .1rem; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .68rem; color: var(--tx); text-shadow: 0 0 4px #000; }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .9rem; padding: .6rem 0; }
  .play:not(.bare) { width: 3rem; height: 2.6rem; padding: 0; }
  .time { color: var(--tx-mut); white-space: nowrap; }
  .time b { font-weight: 500; color: var(--tx-hi); }
  @media (max-width: 700px) { .film0 { height: auto; aspect-ratio: 16 / 9; } .lane { height: 4rem; } .quarter { display: none; } .seg button:not(.bare) { padding: 0 .6rem; } }
</style>
