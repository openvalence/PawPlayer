<script>
  // The Device deck (D). Not connected: one thing to do. Connected: the device, a scope of what it will do with the script
  // that plays, with the range as two lines dragged on it, playback on or off, stop, the speed limit; then its settings.
  // The state is device.js's; this shows it and calls it.
  import { PROFILES, PRESET, SPEED_MIN, FILLS, PARKS, speedTop, serialPorts } from './lib/device.js';
  import { GAPS, STROKES } from './lib/interp.js';
  import { AXES } from './lib/tcode.js';
  import { desktop, android } from './lib/desktop.js';
  import { count } from './lib/play.js';
  import Range from './Range.svelte';
  import Bar from './Bar.svelte';
  import Glyph from './Glyph.svelte';
  import Title from './Title.svelte';
  import Scope from './Scope.svelte';

  /** plan: D.plan() of the script that plays, null with none; t: the playhead; sent: the plan there, 0..1; keys: the
   *  offset's two keys, as text; scripted: the channels the script has */
  let { dev, D, plan, t, sent, keys, scripted = [], playing = false, onclose } = $props();

  const intiface = $derived(dev.kind === 'intiface');
  // what each connection needs first, and what its button does
  const HELP = {
    intiface: ['Start the server in Intiface Central first.', "Connect to Intiface Central's server and scan for devices"],
    embedded: ['Switch the device on first. Bluetooth, serial and HID devices are found.', 'Start the Buttplug server inside PawPlayer and scan for devices'],
    tcode: ['Plug the device in, or put it on the same Wi-Fi.', 'Connect and ask the device for its axes'],
    valence: ['Home the machine in Phosphor first.', 'Connect to the hub and ask to move it'],
  };
  const WIFI = { udp: 'Wi-Fi, UDP', ws: 'Wi-Fi, WebSocket' };
  const vias = desktop && !android ? ['udp', 'ws'] : ['ws'];   // a page alone has WebSockets and nothing else
  let ports = $state([]);
  const look = () => serialPorts().then((l) => { ports = l; if (!dev.via) D.set('via', l[0]?.[0] ?? 'udp'); }, () => {});
  $effect(() => { if (dev.kind === 'tcode' && dev.status === 'off') look(); });
  const fixed = $derived(dev.bridges.find((b) => b.id === dev.kind)?.fixed);
  const device = $derived(dev.devices.find((d) => d.index === dev.deviceIndex) ?? null);
  const profile = $derived(PROFILES.find((p) => p.id === dev.profileId));
  const state = $derived(
    dev.status === 'starting' ? (intiface ? 'Connecting…' : 'Starting…')
    : dev.status === 'off' ? 'Not connected'
    : dev.scanning ? 'Scanning…'
    : count(dev.devices.length, 'device'));
  const signed = (ms) => `${ms > 0 ? '+' : ''}${ms} ms`;
  // the control shows the value in use: one that was clamped, or junk that was refused, goes back to it
  function setOffset(el) {
    if (Number.isFinite(el.valueAsNumber)) D.set('offsetMs', el.valueAsNumber);
    el.value = D.state.offsetMs;
  }
  // a press on a button leaves the focus where it is, so an address just typed has had no change event yet
  let iface = $state();
  const field = $derived(intiface ? 'url' : dev.kind === 'valence' ? 'hub' : dev.kind === 'tcode' && WIFI[dev.via] ? 'host' : '');
  const ADDRESS = {
    url: "Intiface Central's server address, ws://host:port. Intiface's default port is 12345",
    host: "The device's address: host:port, or host:port/path for a WebSocket. The start value is MultiFunPlayer's",
    hub: "The hub's address, host or host:port. The default port is 82",
  };
  function connect() {
    if (iface) D.set(field, iface.value);
    D.connect();
  }
  const more = $derived(AXES.slice(1).filter(([, a]) => device?.linear.some((l) => l.axis === a)));
  const top = $derived(speedTop(dev.profileId));
  const lat = $derived(profile?.latencyMs ?? 0);
  const lead = $derived(lat - dev.offsetMs);
  const when = $derived(lead > 0 ? `${lead} ms before` : lead < 0 ? `${-lead} ms after` : 'at');
  let w = $state(0);
  // the presets: the one whose values are all in use is lit
  let naming = $state(false);
  const same = (p) => PRESET.every((k) => JSON.stringify(p[k]) === JSON.stringify(dev[k]));
  const name = (e) => { if (e.key === 'Enter' && e.currentTarget.value.trim()) { D.savePreset(e.currentTarget.value); naming = false; } else if (e.key === 'Escape') { e.stopPropagation(); naming = false; } };
</script>

{#snippet check(k, text, title)}<label class="set" {title}><span>{text}</span><input type="checkbox" checked={dev[k]} onchange={(e) => D.set(k, e.currentTarget.checked)} data-testid="device-{k}" /></label>{/snippet}

<div class="deck" data-testid="device-panel">
  <section>
    <h2>Device <b data-testid="device-state">{state}</b><button class="icon" title="Close (D)" aria-label="Close" onclick={onclose}><Glyph name="close" /></button></h2>
    <Title text={device?.name ?? (dev.status === 'on' ? 'No device' : dev.status === 'off' ? 'Offline' : 'Hello?')} sizes={[34, 28, 22]} share={dev.enabled ? 1 : 0} />
    {#if dev.note}<p class="says" class:warn={dev.warn} data-testid="device-note">{dev.note}</p>{/if}

    {#if dev.status === 'on'}
      {#if dev.devices.length > 1 || !device}
        <div class="list" role="listbox" aria-label="Devices" data-testid="device-list">
          {#each dev.devices as d (d.index)}
            <button role="option" aria-selected={d.index === dev.deviceIndex} disabled={!d.linear.length} title={d.linear.length ? 'Play the script on this device' : 'No position axis: PawPlayer only drives strokers'} onclick={() => D.select(d.index)}>
              <span>{d.name}</span><span class="what">{d.linear.length ? 'position' : d.other.join(', ') || 'no outputs'}</span>
            </button>
          {:else}
            <p class="says">{intiface
              ? 'Switch the device on and scan. Intiface Central lists only what it has connected.'
              : 'Switch the device on and scan. A device Intiface Central holds is not found here, so close Intiface first.'}</p>
          {/each}
        </div>
      {:else}<span class="unseen" role="listbox" aria-label="Devices" data-testid="device-list"><span role="option" aria-selected="true">{device.name}</span></span>{/if}
    {:else}
      <p class="says">{HELP[dev.kind]?.[0]} Nothing moves until you test it or turn playback on.</p>
      {#if dev.bridges.length > 1}
        <div class="set">
          <label for="bridge">Through</label>
          <select id="bridge" title="Where the devices are found" value={dev.kind} disabled={dev.status !== 'off'} onchange={(e) => D.set('kind', e.currentTarget.value)}>
            {#each dev.bridges as b}<option value={b.id} title={b.tip}>{b.name}</option>{/each}
          </select>
        </div>
      {/if}
      {#if dev.kind === 'tcode'}
        <div class="set">
          <label for="via">Connection</label>
          <select id="via" title="The device's serial port, or how it is reached over Wi-Fi" value={dev.via} disabled={dev.status !== 'off'} onfocus={look} onchange={(e) => D.set('via', e.currentTarget.value)} data-testid="device-via">
            {#each ports as [name, what]}<option value={name}>{what ? `${name}, ${what}` : name}</option>{/each}
            {#if dev.via && !WIFI[dev.via] && !ports.some(([n]) => n === dev.via)}<option value={dev.via}>{dev.via}, not plugged in</option>{/if}
            {#each vias as v}<option value={v}>{WIFI[v]}</option>{/each}
          </select>
        </div>
      {/if}
      {#if field}
        <div class="set">
          <label for="iface">Address</label>
          <input id="iface" class="mono" bind:this={iface} type="text" spellcheck="false" title={ADDRESS[field]} value={dev[field]} disabled={dev.status !== 'off'}
            onchange={(e) => D.set(field, e.currentTarget.value)} onkeydown={(e) => e.key === 'Enter' && connect()} data-testid="device-url" />
        </div>
      {/if}
      <button class="go big" title={HELP[dev.kind]?.[1]} disabled={dev.status === 'starting'} onclick={connect} data-testid="device-connect">Connect</button>
    {/if}
  </section>

  {#if device}
    <section>
      <h2>Next 4 seconds <b data-testid="device-range">{dev.range[0]} to {dev.range[1]}%</b></h2>
      <Range lo={dev.range[0]} hi={dev.range[1]} label="Range of the device's stroke" onchange={(r) => D.set('range', r)}>
        <div style:height="183px"><Scope pts={plan?.pts} want={plan?.want} {t} pad={0} span={5000} now={0.2} label="What the device will do, 1 second back and 4 ahead" /></div>
      </Range>
      <p class="says">{plan ? 'Drag the two lines to set how much of the stroke is used.' : 'No script plays. Drag the two lines to set how much of the stroke is used.'}</p>
    </section>

    <section>
      <label class="on meter" class:lit={dev.enabled} style:--at={dev.enabled ? sent ?? 0 : 0} title="Send the script to {device.name} while the video plays">
        <input type="checkbox" checked={dev.enabled} onchange={(e) => D.setEnabled(e.currentTarget.checked)} data-testid="device-on" />
        <span>Play on device</span><b>{dev.enabled ? 'On' : 'Off'}</b>
      </label>
      <div class="pair">
        <button class="stop" title="Pause the video, stop every device and turn playback off (Shift+Esc, Pause)" onclick={() => D.stopAll()} data-testid="device-stop">Stop all</button>
        <button title={dev.enabled ? 'Turn playback off to test' : 'Move the device slowly three times around the middle of its range, 5 s in all'} disabled={dev.enabled || dev.testing} onclick={() => D.test()} data-testid="device-test">{dev.testing ? 'Testing…' : 'Test'}</button>
      </div>
      <div class="set"><span id="home">Go to</span><span class="seg" role="group" aria-labelledby="home">{#each ['top', 'middle', 'bottom'] as k}<button title="One slow move to the {k} of the range" disabled={dev.testing || (dev.enabled && playing)} onclick={() => D.home(k)} data-testid="home-{k}">{k}</button>{/each}</span></div>
    </section>

    <section>
      <h2>Presets{#if !dev.presets.some(same) && !naming}<button title="Keep the range, speed limit and strokes set now under a name" onclick={() => (naming = true)} data-testid="preset-new">Save these</button>{/if}</h2>
      <div class="presets">
        {#each dev.presets as p (p.name)}
          <span class="preset"><button aria-pressed={same(p)} title="Range {p.range?.join(' to ')}%, {p.speed ? `at most ${p.speed}%/s` : "the profile's speed limit"}" onclick={() => D.usePreset(p.name)} data-testid="preset">{p.name}</button><button class="icon gone" title="Remove {p.name}" aria-label="Remove {p.name}" onclick={() => D.dropPreset(p.name)}><Glyph name="close" size={9} /></button></span>
        {/each}
        {#if naming}<!-- svelte-ignore a11y_autofocus --><input type="text" placeholder="Name, then Enter" maxlength="40" autofocus onkeydown={name} onblur={() => (naming = false)} data-testid="preset-name" />{/if}
      </div>
    </section>

    <section>
      <h2>Speed limit <b data-testid="device-speed">{dev.speed ? `${dev.speed}% of the stroke/s` : `${Math.round(top)}%/s, the profile's`}</b></h2>
      <div bind:clientWidth={w}>{#if w}<Bar {w} h={24} min={SPEED_MIN} max={top} step={5} value={dev.speed || top} oninput={(e) => D.set('speed', e.currentTarget.valueAsNumber)} aria-label="Speed limit" title="Fastest the device moves. A stroke that is faster in the script gets shorter" />{/if}</div>
      {#if plan}<p class="says" class:warn={plan.cut > 0} data-testid="device-cut">{plan.cut ? `${plan.cut} of ${count(plan.strokes, 'stroke')} in this script get shorter to stay under it.` : 'Every stroke of this script stays under it.'}</p>{/if}
    </section>
    <section>
      <h2>Strokes</h2>
      <div class="set" title="A script that uses only a part of the stroke is widened to all of the range"><label for="stretch">Stretch</label><span class="amount"><Bar w={150} min={0} max={100} step={5} reset={0} value={dev.stretch} oninput={(e) => D.set('stretch', e.currentTarget.valueAsNumber)} id="stretch" title="How far the script's own lowest and highest points go to the ends. Right-click for 0" data-testid="device-stretch" /><span class="num">{dev.stretch}%</span></span></div>
      <div class="set"><span id="strokes">Play</span><span class="seg" role="group" aria-labelledby="strokes">{#each Object.entries(STROKES) as [k, [text, what]]}<button aria-pressed={dev.strokes === k} title={what} onclick={() => D.set('strokes', k)} data-testid="strokes-{k}">{text}</button>{/each}</span></div>
      <div class="set"><label for="gaps">Quiet parts</label><select id="gaps" title="What the device does where the script holds still for 6 s or more" value={dev.gaps} onchange={(e) => D.set('gaps', e.currentTarget.value)} data-testid="device-gaps">{#each Object.entries(GAPS) as [k, [text]]}<option value={k}>{text}</option>{/each}</select></div>
    </section>
    {#if more.length}
      <section>
        <h2>Axes <b>{more.length + 1}</b></h2>
        {#each more as [, axis, name] (axis)}
          {@const a = dev.axes[axis]}
          <div class="axis" data-testid="axis-{axis}">
            <span class="meter" style:--at={dev.enabled ? D.axisAt(axis, t) ?? 0 : 0}>{name}</span>
            {#if scripted.includes(axis)}<span class="what" title="The script has its own motion for this axis">Script</span>
            {:else}<select aria-label="{name} with no script" title="With no script for this axis: still, follow the stroke, or drift slowly around its middle" value={a.fill} onchange={(e) => D.set(axis, { fill: e.currentTarget.value })}>
              {#each Object.entries(FILLS) as [k, [text, what]]}<option value={k} title={what}>{text}</option>{/each}</select>{/if}
            <span class="amount"><Bar w={80} min={0} max={100} step={5} value={a.amount} oninput={(e) => D.set(axis, { amount: e.currentTarget.valueAsNumber })} aria-label="{name}, amount" title="How much of the axis is used, around its middle. 0 is off" /><span class="num">{a.amount || 'Off'}{a.amount ? '%' : ''}</span></span>
            {#if axis === 'vibrate'}<span></span>{:else}<button aria-pressed={a.invert} title="Reverse the axis" onclick={() => D.set(axis, { invert: !a.invert })}>Rev</button>{/if}
          </div>
        {/each}
      </section>
    {/if}
  {/if}

  {#if dev.status === 'on'}
    <details>
      <summary>Settings</summary>
      {#if device}
        <div class="set"><label for="profile">Profile</label>
          <select id="profile" title="Device profile: its speed limit, the time between commands and its latency. Picked by the device's name" value={dev.profileId} onchange={(e) => D.set('profileId', e.currentTarget.value)}>
            {#each PROFILES as p}<option value={p.id}>{p.name}</option>{/each}
          </select></div>
        <div class="set"><label for="offset">Offset, ms</label>
          <span class="step"><button aria-label="10 ms earlier" title="10 ms earlier" onclick={() => D.nudge(-1)}>-10</button><input id="offset" type="number" min="-500" max="500" step="10" title="Device offset in ms, negative is earlier{keys ? ` (${keys} step 10 ms)` : ''}" value={dev.offsetMs} onchange={(e) => setOffset(e.currentTarget)} data-testid="device-offset" /><button aria-label="10 ms later" title="10 ms later" onclick={() => D.nudge(1)}>+10</button></span></div>
        <p class="says" data-testid="device-lead">Each move is sent {when} its point in the script: the profile's {lat} ms latency less the {signed(dev.offsetMs)} offset.{keys ? ` ${keys} step the offset 10 ms.` : ''}</p>
        <div class="set"><label for="park">After a pause</label>
          <select id="park" title="Where the stroke goes, slowly, 3 s after the video is paused" value={dev.park} onchange={(e) => D.set('park', e.currentTarget.value)} data-testid="device-park">
            {#each Object.entries(PARKS) as [k, [name]]}<option value={k}>{name}</option>{/each}
          </select></div>
        {@render check('invert', 'Reverse the direction', 'The top of the script is the bottom of the stroke')}
      {/if}
      {@render check('blurPause', 'Pause when the window loses focus', 'While the device plays, pause the video when another window is used')}
      {@render check('auto', 'Connect when PawPlayer starts', 'Connect and look for the device used last. Playback stays off')}
    </details>
    <section class:pair={!fixed}>
      {#if !fixed}<button title={dev.scanning ? 'Stop scanning for devices' : intiface ? 'Ask Intiface Central to scan for devices' : 'Scan for Bluetooth, serial and HID devices'} onclick={() => D.scan()} data-testid="device-scan">{dev.scanning ? 'Stop scanning' : 'Scan'}</button>{/if}
      <button title="Stop every device and close the connection" onclick={() => D.disconnect()} data-testid="device-connect">Disconnect</button>
    </section>
  {/if}
</div>

<style>
  .set { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 2.7rem; }
  .set > :last-child:not([type=checkbox]) { flex: 0 1 15rem; min-width: 0; }
  .set select { width: 100%; }
  .step { display: flex; }
  .step input { flex: 1; min-width: 0; }
  .big { width: 100%; min-height: 3.2rem; margin-top: .8rem; font-size: .85rem; }
  .list { display: grid; gap: .4rem; margin-top: .8rem; }
  .list button { justify-content: space-between; min-height: 2.6rem; }
  .list button[aria-selected=true] { --tick: var(--highlight); color: var(--tx-hi); box-shadow: inset 3px 0 var(--highlight); }
  .list .what { color: var(--tx-mut); }
  .axis { display: grid; grid-template-columns: 5.4rem minmax(0, 1fr) auto 3.2rem; align-items: center; gap: .4rem .7rem; min-height: 2.9rem; }
  .axis .meter { position: relative; isolation: isolate; padding: .55rem .6rem; box-shadow: inset 0 0 0 1px var(--line-3); color: var(--tx-hi); --c: var(--highlight); --cellmask: var(--most); }
  .axis .meter::before { --u: var(--at); transition: none; opacity: .6; }
  .axis .what { color: var(--tx-mut); }
  .axis select { width: 100%; min-width: 0; }
  .axis button { min-height: 2rem; padding: 0; }
  .amount { display: flex; align-items: center; gap: .5rem; }
  .amount .num { min-width: 2.6rem; text-align: right; }
  @media (max-width: 480px) { .axis { grid-template-columns: 5.4rem minmax(0, 1fr) 3.2rem; } .axis .amount { grid-column: 1 / -1; grid-row: 2; } }
  .set > .seg:last-child, .set > .amount:last-child { flex: none; }
  h2 button { margin-left: auto; }
  .presets { display: flex; flex-wrap: wrap; gap: .5rem; }
  .presets input { flex: 1 1 9rem; min-width: 0; }
  .preset { position: relative; display: inline-flex; }
  .gone { position: absolute; right: -.45rem; top: -.55rem; width: 1.1rem !important; min-height: 1.1rem !important; background: var(--bg-raised) !important; opacity: 0; }
  .preset:hover .gone, .gone:focus-visible { opacity: 1; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; }
  .pair button { min-height: 2.8rem; }
  /* the switch is a meter: on, it is filled as far as the stroke is */
  .on { position: relative; isolation: isolate; display: flex; align-items: center; justify-content: space-between; min-height: 4rem; margin-bottom: .6rem; padding: 0 1.1rem; box-shadow: inset 0 0 0 1px var(--line-4); color: var(--tx-hi); font: 500 .85rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; cursor: pointer; --c: var(--highlight); --cellmask: var(--most); }
  .on:hover { box-shadow: inset 0 0 0 1px var(--highlight); }
  .on.lit { box-shadow: inset 0 0 0 2px var(--highlight); }
  .on::before { --u: var(--at); opacity: .6; }
  .on.lit::before { transition: none; }
  .on b { padding: .5rem .7rem; background: var(--bg); box-shadow: inset 0 0 0 1px var(--line-4); font-weight: 700; }
  .on.lit b { background: var(--highlight); color: var(--bg); box-shadow: none; }
  .on input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; }
  .on:has(input:focus-visible) { outline: 2px solid var(--highlight); outline-offset: 2px; }
</style>
