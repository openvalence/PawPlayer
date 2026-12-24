<script>
  // Names in a field: tags or characters as chips in an order, or one name (`one`) as text. What is typed is completed from
  // `names` ([[name, times used]], lib/edit.js suggest). A list pasted goes in as a whole. From the empty field Left goes to
  // the chips: Delete takes one out, Alt+Left and Alt+Right move it, and so does a drag.
  import { tick } from 'svelte';
  import { addChip, addChips, suggest } from './lib/edit.js';
  import Glyph from './Glyph.svelte';
  // value: a list, or the text with `one`; onchange(value); what: 'tag', for the messages; problem: why Save refuses it
  let { value, onchange, names = [], one = false, what = 'name', label, tip = '', id, problem = '', disabled = false } = $props();
  let text = $state(''), open = $state(false), at = $state(-1), said = $state(''), refused = $state(''), input, list = $state(null);
  const typed = $derived(one ? value : text);
  const hits = $derived(open ? suggest(names, typed, one ? [typed] : value) : []);
  const type = (s) => { open = true; at = -1; refused = said = ''; if (one) onchange(s); else text = s; };
  /** Everything in the field added; what is refused stays in it. -> whether it is empty now. */
  function add(s = text) {
    const r = addChips(value, s, what);
    if (r.list !== value) onchange(r.list);
    refused = r.error; said = r.note;
    text = r.error && r.list === value ? s.trim() : '';
    open = false; at = -1;
    return !text;
  }
  function take(name) {
    if (one) onchange(name); else { onchange(addChip(value, name, what).list); text = ''; }
    refused = said = '';
    open = false; at = -1;
    input.focus();
  }
  function keys(e) {
    const mod = e.ctrlKey || e.altKey || e.metaKey;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { open = true; at = -1; return; }
      const n = hits.length + 1;
      at = ((at + 1 + (e.key === 'ArrowDown' ? 1 : -1) + n) % n) - 1;
      tick().then(() => list?.children[at]?.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && hits[at]) take(hits[at].name); else if (!one) add(); else open = false;
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (open && hits.length) open = false; else input.blur();
    } else if (one || input.selectionStart || input.selectionEnd || mod || !value.length) return;
    else if (e.key === 'ArrowLeft') { e.preventDefault(); chip(value.length - 1); }
    else if (e.key === 'Backspace') { e.preventDefault(); drop(value.length - 1); input.focus(); }
  }
  function paste(e) {
    const s = e.clipboardData?.getData('text/plain') ?? '';
    if (one || !/[,;\t\n]/.test(s.trim())) return;
    e.preventDefault();
    add(`${text}${s}`);
  }

  // ---- the chips ----
  let box;
  const chip = (i) => tick().then(() => (box.querySelectorAll('.name')[Math.max(0, i)] ?? input).focus());
  const drop = (i) => { said = refused = ''; onchange(value.filter((_, k) => k !== i)); };
  function move(i, j) {
    if (j < 0 || j >= value.length || i === j) return false;
    const l = [...value];
    l.splice(j, 0, ...l.splice(i, 1));
    onchange(l, 'order');
    return true;
  }
  function chipKeys(e, i) {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d && e.altKey) { if (move(i, i + d)) chip(i + d); }
    else if (d) { if (i + d >= value.length) input.focus(); else chip(i + d); }
    else if (e.key === 'Home') chip(0);
    else if (e.key === 'End') input.focus();
    else if (e.key === 'Delete' || e.key === 'Backspace') { drop(i); chip(e.key === 'Delete' ? i : i - 1); }
    else if (e.key === 'Escape') { e.stopPropagation(); input.focus(); }
    else return;
    e.preventDefault();
  }
  // a chip that is dragged takes another one's place once the pointer is over it
  let held = $state('');
  function over(e) {
    if (!held) return;
    const to = document.elementFromPoint(e.clientX, e.clientY)?.closest('.chip');
    if (to && box.contains(to) && to.dataset.name !== held) move(value.indexOf(held), value.indexOf(to.dataset.name));
  }
</script>

<svelte:window onpointermove={over} onpointerup={() => (held = '')} onpointercancel={() => (held = '')} />

<div class="names">
  <div class="names1" class:one class:bad={problem || refused} bind:this={box} data-testid={id} role="presentation" onclick={(e) => e.target === box && input.focus()}>
    {#if !one}{#each value as v, i (v)}
      <span class="chip" class:held={held === v} data-name={v} data-testid="edit-chip"><button class="bare name" tabindex="-1" {disabled} title="Drag to reorder. Delete removes it, Alt+Left and Alt+Right move it" onkeydown={(e) => chipKeys(e, i)}
        onpointerdown={(e) => { if (!e.button) held = v; }} onclick={(e) => e.currentTarget.focus()}>{v}</button><button class="bare x" tabindex="-1" {disabled} title="Remove {v}" aria-label="Remove {v}" onclick={() => { drop(i); input.focus(); }}><Glyph name="close" size={9} /></button></span>
    {/each}{/if}
    <input bind:this={input} type="text" id="{id}-in" value={typed} {disabled} placeholder={one || value.length ? '' : tip} title={tip} autocomplete="off" spellcheck="false" role="combobox" aria-label={label} aria-invalid={!!(problem || refused)} aria-autocomplete="list" aria-expanded={hits.length > 0} aria-controls="{id}-list"
      aria-activedescendant={at >= 0 ? `${id}-o${at}` : null} data-testid="{id}-in"
      oninput={(e) => { const s = e.currentTarget.value; if (!one && /[,;]/.test(s)) { add(s); e.currentTarget.value = text; } else type(s); }} onkeydown={keys} onpaste={paste} onclick={() => (open = true)}
      onblur={() => { open = false; if (!one && text.trim()) add(); }} />
  </div>
  {#if hits.length}
    <ul class="hits" id="{id}-list" role="listbox" aria-label="{label} in the library" bind:this={list} data-testid="{id}-hits">
      {#each hits as h, i (h.name)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li id="{id}-o{i}" role="option" aria-selected={i === at} onpointerdown={(e) => e.preventDefault()} onclick={() => take(h.name)}><span>{h.name}</span>{#if h.uses}<span class="mono dim">{h.uses}</span>{/if}</li>
      {/each}
    </ul>
  {/if}
  {#if refused || problem}<p class="bad" role="alert" data-testid="{id}-error">{refused || problem}</p>{:else if said}<p class="dim" role="status">{said}</p>{/if}
</div>

<style>
  .names { position: relative; min-width: 0; }
  .names1 { display: flex; flex-wrap: wrap; gap: .3rem; padding: .25rem; min-height: 2.2rem; background: var(--bg-sunken); border-bottom: 1px solid var(--line-3); cursor: text; }
  .names1:hover { border-color: var(--reality); }
  .names1:focus-within { border-color: var(--highlight); }
  .names1.bad { border-color: var(--bad); }
  input[type=text] { flex: 1 1 auto; field-sizing: content; min-width: 1.6rem; min-height: 1.7rem; padding: 0 .45rem; border: 0; background: none; font-size: .9rem; }
  input:focus-visible { outline: none; }
  input::placeholder { color: var(--tx-ghost); }
  .chip { display: inline-flex; max-width: 100%; min-height: 1.7rem; background: var(--bg-card); box-shadow: inset 0 0 0 1px var(--line-2); color: var(--tx-hi); font-size: .9rem; }
  .chip:has(.name:focus) { box-shadow: inset 0 0 0 2px var(--highlight); }
  .chip.held { opacity: .5; }
  .name { padding: 0 .1rem 0 .55rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: grab; touch-action: none; }
  .name:focus-visible { outline: none; }
  .x { display: grid; place-items: center; flex: none; width: 1.6rem; color: var(--tx-mut); }
  .x:hover:not(:disabled) { color: var(--bad); }
  .hits { position: absolute; z-index: 5; top: calc(100% + 2px); left: 0; right: 0; max-height: 17rem; overflow-y: auto; margin: 0; padding: .25rem 0; list-style: none; background: var(--bg-raised); border: 1px solid var(--line-3); box-shadow: 0 8px 24px rgb(0 0 0 / .6); }
  li { display: flex; justify-content: space-between; gap: 1rem; padding: .3rem .7rem; font-size: .9rem; cursor: pointer; }
  li span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  li:hover, li[aria-selected=true] { background: var(--line-2); color: var(--tx-hi); }
  p { margin-top: .25rem; font-size: .85rem; }
</style>
