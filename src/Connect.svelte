<script>
  // The Device panel with nothing connected: the ways to reach a device, the picked one with what it needs and the button.
  // The way that was used last is on top.
  import { untrack } from 'svelte';
  import { serialPorts } from './lib/device.js';
  import { desktop, android } from './lib/desktop.js';
  /** dev, D: device.js's state and player */
  let { dev, D } = $props();

  // what each way needs first, and what the button does
  const HELP = {
    intiface: ['Start the server in Intiface Central.', "Connect to Intiface Central's server and scan for devices"],
    embedded: ['Switch the device on. Intiface Central must be closed, since it holds on to the devices it finds.', 'Start the Buttplug server inside PawPlayer and scan for devices'],
    tcode: ['Plug the device in, or put it on the same Wi-Fi.', 'Connect and ask the device for its axes'],
    valence: ['Home the machine in Phosphor.', 'Connect to the hub and ask to move it'],
  };
  const WIFI = { udp: 'Wi-Fi, UDP', ws: 'Wi-Fi, WebSocket' };
  const vias = desktop && !android ? ['udp', 'ws'] : ['ws'];   // a page alone has WebSockets and nothing else
  const ADDRESS = {
    url: "Address of Intiface Central's server, ws://host:port. Its default port is 12345",
    host: 'Address of the device: host:port, or host:port/path for a WebSocket',
    hub: 'Address of the hub: host or host:port. The default port is 82',
  };
  const kind0 = untrack(() => (dev.known ? dev.kind : '')), ways = $derived(dev.bridges.toSorted((a, b) => (b.id === kind0) - (a.id === kind0)));
  const off = $derived(dev.status === 'off');
  let ports = $state([]);
  const look = () => serialPorts().then((l) => { ports = l; if (!dev.via) D.set('via', l[0]?.[0] ?? 'udp'); }, () => {});
  $effect(() => { if (dev.kind === 'tcode' && off) look(); });
  const field = $derived(dev.kind === 'intiface' ? 'url' : dev.kind === 'valence' ? 'hub' : dev.kind === 'tcode' && WIFI[dev.via] ? 'host' : '');
  // a press on a button leaves the focus where it is, so an address just typed has had no change event yet
  let address = $state();
  function connect() {
    if (address) D.set(field, address.value);
    D.connect();
  }
</script>

<section>
  <h2 id="through">Through</h2>
  <div class="ways" role="radiogroup" aria-labelledby="through">
    {#each ways as b (b.id)}
      {@const on = dev.kind === b.id}
      <div class="way" class:on>
        <label><input type="radio" name="bridge" value={b.id} checked={on} disabled={!off} onchange={() => D.set('kind', b.id)} data-testid="bridge-{b.id}" /><b>{b.name}</b><span>{b.tip}</span></label>
        {#if on}
          <div class="needs">
            <p class="says">{HELP[b.id]?.[0]}</p>
            {#if b.id === 'tcode'}
              <div class="set">
                <label for="via">Connection</label>
                <select id="via" title="Serial port of the device, or how it is reached over Wi-Fi" value={dev.via} disabled={!off} onfocus={look} onchange={(e) => D.set('via', e.currentTarget.value)} data-testid="device-via">
                  {#each ports as [name, what]}<option value={name}>{what ? `${name}, ${what}` : name}</option>{/each}
                  {#if dev.via && !WIFI[dev.via] && !ports.some(([n]) => n === dev.via)}<option value={dev.via}>{dev.via}, not plugged in</option>{/if}
                  {#each vias as v}<option value={v}>{WIFI[v]}</option>{/each}
                </select>
              </div>
            {/if}
            {#if field}
              <div class="set">
                <label for="iface">Address</label>
                <input id="iface" class="mono" bind:this={address} type="text" spellcheck="false" autocomplete="off" title={ADDRESS[field]} value={dev[field]} disabled={!off}
                  onfocus={() => dev.retry && D.disconnect()} onchange={(e) => { D.set(field, e.currentTarget.value); e.currentTarget.value = D.state[field]; }} onkeydown={(e) => e.key === 'Enter' && connect()} data-testid="device-url" />
              </div>
            {/if}
            <button class="go big" title={HELP[b.id]?.[1]} disabled={!off} onclick={connect} data-testid="device-connect">{off ? 'Connect' : 'Connecting…'}</button>
            {#if dev.retry}<p class="again" role="status">It tries again every few seconds.<button onclick={() => D.disconnect()} data-testid="device-calm">Stop trying</button></p>{/if}
          </div>
        {/if}
      </div>
    {/each}
  </div>
</section>
<section>
  <label class="set" title="Connect at the start and after the connection was lost. Playback stays off"><span>Connect by itself</span><input type="checkbox" checked={dev.auto} onchange={(e) => D.set('auto', e.currentTarget.checked)} data-testid="device-auto" /></label>
</section>

<style>
  .big { width: 100%; min-height: 3.2rem; margin-top: .5rem; font-size: .85rem; }
  .again { margin-top: .6rem; font-size: .88rem; color: var(--tx-mut); display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  .set { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 2.7rem; }
  .set > :last-child:not([type=checkbox]) { flex: 0 1 15rem; min-width: 0; width: 100%; }
  .ways { display: grid; margin: 0 -.6rem; }
  .way { box-shadow: inset 2px 0 transparent; }
  .way.on { background: var(--bg-card); box-shadow: inset 2px 0 var(--highlight); }
  .way > label { position: relative; display: grid; gap: .2rem; padding: .6rem .8rem; cursor: pointer; }
  .way:not(.on) > label:hover { background: var(--bg-raised); }
  .way b { color: var(--tx-hi); font-weight: 500; }
  .way span { color: var(--tx-mut); font-size: .88rem; line-height: 1.4; }
  .way input[type=radio] { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  .way > label:has(input:focus-visible) { outline: 2px solid var(--highlight); outline-offset: -2px; }
  .needs { padding: 0 .8rem .8rem; }
  .needs .says { margin: 0 0 .3rem; color: var(--tx); }
</style>
