<script>
  // The Options panel over the player's controls: how this video plays, its picture, its sound and subtitles.
  import Bar from './Bar.svelte';
  import Glyph from './Glyph.svelte';
  import { CUE, ENDS, FITS } from './lib/prefs.js';
  import { CROPS, PLAIN, ZOOM_MAX, isPlain } from './lib/picture.js';
  import { hms } from './lib/play.js';
  import { audioList, pickAudio, subsLabel } from './lib/tracks.js';
  /** tab: play, picture or tracks; set(name, value): a preference; hint(command): its key, for a tooltip; act(command): does it; seen: the video is marked
   *  watched; sleep: {pick: minutes, 'end' or null, left: ms}, onsleep(pick); audio: tracks.js audioList; subs: the subtitles there are, sub the one that shows,
   *  onsubs(name) picks one, '' for none; delay: ms they come later, ondelay(ms), null where it cannot be kept; pic: picture.js PLAIN's keys, onpic(patch); onborders(): finds the
   *  black borders, or null where the video cannot be read; onzoom(zoom). */
  let { tab = $bindable(), video, rate, rates, prefs, set, hint, act, loop, marks, t, seen, sleep, onsleep, audio = $bindable(), sub, subs, onsubs, delay, ondelay, pic, onpic, onborders, onzoom, onopen } = $props();
  const TABS = { play: 'Playback', picture: 'Picture', tracks: 'Tracks' };
  const SLEEP = [[null, 'Off'], [15, '15'], [30, '30'], [60, '60'], ['end', 'End']];
  let looking = $state(false);
  const crops = $derived(CROPS.some(([v]) => v === pic.crop) ? CROPS : [...CROPS, [pic.crop, `Detected, ${pic.crop.toFixed(2)}:1`]]);
  async function find() { looking = true; try { await onborders(); } finally { looking = false; } }
  // the arrows go from one part to the next, and are not a seek there
  function turn(e) {
    const d = { ArrowLeft: 2, ArrowRight: 1 }[e.key], all = Object.keys(TABS);
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    tab = all[(all.indexOf(tab) + d) % 3];
    e.currentTarget.parentElement.children[all.indexOf(tab)].focus();
  }
  const near = $derived(marks.some((m) => Math.abs(m - t) < 1000));
</script>

{#snippet some(label, list, on, pick, id, title = null)}
  <div class="opt" {title}><span id="opt-{id}">{label}</span><span class="seg" role="group" aria-labelledby="opt-{id}">{#each list as [v, name] (v)}<button aria-pressed={on === v} onclick={() => pick(v)} data-testid="{id}-{v ?? 'off'}">{name}</button>{/each}</span></div>
{/snippet}

<div class="tabs" role="tablist" aria-label="Options">{#each Object.entries(TABS) as [k, name]}<button class="bare" role="tab" aria-selected={tab === k} tabindex={tab === k ? 0 : -1} onkeydown={turn} onclick={() => (tab = k)} data-testid="opt-{k}">{name}</button>{/each}</div>

{#if tab === 'play'}
  <div class="speed"><span id="opt-rate">Speed</span><b class="num">{rate}x</b>
    <span class="seg" role="group" aria-labelledby="opt-rate" title="Playback speed{hint('slower')}{hint('faster')}">{#each rates as r (r)}<button aria-pressed={rate === r} onclick={() => (video.playbackRate = r)} data-testid="rate-{r}">{String(r).replace(/^0/, '')}</button>{/each}</span></div>
  {@render some('At the end', Object.entries(ENDS), prefs.end, (v) => set('end', v), 'end', "What happens when the video ends. Next follows the library's list")}
  {@render some('Sleep timer', SLEEP, sleep.pick, onsleep, 'sleep', 'Pause the video and turn device playback off after so many minutes, or when this video ends')}
  {#if sleep.pick > 0}<p class="says" data-testid="sleep-left">Pauses in {Math.ceil(sleep.left / 60000)} min</p>{/if}
  <div class="opt"><span>A-B loop</span><button title="Repeat a part of the video{hint('loop')}" onclick={() => act('loop')} data-testid="set-loop">{!loop ? 'Set A' : loop.b === null ? `${hms(loop.a)} to: set B` : `${hms(loop.a)} to ${hms(loop.b)}: clear`}</button></div>
  <div class="opt"><span>Moments</span><span class="two">{#if marks.length}<button title="Go to the next marked moment{hint('moment')}" onclick={() => act('moment')} data-testid="next-mark">Next of {marks.length}</button>{/if}<button title="Mark this moment, or remove the mark that is here{hint('mark')}" onclick={() => act('mark')} data-testid="mark">{near ? 'Remove' : 'Mark'}</button></span></div>
  <label class="opt" title="Set by itself when the video is played to its end{hint('seen')}"><span>Watched</span><input type="checkbox" checked={seen} onchange={() => act('seen')} data-testid="seen" /></label>
{:else if tab === 'picture'}
  {@render some('Size', Object.entries(FITS), prefs.fit, (v) => set('fit', v), 'fit', 'Fit shows the whole picture. Fill cuts off what does not fit the window')}
  <div class="opt" title="Cut off black borders that are part of the video"><label for="crop">Crop</label><span class="two">{#if onborders}<button disabled={looking} title="Detect black borders from five frames" onclick={find} data-testid="crop-find">{looking ? 'Detecting' : 'Detect'}</button>{/if}
    <select id="crop" value={pic.crop} onchange={(e) => onpic({ crop: Number(e.currentTarget.value) })} data-testid="crop">{#each crops as [v, name] (v)}<option value={v}>{name}</option>{/each}</select></span></div>
  <div class="opt"><span>Turn</span><span class="two">
    <button class="icon" title="A quarter to the left" aria-label="A quarter to the left" onclick={() => onpic({ turn: (pic.turn + 270) % 360 })} data-testid="turn-left"><Glyph name="turnl" /></button>
    <button class="icon" title="A quarter to the right{hint('turn')}" aria-label="A quarter to the right" onclick={() => onpic({ turn: (pic.turn + 90) % 360 })} data-testid="turn-right"><Glyph name="turnr" /></button>
    <button class="icon" title="Mirror" aria-label="Mirror" aria-pressed={pic.flip} onclick={() => onpic({ flip: !pic.flip })} data-testid="flip"><Glyph name="flip" /></button></span></div>
  <div class="dial" title="Ctrl and the wheel zoom at the pointer. Drag to move, double-click for all of it"><span>Zoom</span><Bar w={0} min={0} max={Math.log(ZOOM_MAX)} step={0.02} reset={0} bind:value={() => Math.log(pic.zoom), (v) => onzoom(Math.exp(v))} aria-label="Zoom" data-testid="zoom" /><b class="num">{Math.round(pic.zoom * 100)}%</b></div>
  {#each [['brightness', 'Brightness'], ['contrast', 'Contrast'], ['saturate', 'Saturation']] as [k, name] (k)}
    <div class="dial"><span>{name}</span><Bar w={0} min={0.5} max={1.5} step={0.05} reset={1} bind:value={() => pic[k], (v) => onpic({ [k]: v })} aria-label={name} title="Right-click puts it back" data-testid="pic-{k}" /><b class="num">{Math.round(pic[k] * 100)}%</b></div>
  {/each}
  <button class="all" disabled={isPlain(pic)} title="Put this video's picture back as it was" onclick={() => onpic(PLAIN)} data-testid="pic-reset">Reset picture</button>
{:else}
  <div class="opt"><label for="audio">Audio</label>{#if audio.length > 1}<select id="audio" value={audio.findIndex((a) => a.on)} onchange={(e) => { pickAudio(video, Number(e.currentTarget.value)); audio = audioList(video); }} data-testid="audio">
    {#each audio as a}<option value={a.i}>{a.label}</option>{/each}</select>{:else}<span class="dim">One track</span>{/if}</div>
  <div class="opt"><label for="subs">Subtitles</label><span class="two">
    {#if subs.length}<select id="subs" title="In the video, beside it, or opened{hint('subs')}" value={sub?.name ?? ''} onchange={(e) => onsubs(e.currentTarget.value)} data-testid="subs"><option value="">Off</option>{#each subs as s (s.name)}<option value={s.name}>{s.label ?? subsLabel(s.name)}</option>{/each}</select>{/if}
    <button title="Open a .srt or .vtt file. One can be dropped on the window too" onclick={onopen} data-testid="subs-open">{subs.length ? 'Add' : 'Open file'}</button></span></div>
  {#if sub}
    {#if delay !== null}<div class="opt" title="Kept with this video"><span>Timing</span><span class="two"><button class="icon" title="100 ms earlier{hint('subsEarlier')}" aria-label="100 ms earlier" onclick={() => ondelay(delay - 100)} data-testid="subs-less">−</button><button class="bare num at0" title="Back to 0" onclick={() => ondelay(0)} data-testid="subs-delay">{delay > 0 ? '+' : ''}{delay} ms</button><button class="icon" title="100 ms later{hint('subsLater')}" aria-label="100 ms later" onclick={() => ondelay(delay + 100)} data-testid="subs-more">+</button></span></div>{/if}
    {#each [['size', 'Text'], ['at', 'Place'], ['ink', 'Color'], ['back', 'Behind it']] as [k, name] (k)}
      {@render some(name, Object.entries(CUE[k]).map(([v, n]) => [v, k === 'size' ? v : n]), prefs.cue[k], (v) => set('cue', { ...prefs.cue, [k]: v }), `cue-${k}`)}
    {/each}
  {/if}
{/if}

<style>
  .tabs { display: grid; grid-template-columns: repeat(3, 1fr); margin: -.8rem -1rem .5rem; border-bottom: 1px solid var(--line-2); }
  .tabs button { padding: .85rem 0 .75rem; text-align: center; font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); }
  .tabs button:hover { color: var(--tx-hi); }
  .tabs [aria-selected=true] { color: var(--tx-hi); box-shadow: inset 0 -2px var(--highlight); }
  .tabs :focus-visible { outline-offset: -2px; }
  .seg button { min-height: 2rem; padding: 0 .6rem; }
  .speed { display: grid; grid-template-columns: 1fr auto; align-items: baseline; gap: .45rem 0; padding-bottom: .5rem; color: var(--tx-mut); }
  .speed .seg { grid-column: 1 / -1; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; }
  .speed .seg button { padding: 0; }
  .speed b, .dial b { font-weight: 500; color: var(--tx-hi); }
  .dial { display: grid; grid-template-columns: 6rem minmax(0, 1fr) 3.2rem; align-items: center; min-height: 2.2rem; color: var(--tx-mut); }
  .dial b { text-align: right; }
  .all { margin-top: .5rem; }
  .says { margin: -.2rem 0 .3rem; text-align: right; }
  .opt select { max-width: 10.5rem; }
</style>
