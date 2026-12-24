<script module>
  let tabWas = 'feel';   // the tab the panel was closed on
</script>
<script>
  // The Device deck (D). Not connected: Connect.svelte. Connected, it is an instrument: what the device will do, with its
  // range as two lines dragged on it, the intensity, playback and stop stay in place, and the settings are in tabs under
  // them. A device that has never been played on has its first steps there instead. The state is device.js's; this shows it
  // and calls it.
  import { PROFILES, PRESET, SPEED_MIN, SOFT_MAX, INTENSITY_MAX, BEAT_MS, BEAT_AT, FILLS, BUZZES, PARKS, speedTop } from './lib/device.js';
  import { GAPS, OVER, STROKES } from './lib/interp.js';
  import { AXES } from './lib/tcode.js';
  import { count } from './lib/play.js';
  import Connect from './Connect.svelte';
  import Range from './Range.svelte';
  import Bar from './Bar.svelte';
  import Glyph from './Glyph.svelte';
  import Title from './Title.svelte';
  import Scope from './Scope.svelte';

  /** plan: D.plan() of the script that plays, null with none; t: the playhead; sent: the plan there, 0..1; keys: the
   *  offset's two keys, as text; hint(command): its key, for a tooltip; scripted: the channels the script has */
  let { dev, D, plan, t, sent, keys, hint = () => '', scripted = [], playing = false, onclose } = $props();

  const bridge = $derived(dev.bridges.find((b) => b.id === dev.kind)), fixed = $derived(bridge?.fixed);
  const device = $derived(dev.devices.find((d) => d.index === dev.deviceIndex) ?? null);
  const strokes = $derived(!!device?.linear.some((l) => (l.axis ?? 'stroke') === 'stroke'));   // else it only vibrates
  const profile = $derived(PROFILES.find((p) => p.id === dev.profileId));
  const state = $derived(dev.status === 'starting' ? 'Connecting…' : dev.status === 'off' ? 'Not connected' : dev.scanning ? 'Scanning…' : count(dev.devices.length, 'device'));
  const what = (d) => { const n = d.linear.filter((l) => l.axis !== 'vibrate').length; return [n > 1 ? `${n} axes` : n && 'stroke', d.linear.length > n && 'vibration'].filter(Boolean).join(', ') || d.other.join(', ') || 'no outputs'; };
  const idle = $derived(!dev.enabled && !dev.testing && dev.beat === null);
  const signed = (ms) => `${ms > 0 ? '+' : ''}${ms} ms`;
  // the control shows the value in use: one that was clamped, or junk that was refused, goes back to it
  function setOffset(el) {
    if (Number.isFinite(el.valueAsNumber)) D.set('offsetMs', el.valueAsNumber);
    el.value = D.state.offsetMs;
  }
  const more = $derived(AXES.slice(1).filter(([, a]) => device?.linear.some((l) => l.axis === a)));
  const top = $derived(speedTop(dev.profileId));
  const lat = $derived(profile?.latencyMs ?? 0), lead = $derived(lat - dev.offsetMs);
  const when = $derived(lead > 0 ? `${lead} ms before` : lead < 0 ? `${-lead} ms after` : 'at');
  const CUT = { short: 'are too fast for it and get shorter', fewer: 'are too fast for it: some are left out', clip: 'are too fast for it and are cut off' };
  // where the intensity is now, on its way to the one that is set, or growing in the soft start
  const now = $derived(dev.enabled && playing ? (dev, D.strength(t)) : dev.intensity);

  // the tabs
  let picked = $state(tabWas), all = $state(false), tested = $state(false);
  const TABS = $derived([['feel', 'Feel'], ...(more.length ? [['axes', more.some(([, a]) => a !== 'vibrate') ? 'Axes' : 'Vibration']] : []), ...(strokes ? [['timing', 'Timing']] : []), ['setup', 'Setup']]);
  const tab = $derived(TABS.some(([k]) => k === picked) ? picked : 'feel');
  const first = $derived(dev.fresh && !all);
  const go = (k) => { picked = tabWas = k; if (k !== 'timing') D.beat(false); };
  function arrows(e) {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    go(TABS[(TABS.findIndex(([k]) => k === tab) + d + TABS.length) % TABS.length][0]);
    e.currentTarget.querySelector(`#tab-${picked}`)?.focus();
  }
  let w = $state(0);
  // the presets: the one whose values are all in use is lit
  let naming = $state(false);
  const same = (p) => PRESET.every((k) => p[k] === undefined || JSON.stringify(p[k]) === JSON.stringify(dev[k]));
  const about = (p) => [p.range && `Range ${p.range.join(' to ')}%`, p.speed ? `at most ${p.speed}%/s` : "the profile's speed limit", p.soft ? `soft start ${p.soft} s` : ''].filter(Boolean).join(', ');
  const name = (e) => { if (e.key === 'Enter' && e.currentTarget.value.trim()) { D.savePreset(e.currentTarget.value); naming = false; } else if (e.key === 'Escape') { e.stopPropagation(); naming = false; } };
  // the beat's flash is lit for as long as a tap is at its top
  let lit = $state(false);
  $effect(() => {
    const from = dev.beat;
    if (from === null) return;
    let id;
    const look = () => { const x = (performance.now() - from) % BEAT_MS; lit = x >= BEAT_AT && x < BEAT_AT + 110; id = requestAnimationFrame(look); };
    look();
    return () => { cancelAnimationFrame(id); lit = false; };
  });
  $effect(() => () => D.beat(false));   // the panel is closed
  let copied = $state(false);
  const clock = (d) => d.toLocaleTimeString([], { hour12: false });
  function copyLog() {
    navigator.clipboard?.writeText(dev.log.map((l) => `${clock(l.at)}  ${l.text}`).join('\n')).then(() => { copied = true; setTimeout(() => (copied = false), 1200); }, () => {});
  }
</script>

{#snippet check(k, text, title)}<label class="set" {title}><span>{text}</span><input type="checkbox" checked={dev[k]} onchange={(e) => D.set(k, e.currentTarget.checked)} data-testid="device-{k}" /></label>{/snippet}
{#snippet testing(title)}<button class="test" {title} disabled={!idle} onclick={() => { tested = true; D.test(); }} data-testid="device-test">{dev.testing ? 'Testing…' : 'Test'}</button>{/snippet}

<div class="dev" class:live={!!device} data-testid="device-panel"><div class="deck body">
  <section class="head">
    <h2>Device <b data-testid="device-state">{state}</b><button class="icon" title="Close{hint('device')}" aria-label="Close" onclick={onclose}><Glyph name="close" /></button></h2>
    <Title text={device?.name ?? (dev.status === 'on' ? 'No device yet' : dev.known || 'No device yet')} sizes={[30, 25, 20]} share={dev.enabled ? 1 : 0} />
    {#if dev.note}<p class="says" class:warn={dev.warn} role="status" data-testid="device-note">{dev.note}</p>
    {:else}<p class="says">{device ? `${what(device)}, through ${bridge.name}` : dev.status === 'on' ? `Connected through ${bridge.name}` : 'Nothing moves until it is tested or playback is turned on.'}</p>{/if}
    {#if dev.status === 'on'}
      {#if dev.devices.length > 1 || !device}
        <div class="list" class:row={device} role="listbox" aria-label="Devices" data-testid="device-list">
          {#each dev.devices as d (d.index)}
            <button role="option" aria-selected={d.index === dev.deviceIndex} disabled={!d.linear.length} title={d.linear.length ? `Play the script on ${d.name}: ${what(d)}` : 'Nothing PawPlayer can drive: it needs a stroke, or a vibration through Intiface Central'} onclick={() => D.select(d.index)}>
              <span>{d.name}</span><span class="what">{what(d)}</span>
            </button>
          {:else}
            <p class="says">{dev.kind === 'intiface'
              ? 'Switch the device on. Intiface Central lists the devices it has connected to itself.'
              : 'Switch the device on. A device that Intiface Central is connected to is not found here, so close Intiface Central first.'}</p>
          {/each}
        </div>
      {:else}<span class="unseen" role="listbox" aria-label="Devices" data-testid="device-list"><span role="option" aria-selected="true">{device.name}</span></span>{/if}
    {/if}
  </section>

  {#if dev.status !== 'on'}<Connect {dev} {D} />
  {:else if !device}
    <section class="pair">
      {@render scan()}
    </section>
  {:else}
    <section class="inst">
      {#if strokes}
        <h2>Range <b data-testid="device-range">{dev.range[0]} to {dev.range[1]}%</b>{#if dev.film}<span class="seg" role="group" aria-label="Keep it for"><button aria-pressed={!dev.own} title="Keep the range and the intensity for this device, whatever plays" onclick={() => D.setOwn(false)} data-testid="device-shared">All</button><button aria-pressed={dev.own} title="Keep the range and the intensity for this video alone" onclick={() => D.setOwn(true)} data-testid="device-own">This video</button></span>{/if}</h2>
        <Range lo={dev.range[0]} hi={dev.range[1]} center={dev.center} label="Range of the device's stroke" onchange={(r) => D.set('range', r)} oncenter={(c) => D.set('center', c)}>
          <div class="scope"><Scope pts={plan?.pts} want={plan?.want} {t} pad={0} span={5000} now={0.2} label="What the device will do, 1 second back and 4 ahead" /></div>
        </Range>
      {:else}
        <h2>Strength{#if dev.film}<span class="seg" role="group" aria-label="Keep it for"><button aria-pressed={!dev.own} title="Keep the intensity for this device, whatever plays" onclick={() => D.setOwn(false)} data-testid="device-shared">All</button><button aria-pressed={dev.own} title="Keep the intensity for this video alone" onclick={() => D.setOwn(true)} data-testid="device-own">This video</button></span>{/if}</h2>
        <div class="scope plain"><Scope pts={plan?.pts} {t} pad={4} span={5000} now={0.2} label="How strong the device will vibrate, 1 second back and 4 ahead" /></div>
      {/if}
      {#if !plan}<p class="none">{scripted.length ? 'Nothing for this device' : 'No script plays'}</p>{/if}
    </section>

    <section class="hands">
      <div class="level" bind:clientWidth={w}>
        <span class="word" id="level">Intensity{#if Math.round(now) !== dev.intensity}<i>now {Math.round(now)}%</i>{/if}</span><output class:over={dev.intensity > 100} data-testid="device-intensity">{dev.intensity}<small>%</small></output>
        {#if w}<span class="gauge"><Bar {w} h={33} min={0} max={INTENSITY_MAX} step={5} reset={100} bind:value={() => dev.intensity, (v) => D.set('intensity', v)} aria-labelledby="level" title="Size of every move around the center of the range{hint('softer')}{hint('harder')}. Right-click for 100%" data-testid="intensity" /><b style:left="{(now / INTENSITY_MAX) * 100}%"></b></span>{/if}
        <span class="rule" aria-hidden="true">{#each [0, 50, 100, 150] as n}<i style:left="{(n / INTENSITY_MAX) * 100}%">{n}</i>{/each}</span>
      </div>
      <div class="play">
        <label class="on meter" class:lit={dev.enabled} style:--at={dev.enabled ? sent ?? 0 : 0} title="Send the script to {device.name} while the video plays">
          <input type="checkbox" checked={dev.enabled} onchange={(e) => { D.setEnabled(e.currentTarget.checked); e.currentTarget.checked = D.state.enabled; }} data-testid="device-on" />
          <span>Play on device</span><b>{dev.enabled ? 'On' : 'Off'}</b>
        </label>
        <button class="stop" class:hot={!idle} title="Pause the video, stop every device and turn playback off (Shift+Esc, Pause)" onclick={() => D.stopAll()} data-testid="device-stop">Stop</button>
      </div>
    </section>

    {#if first}
      <section class="rest first" data-testid="device-first">
        <h2>First time with this device</h2>
        <ol>
          <li class:done={tested}><span><b>Test it</b>{strokes ? 'Three slow moves around the middle, 5 s.' : 'Two short pulses at 30%.'}</span>{@render testing('Check that this is the right device and that it answers')}</li>
          {#if strokes}<li class:done={dev.presets.some(same)}><span><b>Start small</b>Gentle keeps the strokes in the middle, slow, and lets them grow in over 4 s. As scripted uses all of the stroke.</span><span class="stack">{#each dev.presets.slice(0, 2) as p (p.name)}<button aria-pressed={same(p)} title={about(p)} onclick={() => D.usePreset(p.name)} data-testid="preset">{p.name}</button>{/each}</span></li>
          {:else}<li class:done={dev.intensity <= 50}><span><b>Start low</b>The intensity starts at 50%. Turn it up while it plays.</span></li>{/if}
          <li><span><b>Turn on Play on device</b>It moves while the video plays. Shift+Esc stops everything, from anywhere.</span></li>
        </ol>
        <button class="skip-first" onclick={() => (all = true)} data-testid="device-all">All settings</button>
      </section>
    {:else}
      <div class="tabs" role="tablist" aria-label="Device settings" tabindex="-1" onkeydown={arrows}>
        {#each TABS as [k, text] (k)}<button role="tab" id="tab-{k}" aria-selected={tab === k} aria-controls="tab-page" tabindex={tab === k ? 0 : -1} class="bare" onclick={() => go(k)} data-testid="tab-{k}">{text}</button>{/each}
      </div>
      <div class="rest" role="tabpanel" id="tab-page" aria-labelledby="tab-{tab}">
        {#if tab === 'feel'}
          <section>
            <h2>Presets{#if !dev.presets.some(same) && !naming}<button title="Keep the range, the speed limit, the soft start and the strokes under a name" onclick={() => (naming = true)} data-testid="preset-new">Save these</button>{/if}</h2>
            <div class="presets">
              {#each dev.presets as p (p.name)}
                <span class="preset"><button aria-pressed={same(p)} title={about(p)} onclick={() => D.usePreset(p.name)} data-testid="preset">{p.name}</button><button class="icon gone" title="Remove {p.name}" aria-label="Remove {p.name}" onclick={() => D.dropPreset(p.name)}><Glyph name="close" size={9} /></button></span>
              {/each}
              {#if naming}<!-- svelte-ignore a11y_autofocus --><input type="text" placeholder="Name, then Enter" aria-label="Name of the preset" maxlength="40" autofocus onkeydown={name} onblur={() => (naming = false)} data-testid="preset-name" />{/if}
            </div>
          </section>
          <section>
            <div class="set" title="Time the motion takes to grow from small to full after a start, a seek, a resume or another script. Right-click for 2 s"><label for="soft">Soft start</label><span class="amount"><Bar w={150} min={0} max={SOFT_MAX} step={0.5} reset={2} bind:value={() => dev.soft, (v) => D.set('soft', v)} id="soft" data-testid="device-soft" /><span class="num">{dev.soft ? `${dev.soft} s` : 'Off'}</span></span></div>
          </section>
          {#if strokes}
            <section>
              <h2>Speed limit <b data-testid="device-speed">{dev.speed ? `${dev.speed}% of the stroke/s` : `${Math.round(top)}%/s, the profile's`}</b></h2>
              <Bar w={w || 200} h={24} min={SPEED_MIN} max={top} step={5} value={dev.speed || top} oninput={(e) => D.set('speed', e.currentTarget.valueAsNumber)} aria-label="Speed limit" title="Fastest the device moves, in % of its stroke per second" />
              <div class="set"><span id="over">Strokes over it</span><span class="seg" role="group" aria-labelledby="over">{#each Object.entries(OVER) as [k, [text, says]]}<button aria-pressed={dev.over === k} title={says} onclick={() => D.set('over', k)} data-testid="over-{k}">{text}</button>{/each}</span></div>
              {#if plan}<p class="says" class:warn={plan.cut > 0} data-testid="device-cut">{plan.cut ? `${plan.cut} of ${count(plan.strokes, 'stroke')} in this script ${CUT[dev.over]}.` : 'Every stroke of this script stays under it.'}</p>{/if}
            </section>
            <section>
              <h2>Strokes</h2>
              <div class="set" title="How far the script's own lowest and highest points are stretched to the ends of the range. Right-click for 0"><label for="stretch">Stretch</label><span class="amount"><Bar w={150} min={0} max={100} step={5} reset={0} bind:value={() => dev.stretch, (v) => D.set('stretch', v)} id="stretch" data-testid="device-stretch" /><span class="num">{dev.stretch}%</span></span></div>
              <div class="set"><span id="strokes">Play</span><span class="seg" role="group" aria-labelledby="strokes">{#each Object.entries(STROKES) as [k, [text, says]]}<button aria-pressed={dev.strokes === k} title={says} onclick={() => D.set('strokes', k)} data-testid="strokes-{k}">{text}</button>{/each}</span></div>
              <div class="set"><label for="gaps">Quiet parts</label><select id="gaps" title="What the device does where the script holds still for 6 s or more" value={dev.gaps} onchange={(e) => D.set('gaps', e.currentTarget.value)} data-testid="device-gaps">{#each Object.entries(GAPS) as [k, [text]]}<option value={k}>{text}</option>{/each}</select></div>
            </section>
          {/if}
        {:else if tab === 'axes'}
          <section>
            {#each more as [, axis, title] (axis)}
              {@const a = dev.axes[axis]}
              <div class="axis" data-testid="axis-{axis}">
                <span class="meter" style:--at={dev.enabled ? D.axisAt(axis, t) ?? 0 : 0}>{title}</span>
                {#if scripted.includes(axis)}<span class="what" title="The script has its own motion for this axis">Script</span>
                {:else}<select aria-label="{title} with no script" title="What it does with no motion for it in the script" value={a.fill} onchange={(e) => D.set(axis, { fill: e.currentTarget.value })}>
                  {#each Object.entries(axis === 'vibrate' ? BUZZES : FILLS) as [k, [text, says]]}<option value={k} title={says}>{text}</option>{/each}</select>{/if}
                <span class="amount"><Bar w={80} min={0} max={100} step={5} value={a.amount} oninput={(e) => D.set(axis, { amount: e.currentTarget.valueAsNumber })} aria-label="{title}, amount" title={axis === 'vibrate' ? 'Strength at the top. 0 is off' : 'Part of the axis that is used, around its middle. 0 is off'} /><span class="num">{a.amount || 'Off'}{a.amount ? '%' : ''}</span></span>
                {#if axis === 'vibrate'}<span></span>{:else}<button aria-pressed={a.invert} title="Reverse the axis" onclick={() => D.set(axis, { invert: !a.invert })}>Rev</button>{/if}
              </div>
            {/each}
            <p class="says">{more.some(([, a]) => a !== 'vibrate') ? 'An axis the script has no motion for stays still, follows the stroke or drifts slowly. The intensity scales every axis.' : 'It is as strong as the stroke is fast, or as the stroke is high.'}</p>
            {#if dev.unwatched && more.some(([, a]) => a === 'vibrate')}<p class="says" data-testid="device-unwatched">If PawPlayer hangs, a vibration goes on until it answers again or is closed.{dev.kind === 'intiface' ? ' A ping time set in Intiface Central stops it sooner.' : ''}</p>{/if}
          </section>
        {:else if tab === 'timing'}
          <section>
            <div class="set"><label for="offset">Offset, ms</label>
              <span class="step"><button aria-label="10 ms earlier" title="10 ms earlier{hint('earlier')}" onclick={() => D.nudge(-1)}>-10</button><input id="offset" type="number" min="-500" max="500" step="10" title="Device offset in ms, negative is earlier" value={dev.offsetMs} onchange={(e) => setOffset(e.currentTarget)} data-testid="device-offset" /><button aria-label="10 ms later" title="10 ms later{hint('later')}" onclick={() => D.nudge(1)}>+10</button></span></div>
            <button class="beat" class:lit disabled={!idle && dev.beat === null} title={dev.beat === null ? 'Tap the device once a second with a flash here. The video is paused' : 'Stop the beat'} onclick={() => D.beat()} data-testid="device-beat">{dev.beat === null ? 'Start the beat' : 'Stop the beat'}</button>
            <p class="says">{dev.beat === null && !idle ? 'Turn playback off to use the beat.' : 'The device taps once a second and this button flashes. Tap late: step the offset earlier. Tap early: later.'}</p>
            <p class="says" data-testid="device-lead">Each move is sent {when} its point in the script: the profile's {lat} ms latency less the {signed(dev.offsetMs)} offset.{keys ? ` ${keys} step the offset 10 ms while a video plays.` : ''}</p>
          </section>
        {:else}
          <section>
            <div class="set"><span>{strokes ? 'Three slow moves' : 'Two short pulses'}</span>{@render testing(strokes ? 'Move the device slowly three times around the middle of its range, 5 s in all' : 'Vibrate twice at 30%')}</div>
            {#if strokes}
              <div class="set"><span id="home">Go to</span><span class="seg" role="group" aria-labelledby="home">{#each ['top', 'middle', 'bottom'] as k}<button title="Move slowly to the {k} of the range, once" disabled={dev.testing || dev.beat !== null || (dev.enabled && playing)} onclick={() => D.home(k)} data-testid="home-{k}">{k}</button>{/each}</span></div>
              <div class="set"><label for="park">After a pause</label>
                <select id="park" title="Where the stroke goes, slowly, 3 s after the video is paused" value={dev.park} onchange={(e) => D.set('park', e.currentTarget.value)} data-testid="device-park">
                  {#each Object.entries(PARKS) as [k, [text]]}<option value={k}>{text}</option>{/each}
                </select></div>
              {@render check('invert', 'Reverse the direction', 'The top of the script is the bottom of the stroke')}
            {/if}
            <div class="set"><label for="profile">Profile</label>
              <select id="profile" title="Speed limit, time between commands and latency of the device. Picked by its name at first" value={dev.profileId} onchange={(e) => D.set('profileId', e.currentTarget.value)}>
                {#each PROFILES as p}<option value={p.id}>{p.name}</option>{/each}
              </select></div>
          </section>
          <section>
            <h2>Connection <b>{bridge.name}</b></h2>
            {@render check('blurPause', 'Pause when the window loses focus', 'Pause the video when another window is used while the device plays')}
            {@render check('auto', 'Connect by itself', 'Connect at the start and after the connection was lost. Playback stays off')}
            <div class="pair">{@render scan()}</div>
          </section>
          <section>
            <h2>Log{#if dev.log.length}<button title="Copy the log as text" onclick={copyLog} data-testid="log-copy">{copied ? 'Copied' : 'Copy'}</button>{/if}</h2>
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <ol class="log" tabindex="0" aria-label="Log of this session, newest first" data-testid="device-log">
              {#each dev.log.toReversed() as l}<li class:warn={l.warn}><time>{clock(l.at)}</time><span>{l.text}</span></li>{/each}
            </ol>
          </section>
        {/if}
      </div>
    {/if}
  {/if}
</div></div>

{#snippet scan()}
  {#if !fixed}<button title={dev.scanning ? 'Stop scanning for devices' : dev.kind === 'intiface' ? 'Ask Intiface Central to scan for devices' : 'Scan for Bluetooth, serial and HID devices'} onclick={() => D.scan()} data-testid="device-scan">{dev.scanning ? 'Stop scanning' : 'Scan'}</button>{/if}
  <button title="Stop every device and close the connection" onclick={() => D.disconnect()} data-testid="device-connect">Disconnect</button>
{/snippet}

<style>
  /* the pane scrolls when nothing is connected; with a device only what is under the tabs does */
  .dev { container-type: inline-size; }
  .dev.live { height: 100%; container-type: size; }
  .live > .body { height: 100%; display: flex; flex-direction: column; }
  .live > .body > * { flex: none; }
  .live > .body > .rest { flex: 1 1 0; min-height: 0; overflow-y: auto; }
  h2 .seg { margin: -.3rem 0 -.3rem auto; }
  h2 .seg button { margin-block: 0; }
  h2 > button:not(.icon) { margin-left: auto; }
  .head { padding-block: .8rem .9rem; }
  .head h2 { margin-bottom: .3rem; }
  .head > .says { margin-top: .3rem; }
  .head > .says::first-letter { text-transform: uppercase; }
  .set { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 2.7rem; }
  .set > :last-child:not([type=checkbox]) { flex: 0 1 15rem; min-width: 0; }
  .set select { width: 100%; }
  .set > .seg:last-child, .set > .amount:last-child, .set > .test:last-child { flex: none; }
  .step { display: flex; }
  .step input { flex: 1; min-width: 0; }
  .list { display: grid; grid-template-columns: minmax(0, 1fr); gap: .4rem; margin-top: .8rem; }
  .list button { justify-content: space-between; min-height: 2.6rem; min-width: 0; }
  .list.row { display: flex; margin-top: .6rem; overflow-x: auto; }
  .row button { flex: none; max-width: 11rem; min-height: 2rem; }
  .row .what { display: none; }
  .list button > :first-child { overflow: hidden; text-overflow: ellipsis; line-height: 1.4; }
  .list button[aria-selected=true] { --tick: var(--highlight); color: var(--tx-hi); box-shadow: inset 3px 0 var(--highlight); }
  .what { color: var(--tx-mut); }

  /* the scope */
  .inst { position: relative; padding-bottom: .8rem !important; }
  .scope { height: clamp(84px, 20cqh, 200px); }
  .plain { background: var(--bg-sunken); }
  .none { position: absolute; left: 0; right: 0; top: 60%; text-align: center; font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); pointer-events: none; }

  /* intensity, playback and stop */
  .hands { padding-block: .7rem .9rem !important; background: var(--bg); }
  .level { display: grid; grid-template-columns: 1fr auto; align-items: end; }
  .word { padding-bottom: .5rem; font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); }
  .word i { margin-left: .8rem; font-style: normal; color: var(--highlight); }
  output { font: 800 expanded 2rem/1.1 Archivo, 'Arial Black', sans-serif; letter-spacing: -.01em; font-variant-numeric: tabular-nums; color: var(--tx-hi); }
  output small { margin-left: .1em; font-size: .5em; color: var(--tx-mut); }
  output.over { color: var(--highlight); }
  .gauge { grid-column: 1 / -1; position: relative; display: flex; }
  .gauge b { position: absolute; top: -2px; bottom: -2px; width: 3px; margin-left: -1px; background: var(--highlight); pointer-events: none; }
  .rule { grid-column: 1 / -1; position: relative; height: 1.25rem; margin-top: .2rem; background: repeating-linear-gradient(90deg, var(--line-4) 0 1px, transparent 1px calc((100% - 1px) / 15)) 0 0 / 100% 5px no-repeat; }
  .rule i { position: absolute; top: .5rem; transform: translateX(-50%); font: 400 .62rem/1 var(--mono); color: var(--tx-mut); }
  .rule i:first-child { transform: none; } .rule i:last-child { transform: translateX(-100%); }
  .play { display: grid; grid-template-columns: 1fr 6.5rem; gap: .6rem; margin-top: .6rem; }
  .play button { min-height: 3.4rem; }
  .stop.hot { background: color-mix(in srgb, var(--bad) 28%, var(--bg)); }
  /* the switch is a meter: on, it is filled as far as the stroke is */
  .on { position: relative; isolation: isolate; display: flex; align-items: center; justify-content: space-between; min-height: 3.4rem; padding: 0 1rem; box-shadow: inset 0 0 0 1px var(--line-4); color: var(--tx-hi); font: 500 .8rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; cursor: pointer; --c: var(--highlight); --cellmask: var(--most); }
  .on > span { text-shadow: 0 0 3px var(--bg), 0 0 3px var(--bg), 0 0 6px var(--bg); }
  .on:hover { box-shadow: inset 0 0 0 1px var(--highlight); }
  .on:active { background: var(--bg-card); }
  .on.lit { box-shadow: inset 0 0 0 2px var(--highlight); }
  .on::before { --u: var(--at); opacity: .6; }
  .on.lit::before { transition: none; }
  .on b { padding: .5rem .7rem; background: var(--bg); box-shadow: inset 0 0 0 1px var(--line-4); font-weight: 700; }
  .on.lit b { background: var(--highlight); color: var(--bg); box-shadow: none; }
  .on input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; }
  .on:has(input:focus-visible) { outline: 2px solid var(--highlight); outline-offset: 2px; }

  /* the tabs */
  .tabs { display: flex; padding: 0 1.2rem !important; background: var(--bg); }
  .tabs button { flex: 1; min-height: 2.6rem; padding: 0 .3rem; text-align: center; font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); box-shadow: inset 0 -1px var(--line-2); }
  .tabs button:hover { color: var(--tx-hi); box-shadow: inset 0 -1px var(--line-4); }
  .tabs button[aria-selected=true] { color: var(--tx-hi); box-shadow: inset 0 -3px var(--highlight); }
  .tabs button:focus-visible { outline-offset: -3px; }
  .rest { padding: 0 !important; border-top: 0 !important; }
  .rest > section { padding: .8rem 1.2rem 1rem; }
  .rest > section + section { border-top: 1px solid var(--line-1); }
  .rest.first { padding: 1rem 1.2rem !important; border-top: 1px solid var(--line-1) !important; }

  /* the first steps */
  ol { list-style: none; margin: 0; padding: 0; counter-reset: n; }
  .first li { counter-increment: n; display: grid; grid-template-columns: 1.6rem minmax(0, 1fr) auto; align-items: center; gap: .2rem .6rem; padding: .7rem 0; border-top: 1px solid var(--line-1); }
  .first li::before { content: counter(n); align-self: start; font: 800 expanded 1.15rem/1.2 Archivo, 'Arial Black', sans-serif; color: var(--tx-mut); }
  .first li.done::before { color: var(--highlight); }
  .first li > span:first-of-type { font-size: .88rem; line-height: 1.4; color: var(--tx-mut); }
  .first li b { display: block; font-size: 1rem; font-weight: 500; color: var(--tx-hi); }
  .stack { display: grid; gap: .4rem; }
  .skip-first { margin-top: .6rem; }

  .axis { display: grid; grid-template-columns: 5.4rem minmax(0, 1fr) auto 3.2rem; align-items: center; gap: .4rem .7rem; min-height: 2.9rem; }
  .axis .meter { position: relative; isolation: isolate; padding: .55rem .6rem; box-shadow: inset 0 0 0 1px var(--line-3); color: var(--tx-hi); --c: var(--highlight); --cellmask: var(--most); }
  .axis .meter::before { --u: var(--at); transition: none; opacity: .6; }
  .axis select { width: 100%; min-width: 0; }
  .axis button { min-height: 2rem; padding: 0; }
  .amount { display: flex; align-items: center; gap: .5rem; }
  .amount .num { min-width: 2.6rem; text-align: right; }
  @container (max-width: 400px) { .axis { grid-template-columns: 5.4rem minmax(0, 1fr) 3.2rem; padding: .3rem 0; } .axis .amount { grid-column: 1 / -1; grid-row: 2; } }
  .presets { display: flex; flex-wrap: wrap; gap: .5rem; }
  .presets input { flex: 1 1 9rem; min-width: 0; }
  .preset { position: relative; display: inline-flex; max-width: 100%; }
  .preset > :first-child { overflow: hidden; }
  .gone { position: absolute; right: -.45rem; top: -.55rem; width: 1.1rem !important; min-height: 1.1rem !important; background: var(--bg-raised) !important; opacity: 0; }
  .preset:hover .gone, .gone:focus-visible { opacity: 1; }
  .pair { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: .6rem; }
  .pair button { min-height: 2.8rem; }
  .rest .pair { margin-top: .5rem; }
  .beat { width: 100%; min-height: 5rem; margin-top: .6rem; }
  .beat.lit { background: var(--highlight); --tick: var(--highlight); color: var(--bg); }
  .log { max-height: 14rem; overflow-y: auto; font: 400 .68rem/1.55 var(--mono); color: var(--tx); }
  .log li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: .9rem; padding: .25rem 0; overflow-wrap: anywhere; }
  .log li.warn span { color: var(--warn); }
  .log time { color: var(--tx-mut); }

  /* a low window or an upright phone: all of it scrolls, and the intensity, playback and stop stay in sight */
  @container (max-height: 38rem) {
    .live > .body { height: auto; display: block; }
    .live > .body > .rest { overflow: visible; }
    .hands { position: sticky; z-index: 1; top: 0; bottom: 0; }
    .scope { height: 96px; }
  }
</style>
