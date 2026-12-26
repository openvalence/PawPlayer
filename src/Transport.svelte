<script>
  // The player's bar under the timeline: play, the time, the sound, the buttons Settings put there, the script, and what
  // opens over the controls. A button is its command (lib/keys.js): act(id) runs it as its key does.
  import Bar from './Bar.svelte';
  import Glyph from './Glyph.svelte';
  import { COMMANDS } from './lib/keys.js';
  import { hms } from './lib/play.js';
  import { desktop, android } from './lib/desktop.js';
  /** place: the item's place in the library's list, -1 for none, of queue; first, last: there is nothing before or after it. subs: there are
   *  subtitles, sub: they show; copies: a frame can be copied; again: it stands at its end; sleep: Options' timer; more: what is open, onmore(it) opens or closes it. */
  let { video, running, t, dur, rate, rates, vol, muted, loop, marks, sources, src, rows, place, queue, first, last, prefs, full, set, more, onmore, hint, act, subs, sub, copies, again, sleep, onTop, onscript } = $props();
  // a command as a button: its key in prefs.bar and its glyph, the command, whether it can be used here, whether it is on
  const QUICK = $derived([['loop', 'loop', true, !!loop], ['mark', 'mark', true, marks.some((m) => Math.abs(m - t) < 1000)], ['subs', 'subs', subs, sub], ['shot', 'shot', copies, undefined], ['top', 'top', desktop && !android, onTop]]);
  const word = $derived(running ? 'Pause' : again ? 'Play again' : 'Play');
</script>

<div class="row">
  {#if place >= 0 && queue > 1}<button class="icon" title="Previous in the library's list{hint('prev')}" aria-label="Previous" disabled={first} onclick={() => act('prev')} data-testid="prev"><Glyph name="prev" /></button>{/if}
  <button class="play go" title={word + hint('play')} aria-label={word} disabled={!video} onclick={() => act('play')} data-testid="play"><Glyph name={running ? 'pause' : again ? 'again' : 'play'} size={27} /></button>
  {#if place >= 0 && queue > 1}<button class="icon" title="Next in the library's list{hint('next')}" aria-label="Next" disabled={last} onclick={() => act('next')} data-testid="next"><Glyph name="next" /></button>{/if}
  {#if prefs.bar.includes('seek') && video}<button class="icon x" title="Back {prefs.step} s{hint('back')}" aria-label="Seek back" onclick={() => act('back')} data-testid="bar-back"><Glyph name="seekb" /></button><button class="icon x" title="Forward {prefs.step} s{hint('fwd')}" aria-label="Seek forward" onclick={() => act('fwd')} data-testid="bar-fwd"><Glyph name="seekf" /></button>{/if}
  <button class="bare time" title={prefs.left ? 'Show the length' : 'Show what is left'} onclick={() => set('left', !prefs.left)} data-testid="time"><b>{hms(t)}</b> / {prefs.left ? `−${hms(Math.max(0, dur - t))}` : hms(dur)}</button>
  {#if sleep.pick}<button class="bare time nap" title="The sleep timer, in Options" onclick={() => onmore('options')} data-testid="nap">Sleep {sleep.pick === 'end' ? 'at the end' : `${Math.ceil(sleep.left / 60000)} min`}</button>{/if}
  {#if video}
    <button class="icon" title={(muted ? 'Unmute' : 'Mute') + hint('mute')} aria-label={muted ? 'Unmute' : 'Mute'} aria-pressed={muted} onclick={() => (video.muted = !video.muted)} data-testid="mute"><Glyph name={muted || !vol ? 'mute' : 'sound'} /></button>
    {#if prefs.bar.includes('volume')}<Bar reset={1} bind:value={() => (muted ? 0 : vol), (v) => { video.volume = v; video.muted = !v; }} aria-label="Volume" title="Volume{hint('louder')}{hint('quieter')}" data-testid="volume" />{/if}
    {#each QUICK as [k, id, ok, on] (k)}{#if ok && prefs.bar.includes(k)}<button class="icon x" title="{COMMANDS[id][0]}{hint(id)}" aria-label={COMMANDS[id][0]} aria-pressed={on} onclick={() => act(id)} data-testid="bar-{k}"><Glyph name={k} /></button>{/if}{/each}
  {/if}
  <span class="gap"></span>
  {#if prefs.bar.includes('speed') && video}<select class="x" aria-label="Speed" title="Playback speed{hint('slower')}{hint('faster')}" value={rate} onchange={(e) => { video.playbackRate = Number(e.currentTarget.value); e.currentTarget.blur(); }} data-testid="bar-speed">{#each rates as r}<option value={r}>{r}x</option>{/each}</select>{/if}
  {#if sources.length > 1 && prefs.bar.includes('script')}
    <label title="The script that plays{hint('script')}"><span class="word">Script</span> <select aria-label="Script" value={src.name} onchange={(e) => { onscript(e.currentTarget.value); e.currentTarget.blur(); }} data-testid="script">
      {#each rows as r (r.name)}<option value={r.name}>{r.label}</option>{/each}
    </select> <span class="n">{sources.indexOf(src) + 1}/{sources.length}</span></label>
  {/if}
  <span class="ends">
    {#if sources.length && (prefs.bar.includes('motion') || more === 'motion')}<button aria-expanded={more === 'motion'} title="The curve between points, and the strokes ahead" onclick={(e) => onmore('motion', e)} data-testid="motion-open">Motion</button>{/if}
    {#if video}<button aria-expanded={more === 'options'} title="Speed, loop, tracks and picture" onclick={(e) => onmore('options', e)} data-testid="more">Options{rate === 1 ? '' : ` ${rate}x`}</button>{/if}
    <button class="icon" title="{full ? 'Leave full screen' : 'Full screen'}{hint('full')}" aria-label={full ? 'Leave full screen' : 'Full screen'} onclick={() => act('full')} data-testid="full"><Glyph name={full ? 'unfull' : 'full'} /></button>
  </span>
</div>

<style>
  .nap { color: var(--intent); }
  /* narrow: play, the time, the sound and full screen on one line; the script and what opens on the next */
  :global(.slim) .row::before { content: ''; order: 2; flex-basis: 100%; }
  :global(.slim) .ends { display: contents; }
  :global(.slim) label, :global(.slim) .ends > :global(*) { order: 3; }
  :global(.slim) .ends > .icon { order: 1; }
  :global(.slim) .ends > :global(button:not(.icon):first-child) { margin-left: auto; }
  :global(.slim) label { flex: 1 1 6rem; min-width: 0; }
  :global(.slim) label select { max-width: 100%; margin-left: -.7rem; }
</style>
