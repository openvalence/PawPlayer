<script>
  // The library: the folders added (the desktop app's scan) and the scenes tagged Paw of a Stash, as a wall of pictures or
  // as shelves. Above the grid is a home of rows, which a person arranges (Customize), and under the bar the views saved
  // (lib/home.js keeps both). A search or a filter shows only what matches. The grid draws only the rows of cards on screen.
  // Items can be selected; every change to them can be undone.
  import { untrack, tick } from 'svelte';
  import Card, { cardHeight } from './Card.svelte';
  import Pic from './Pic.svelte';
  import Info from './Info.svelte';
  import Menu from './Menu.svelte';
  import Stars from './Stars.svelte';
  import Strip from './Strip.svelte';
  import Bar from './Bar.svelte';
  import Glyph from './Glyph.svelte';
  import { SIZE, NONE, ROWS, HOME, cleanShown, sameShown, layoutOf, rowItems, rowName, rowFilter, loadView, saveView } from './lib/home.js';
  import { ditherMask } from './lib/dither.js';
  import { count } from './lib/play.js';
  import { loadLibrary, deckOf, sift, recent, continuing, axesOf, namesOf, listsIn, stashTwin, scans, stashItem, withKnownScripts, askStashScripts, listKey, KINDS, SORTS, WATCHED, MARK, isSeen, resumeAt } from './lib/library.js';
  import { stashClient, loadStash } from './lib/stash.js';
  import { thumbs } from './lib/thumbs.js';
  import { android } from './lib/desktop.js';

  // active: the library is on screen. libState: per item key {pick, pos, played, plays, fav, seen, stars, lists, marks}, the App's.
  // onopen(item, frame, list, at): list is what plays next, at where it starts (ms), else where it stopped
  // onedit({paths, title, stash}): the editor for a pack (with the Stash scene it is the same video as, for writing its
  // tags back), Make a pack for a video with its scripts (desktop only), or a Stash scene's tags alone (no paths)
  // details: what a card shows (lib/prefs.js CARD); hint(command): its key, for a tooltip
  // onstate({key: state}): the new state of the items that changed, undefined for none; onstash(): the Stash panel
  // tools and notes: the app's own buttons and messages
  let { active, libState, details, hint, onopen, onloaded, onedit, onstate, onstash, tools, notes } = $props();
  const inside = (n) => { const r = n.getBoundingClientRect(); n.style.translate = `${Math.max(8 - r.left, Math.min(0, innerWidth - 8 - r.right))}px ${Math.min(0, innerHeight - 8 - r.bottom)}px`; };

  let folders = $state([]);
  let offline = $state([]);          // folders that could not be read at the last scan; their items are the cache's
  let picking = $state(false);       // the folder picker is open
  let folderItems = $state.raw([]);
  let stashItems = $state.raw([]);
  let loaded = $state(false);
  let problem = $state('');
  let stashProblem = $state('');
  let stashSet = $state(false);
  // ---- what is shown: f narrows it, s is its layout. On Home the layout is kept as it is; a saved view has its own ----
  const { views: keptViews, home: keptHome, ...kept } = loadView();
  let f = $state({ ...NONE }), s = $state({ ...kept });
  let views = $state.raw(keptViews), home = $state.raw(keptHome);
  let tab = $state(''), base = kept; // the view that is open, '' for Home, and Home's own layout
  $effect(() => { const l = { ...s }; if (!tab) base = l; saveView({ ...base, views, home }); });
  const now = $derived(cleanShown({ ...f, ...s }));

  const items = $derived([...folderItems, ...stashItems]);
  const deck = $derived(deckOf(items, libState));
  const rows = $derived(sift(deck, now));
  const tagNames = $derived(namesOf(items, 'tags').filter((t) => !f.tags.includes(t)));
  const artists = $derived(namesOf(items, 'artist'));
  const characters = $derived(namesOf(items, 'characters'));
  const lists = $derived(listsIn(libState));
  // the filters that are on, each with what turns it off
  const on = $derived([
    f.fav && ['Favourites', () => (f.fav = false)], f.watched && [WATCHED[f.watched], () => (f.watched = '')],
    f.stars && [f.stars === 5 ? 'Rated 5' : `Rated ${f.stars} or more`, () => (f.stars = 0)], f.list && [f.list, () => (f.list = '')],
    f.kind && [KINDS[f.kind], () => (f.kind = '')], f.axis && [f.axis, () => (f.axis = '')],
    ...f.tags.map((t) => [t, () => (f.tags = f.tags.filter((x) => x !== t))]),
    f.artist && [f.artist, () => (f.artist = '')], f.character && [f.character, () => (f.character = '')],
  ].filter(Boolean));
  const plain = $derived(!tab && !now.q && !on.length); // nothing narrows the grid, so the rows above it show
  function show(shown, name = '') {
    const c = cleanShown(shown);
    f = Object.fromEntries(Object.keys(NONE).map((k) => [k, c[k]]));
    s = layoutOf(c);
    tab = name;
    arranging = false;
    hold = null;
    gridEl.scrollTop = 0;
  }
  // one name, tag or list by itself, from the info panel or a row's heading
  const only = (filter) => show({ ...NONE, ...base, ...filter });
  function sortBy(sort) { s.sort = sort; s.rev = false; if (sort === 'random') s.seed = Math.floor(Math.random() * 2 ** 31); }

  // ---- the saved views ----
  const savable = $derived((now.q || on.length || s.sort !== 'added' || s.rev) && !views.some((v) => sameShown(v, now)));
  /** Keeps views and home, with an undo. */
  function keep(v, h, text) { const was = [views, home]; views = v; home = h; if (text) did(text, () => { [views, home] = was; }); }
  const rowsBecome = (h, fn) => Object.fromEntries(Object.entries(h).map(([k, x]) => [k, { ...x, rows: fn(x.rows) }]));
  function saveAs(name) {
    keep(views.some((v) => v.name === name) ? views.map((v) => (v.name === name ? { name, ...now } : v)) : [...views, { name, ...now }], home);
    tab = name;
  }
  function rename(old, name) {
    keep(views.map((v) => (v.name === old ? { ...v, name } : v)), rowsBecome(home, (r) => r.map((id) => (id === `view:${old}` ? `view:${name}` : id))), `View ${old}: renamed ${name}`);
    if (tab === old) tab = name;
  }
  function removeView(name) {
    keep(views.filter((v) => v.name !== name), rowsBecome(home, (r) => r.filter((id) => id !== `view:${name}`)), `View ${name}: deleted`);
    if (tab === name) show({ ...NONE, ...base });
  }

  // ---- home: the rows above the grid ----
  const launch = 1 + Math.floor(Math.random() * 2 ** 31); // the random pick is another one at each launch
  const here = $derived(home[s.view]);
  const ctx = $derived({ items, state: libState, deck, views, seed: launch });
  const going = $derived(plain && here.hero ? continuing(items, libState, 1)[0] : null);
  const hero = $derived(plain && here.hero && !arranging ? going ?? rowItems('new', ctx)[0] ?? rows[0]?.item ?? null : null);
  const homeRows = $derived(plain ? here.rows.map((id) => ({ id, items: rowItems(id, ctx, id === 'continue' || id === 'new' ? hero : null) })) : []);
  let arranging = $state(false), dragging = null, headEl;
  const spare = $derived([['Rows', Object.keys(ROWS)], ['Views', views.map((v) => `view:${v.name}`)], ['Lists', lists.map((l) => `list:${l}`)]].map(([n, ids]) => [n, ids.filter((id) => !here.rows.includes(id))]).filter(([, ids]) => ids.length));
  const arrange = (patch) => { home = { ...home, [s.view]: { ...here, ...patch } }; };
  function customize() { arranging = true; toast = null; hold = null; gridEl.scrollTop = 0; }
  function moveRow(id, d, focus = true) {
    const r = [...here.rows], i = r.indexOf(id), j = i + d;
    if (j < 0 || j >= r.length) return;
    [r[i], r[j]] = [r[j], r[i]];
    arrange({ rows: r });
    if (focus) tick().then(() => { const b = [...headEl.querySelector(`[data-row="${CSS.escape(id)}"]`).querySelectorAll('.up, .down')]; (b[d < 0 ? 0 : 1].disabled ? b[d < 0 ? 1 : 0] : b[d < 0 ? 0 : 1]).focus(); });
  }
  // a row that is dragged takes the next one's place once the pointer is past its middle
  function dragRow(e) {
    if (!dragging) return;
    const all = [...headEl.querySelectorAll('[data-row]')], i = here.rows.indexOf(dragging), mid = (n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; };
    if (all[i - 1] && e.clientY < mid(all[i - 1])) moveRow(dragging, -1, false);
    else if (all[i + 1] && e.clientY > mid(all[i + 1])) moveRow(dragging, 1, false);
  }

  // ---- changes to items, and the way back ----
  let toast = $state.raw(null), fade; // {text, undo}: what changed last, for 6 s
  const undos = [];
  const tell = (text, undo = false) => { toast = { text, undo }; clearTimeout(fade); fade = setTimeout(() => (toast = null), 6000); };
  function did(text, back) { undos.push({ text, back }); if (undos.length > 50) undos.shift(); tell(text, true); }
  function undo() {
    const u = undos.pop();
    if (!u) return;
    u.back();
    tell(`Undone. ${u.text}`);
  }
  /** An item's state with `patch` in it: undefined takes a field away, and a state with nothing in it is none. */
  function patched(key, patch) {
    const st = Object.fromEntries(Object.entries({ ...libState[key], ...patch }).filter(([, v]) => v !== undefined));
    return Object.keys(st).length ? st : undefined;
  }
  /** Changes items in one save. patch: the fields that change, or a function from an item's state to them. The way back
   *  sets those fields to what they were, so what the player keeps meanwhile stays. */
  function change(list, patch, text) {
    const back = {}, next = {};
    for (const { key } of list) {
      const st = libState[key] ?? {}, p = typeof patch === 'function' ? patch(st) : patch;
      back[key] = Object.fromEntries(Object.keys(p).map((k) => [k, st[k]]));
      next[key] = patched(key, p);
    }
    onstate(next);
    did(`${list.length === 1 ? list[0].title : count(list.length, 'item')}: ${text}`, () => onstate(Object.fromEntries(Object.entries(back).map(([k, p]) => [k, patched(k, p)]))));
  }
  const all = (list, is) => list.length > 0 && list.every((i) => is(libState[i.key]));
  const rate = (list, n) => change(list, { stars: n || undefined }, n ? `rated ${n}` : 'rating cleared');
  const favour = (list) => { const off = all(list, (st) => st?.fav); change(list, { fav: off ? undefined : true }, off ? 'removed from favourites' : 'added to favourites'); };
  const enlist = (list, name) => change(list, (st) => ({ lists: [...(st.lists ?? []).filter((l) => l !== name), name] }), `added to ${name}`);
  const unlist = (list, name) => change(list, (st) => { const l = (st.lists ?? []).filter((x) => x !== name); return { lists: l.length ? l : undefined }; }, `removed from ${name}`);
  const known = (name, of) => of.find((n) => n.toLowerCase() === name.toLowerCase()) ?? name; // a list is found whatever its capitals

  // ---- the selection, by item key ----
  let sel = $state.raw(new Set()), anchor = '';
  const selected = $derived.by(() => {
    if (!sel.size) return [];
    const seen = new Set();
    return [...rows.map((r) => r.item), ...items].filter((i) => sel.has(i.key) && !seen.has(i.key) && seen.add(i.key));
  });
  const flip = (key) => { const n = new Set(sel); if (!n.delete(key)) n.add(key); sel = n; anchor = key; };
  // Ctrl adds or takes one, Shift all from the last one; while something is selected a plain press does as Ctrl does
  function pressed(e, item, frame, list) {
    if (e.shiftKey) {
      const keys = list.map((i) => i.key), b = keys.indexOf(item.key), a = keys.includes(anchor) ? keys.indexOf(anchor) : b;
      sel = new Set([...sel, ...keys.slice(Math.min(a, b), Math.max(a, b) + 1)]);
      if (a === b) anchor = item.key;
    } else if (e.ctrlKey || e.metaKey || selected.length) flip(item.key);
    else open(item, frame, list);
  }

  // ---- the menus: {kind, x, y, up, items, name}. A card's, a tab's, the empty space's, the lists', a name to type ----
  let menu = $state.raw(null), typed = $state('');
  const editable = (item) => scans && !item.offline && (item.kind === 'pack' || (item.kind === 'video' && item.scripts?.length));
  const canEdit = (item) => item.kind === 'stash' || editable(item);
  // every card has the app's own menu, with what applies to it; App.svelte keeps the browser's menu off everywhere else
  function context(e, kind, more) {
    e.preventDefault();
    e.stopPropagation();
    typed = '';
    menu = { kind, x: e.clientX, y: e.clientY, ...more };
  }
  function cardMenu(e, item) {
    e.currentTarget.querySelector('[data-testid=card], .go')?.focus({ preventScroll: true });
    context(e, 'card', { items: sel.has(item.key) ? selected : [item] });
  }
  // under the button that opens it; up: over it
  function under(e, kind, more = {}) {
    const r = e.currentTarget.getBoundingClientRect();
    typed = more.name ?? '';
    menu = { kind, x: r.left, y: more.up ? r.top - 4 : r.bottom + 4, ...more };
  }
  const done = (act) => () => { act(); menu = null; }; // in this order: a line reads its items from the menu
  function edit(it) { onedit(it.kind === 'stash' ? { title: it.title, stash: it } : { paths: it.paths, title: it.title, stash: stashTwin(it, items) }); }
  function submit(e) {
    e.preventDefault();
    const name = typed.trim(), m = menu;
    if (!name) return;
    menu = null;
    if (m.kind === 'save') saveAs(name);
    else if (m.kind === 'rename') { if (name !== m.view) rename(m.view, name); }
    else enlist(m.items, known(name, lists));
  }
  const taken = $derived(menu?.kind === 'rename' && typed.trim() !== menu.view && views.some((v) => v.name === typed.trim()));

  // ---- the info panel, for the item of this key ----
  let info = $state('');
  const about = $derived(info ? deck.find((r) => r.item.key === info) ?? null : null);

  const axes = $derived(axesOf(items));
  let pop = $state(''); // the open popover: 'filter' or 'sources'

  // ---- loading: at launch, when the window gets focus back, when the library comes back on screen ----
  let scanning = false, again = false, told = false;
  async function refresh() {
    if (scanning) { again = true; return; }
    scanning = true;
    try {
      const lib = await loadLibrary();
      folders = lib.folders;
      offline = lib.offline ?? [];
      folderItems = lib.items;
      problem = '';
    } catch (e) { problem = `The library could not be scanned: ${e?.message ?? e}`; }
    loaded = true;
    await stash();
    scanning = false;
    if (!told) { told = true; onloaded(recent(items, libState)); }
    if (again) { again = false; refresh(); }
  }
  let counts = {}, countsFor = '';
  async function stash() {
    let set = {};
    try { set = await loadStash(); } catch { /* none kept */ }
    stashSet = !!set.url;
    if (!set.url) { stashItems = []; stashProblem = ''; return; }
    const client = stashClient(set);
    if (countsFor !== client.base) { counts = {}; countsFor = client.base; }
    try {
      const scenes = await client.library();
      stashItems = scenes.map((s) => stashItem(client, s, counts));
      stashProblem = '';
      const ask = scenes.map((s) => s.id).filter((id) => !Number.isInteger(counts[id]));
      if (ask.length) {
        Object.assign(counts, await client.has(ask).catch(() => ({})));
        stashItems = scenes.map((s) => stashItem(client, s, counts));
      }
    } catch (e) { stashProblem = `Stash: ${e.message}`; }
  }
  // back on screen: a rescan, and the grid reads where it is scrolled to, since it was hidden while the rows changed
  let gridEl;
  $effect(() => { if (active) untrack(() => { refresh(); top = gridEl?.scrollTop ?? 0; }); });
  $effect(() => { thumbs.paused = !active; if (!active) { toast = null; menu = null; } });
  // a frame taken for a loose video brings its length and frame rate into the index; one rescan picks them up
  let later;
  thumbs.taken = () => { clearTimeout(later); later = setTimeout(refresh, 2000); };

  async function addFolder() {
    if (picking) return;
    picking = true;
    const { invoke } = await import('@tauri-apps/api/core');
    try { if (await invoke('library_add')) { problem = ''; refresh(); } } catch (e) { problem = `The folder was not added: ${e}`; }
    picking = false;
  }
  async function removeFolder(f) {
    const { invoke } = await import('@tauri-apps/api/core');
    try { await invoke('library_remove', { path: f }); refresh(); } catch (e) { problem = `The folder could not be removed: ${e}`; }
  }

  // ---- the grid: rows of cards at least `size` wide filling the width, only the rows on screen drawn. What is above it
  // scrolls with it; headH is how far down the grid starts. ----
  const PAD = 16;
  let gw = $state(1200), gh = $state(600), top = $state(0), headH = $state(0), barH = $state(0);
  const mode = $derived(s.view === 'wall' ? 'tile' : 'shelf');
  const gap = $derived(s.view === 'wall' ? 4 : 14);
  const inner = $derived(Math.max(0, gw - 2 * PAD));
  const cols = $derived(Math.max(1, Math.floor((inner + gap) / (Math.min(s.size, inner) + gap))));
  const cw = $derived(Math.floor((inner - gap * (cols - 1)) / cols));
  const rh = $derived(cardHeight(mode, cw) + gap);
  const rowW = $derived(Math.min(cw, 260)); // the cards of a row above the grid
  const first = $derived(Math.max(0, Math.floor((top - headH) / rh) - 1));
  // the card at the top edge stays there when the columns change (the window, the card size) or what is above the grid does.
  // Only a person's own scrolling picks another one, so a window pulled narrow and wide again ends where it began.
  let hold = null, mine = -1;
  function scrolled(e) {
    top = e.currentTarget.scrollTop;
    if (Math.abs(top - mine) <= 1) return;
    mine = -1;
    hold = top > headH ? { n: Math.floor((top - headH) / rh) * cols, part: ((top - headH) % rh) / rh } : null;
  }
  $effect(() => { cols; rh; headH; untrack(() => {
    if (!hold || !gw) return;
    gridEl.scrollTop = headH + (Math.floor(hold.n / cols) + hold.part) * rh;
    mine = top = gridEl.scrollTop;
  }); });
  const shown = $derived(rows.slice(first * cols, Math.max(0, Math.ceil((top - headH + gh) / rh) + 1) * cols));

  // ---- the item to go on with, large ----
  const heroCard = $derived(hero && deckOf([hero], libState)[0].card);
  const minutes = (ms) => (ms < 60000 ? `${Math.ceil(ms / 1000)} seconds` : ms < 90000 ? '1 minute' : `${Math.round(ms / 60000)} minutes`);
  const heroLine = $derived(!heroCard ? '' : [heroCard.artist, heroCard.length && (going ? `${minutes(heroCard.length * (1 - heroCard.progress))} left` : minutes(heroCard.length))].filter(Boolean).join(' · '));

  // ---- the keyboard: the arrows go to the nearest card that way, and the grid scrolls and draws the next row in time ----
  let last = null; // the key of the item opened last, focused again on the way back
  // with the list it is in, so the player can go to the next one
  const open = (item, frame, list = rows.map((r) => r.item), at) => { last = item.key; pop = ''; onopen(item, frame, list, at); };
  const cards = () => [...gridEl.querySelectorAll('[data-testid=card], .go')];
  const go = (el) => { el?.focus({ preventScroll: true }); el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); };
  $effect(() => { if (active) untrack(() => tick().then(() => last && cards().find((c) => c.dataset.key === last)?.focus({ preventScroll: true }))); });
  const cardAt = (el) => el?.closest?.('[data-testid=card]')?.dataset.key;
  const WAY = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  function arrows(e) {
    const way = WAY[e.key];
    if (!way || e.ctrlKey || e.altKey || e.metaKey) return;
    // from the info panel they go on from its card
    const from = e.target.closest('[data-testid=card], .go') ?? (e.target.closest('.info') && cards().findLast((c) => c.dataset.key === info));
    if (!from) return;
    e.preventDefault();
    const a = from.getBoundingClientRect(), mid = (r) => [r.left + r.width / 2, r.top + r.height / 2], [ax, ay] = mid(a);
    let best = null, least = Infinity;
    for (const c of cards()) {
      const r = c.getBoundingClientRect(), [x, y] = mid(r), dx = x - ax, dy = y - ay;
      const same = Math.abs(dy) < Math.min(a.height, r.height) / 2; // in the same row
      if (way[0] ? !same || dx * way[0] <= 1 : same || dy * way[1] <= 0) continue;
      const d = way[0] ? Math.abs(dx) : Math.abs(dy) * 4 + Math.abs(dx);
      if (d < least) { least = d; best = c; }
    }
    go(best);
    if (e.shiftKey && best) sel = new Set([...sel, cardAt(from), cardAt(best)].filter(Boolean));
  }
  // Ctrl+Enter or Ctrl+Space selects as Ctrl+click does. I on a card, before the app has the key; Tab goes from the card into its panel and Shift+Tab back
  function cardKeys(e) {
    const key = cardAt(e.target), panel = e.currentTarget.querySelector('.info');
    if (key && (e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); flip(key); return; }
    if (e.ctrlKey || e.altKey || e.metaKey || e.target.closest('input, select')) return;
    if (e.key.toLowerCase() === 'i' && (key || e.target.closest('.info'))) { e.stopPropagation(); info = info ? '' : key; }
    else if (e.key === 'Tab' && !e.shiftKey && key && key === info && panel) { e.preventDefault(); panel.querySelector('.go').focus(); }
    else if (e.key === 'Tab' && e.shiftKey && e.target.matches('.info .go')) { e.preventDefault(); go(cards().findLast((c) => c.dataset.key === info)); }
  }
  function closeInfo() { const c = cards().findLast((x) => x.dataset.key === info); info = ''; c?.focus({ preventScroll: true }); }
  // the rest work wherever the focus is: on the selection, else on the card that has it, else on the one in the panel
  function keys(e) {
    if (!active || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      if (menu) menu = null; else if (pop) pop = ''; else if (info) closeInfo(); else if (arranging) arranging = false; else if (sel.size) sel = new Set(); else return;
      e.preventDefault();
      return;
    }
    if (menu || e.altKey || e.target.closest?.('input:not([type=checkbox], [type=range]), select, textarea')) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z') undo();
    else if (mod && k === 'a') sel = new Set(rows.map((r) => r.item.key));
    else if (!mod && (/^[0-5]$/.test(k) || k === 'l')) {
      const key = cardAt(e.target) ?? info, on = selected.length ? selected : items.filter((i) => i.key === key).slice(0, 1);
      if (!on.length) return;
      if (k !== 'l') rate(on, +k);
      else { const r = (document.activeElement === document.body ? gridEl : document.activeElement).getBoundingClientRect(); typed = ''; menu = { kind: 'lists', items: on, x: r.left + 12, y: r.top + 12 }; }
    } else return;
    e.preventDefault();
  }
  function shuffle() {
    const list = rows.map((r) => r.item);
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    if (list.length) open(list[0], null, list);
  }

  // a Stash scene's scripts are read for the cards on screen, for their strip, axes and match
  $effect(() => { for (const i of [...shown.map((r) => r.item), ...homeRows.flatMap((r) => r.items), ...[hero, about?.item].filter(Boolean)]) if (i.kind === 'stash') askStashScripts(i, gotScripts); });
  let soon;
  function gotScripts() { clearTimeout(soon); soon = setTimeout(() => (stashItems = stashItems.map(withKnownScripts)), 200); }
</script>

{#snippet row(r)}
  {@const filter = rowFilter(r.id)}
  <h2>{#if filter || r.id.startsWith('view:')}<button class="bare all" title="Show all of them" onclick={() => (filter ? only(filter) : show(views.find((v) => `view:${v.name}` === r.id), r.id.slice(5)))}>{rowName(r.id)}</button>{:else}{rowName(r.id)}{/if}</h2>
  <div class="row" data-testid={r.id === 'continue' ? 'recent' : r.id}>
    {#each r.items as item (listKey(item))}
      <div class="rcell" role="presentation" oncontextmenu={(e) => cardMenu(e, item)}><Card {item} card={deckOf([item], libState)[0].card} w={rowW} {mode} left={r.id === 'continue'} selected={sel.has(item.key)} {details} onopen={(i, frame, e) => pressed(e, i, frame, r.items)} /></div>
    {/each}
  </div>
{/snippet}

<!-- the lists of some items: a tick for those all of them are in, which a press takes them out of -->
{#snippet listLines(on)}
  {#each lists as l (l)}
    {@const has = all(on, (st) => st?.lists?.includes(l))}
    <button class="bare item" role="menuitemcheckbox" aria-checked={has} onclick={() => (has ? unlist : enlist)(on, l)} data-testid="list-line"><span>{l}</span>{#if has}<Glyph name="check" size={9} />{/if}</button>
  {/each}
{/snippet}

{#snippet nameForm(placeholder, word)}
  <form class="name" onsubmit={submit}><input type="text" {placeholder} aria-label={placeholder} maxlength="60" bind:value={typed} data-testid="name" /><button disabled={!typed.trim() || taken} data-testid="name-ok">{word}</button></form>
  {#if taken}<p class="about">Another view has this name.</p>{/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section class="library {s.view}" data-testid="library" onkeydown={(e) => { cardKeys(e); arrows(e); }} class:lit={hero && top < 40}>
  <div class="top0" bind:clientHeight={barH}>
    <div class="bar">
      <h1 class="mark">PawPlayer</h1>
      {#if items.length || !loaded}
      <input type="search" placeholder="Search" title="Search titles, file names, bean labels and authors, tags, artists and characters{hint('search')}" bind:value={f.q}
        onkeydown={(e) => e.key === 'ArrowDown' && (e.preventDefault(), go(cards()[0]))} data-testid="lib-q" />
      <div class="popper">
        <button aria-expanded={pop === 'filter'} title="Show only some items" onclick={() => (pop = pop === 'filter' ? '' : 'filter')} data-testid="lib-filter">Filter{on.length ? ` ${on.length}` : ''}</button>
        {#if pop === 'filter'}
          <div class="pop" use:inside data-testid="lib-filters">
            <label class="check"><input type="checkbox" bind:checked={f.fav} /> Favourites</label>
            <label>Watched
              <select bind:value={f.watched} data-testid="lib-watched"><option value="">All</option>{#each Object.entries(WATCHED) as [k, name]}<option value={k}>{name}</option>{/each}</select></label>
            <label>Rating
              <select bind:value={f.stars} data-testid="lib-stars"><option value={0}>All</option>{#each [1, 2, 3, 4, 5] as n}<option value={n}>{n === 5 ? '5' : `${n} or more`}</option>{/each}</select></label>
            {#if lists.length}<label>List
              <select bind:value={f.list} data-testid="lib-list"><option value="">All</option>{#each lists as l}<option>{l}</option>{/each}</select></label>{/if}
            <label>Kind
              <select bind:value={f.kind} data-testid="lib-kind"><option value="">All</option>{#each Object.entries(KINDS) as [k, name]}<option value={k}>{name}</option>{/each}</select></label>
            {#if tagNames.length}<label>Tag
              <select title="Pick more than one to narrow it" value="" onchange={(e) => { f.tags = [...f.tags, e.currentTarget.value]; e.currentTarget.value = ''; }} data-testid="lib-tag"><option value="">All</option>{#each tagNames as t}<option>{t}</option>{/each}</select></label>{/if}
            {#if artists.length}<label>Artist
              <select title="A Stash scene's studio is its artist" bind:value={f.artist} data-testid="lib-artist"><option value="">All</option>{#each artists as a}<option>{a}</option>{/each}</select></label>{/if}
            {#if characters.length}<label>Character
              <select title="A Stash scene's performers are its characters" bind:value={f.character} data-testid="lib-character"><option value="">All</option>{#each characters as c}<option>{c}</option>{/each}</select></label>{/if}
            {#if axes.length > 1}<label>Axis
              <select title="Items with a script on this axis" bind:value={f.axis}><option value="">All</option>{#each axes as a}<option>{a}</option>{/each}</select></label>{/if}
          </div>
        {/if}
      </div>
      <span class="group">
      <span class="sort">
      <select title="Sort order" value={s.sort} onchange={(e) => sortBy(e.currentTarget.value)} data-testid="lib-sort">{#each Object.entries(SORTS) as [k, name]}<option value={k}>{name}</option>{/each}</select>
      {#if s.sort === 'random'}<button class="icon" title="Draw another random order" aria-label="Draw another random order" onclick={() => sortBy('random')} data-testid="lib-rev"><Glyph name="dice" /></button>
      {:else}<button class="icon" title="Reverse the order" aria-label="Reverse the order" onclick={() => (s.rev = !s.rev)} data-testid="lib-rev" data-up={(s.sort === 'name') !== s.rev}><Glyph name={(s.sort === 'name') !== s.rev ? 'up' : 'down'} /></button>{/if}
      </span>
      <button title="Play the items shown in a random order" disabled={!rows.length} onclick={shuffle} data-testid="lib-shuffle">Shuffle</button>
      <span class="views seg" role="group" aria-label="View">
        <button aria-pressed={s.view === 'wall'} title="Wall" aria-label="Wall" onclick={() => (s.view = 'wall')} data-testid="view-wall"><svg viewBox="0 0 16 16"><path d="M1 2h6v5H1zM9 2h6v5H9zM1 9h6v5H1zM9 9h6v5H9z" /></svg></button>
        <button aria-pressed={s.view === 'shelves'} title="Shelves" aria-label="Shelves" onclick={() => (s.view = 'shelves')} data-testid="view-shelves"><svg viewBox="0 0 16 16"><path d="M1 2h14v6H1zM1 10h4v4H1zM6 10h4v4H6zM11 10h4v4h-4z" /></svg></button>
      </span>
      <Bar bind:value={s.size} min={SIZE.min} max={SIZE.max} step={10} w={80} title="Card size" aria-label="Card size" data-testid="lib-size" />
      </span>
      {/if}
      <span class="group end">
      <div class="popper right">
        <button aria-expanded={pop === 'sources'} class:warnb={offline.length || stashProblem} title="The folders and the Stash the library lists" onclick={() => (pop = pop === 'sources' ? '' : 'sources')} data-testid="lib-sources">Sources</button>
        {#if pop === 'sources'}
          <div class="pop wide" use:inside data-testid="folders">
            {#each folders as f (f)}
              <div class="src"><span class="mono">{f}</span><button title="Remove the folder from the library; no file is deleted" onclick={() => removeFolder(f)}>Remove</button></div>
              {#if offline.includes(f)}<p class="warn" data-testid="offline">The folder is offline, so its items are listed as last scanned.</p>{/if}
            {/each}
            {#if scans}<button class="add" title="Its subfolders are scanned too" disabled={picking} onclick={addFolder}>Add folder</button>{/if}
            <button onclick={() => { pop = ''; onstash(); }} data-testid="stash-open">{stashSet ? 'Stash' : 'Connect Stash'}</button>
            {#if stashProblem}<p class="warn">{stashProblem}</p>{/if}
          </div>
        {/if}
      </div>
      {#if active}{@render tools()}{/if}
      </span>
    </div>
    {#if views.length}
      <div class="tabs" role="group" aria-label="Views" data-testid="tabs">
        <button class="bare" aria-pressed={!tab} title="The library with nothing narrowed" onclick={() => show({ ...NONE, ...(tab ? base : s) })} data-testid="tab-home">Home</button>
        {#each views as v (v.name)}<button class="bare" aria-pressed={tab === v.name} title={tab === v.name && !sameShown(v, now) ? 'Go back to the view as saved. Its menu has Update' : 'Show the view'} onclick={() => show(v, v.name)} oncontextmenu={(e) => context(e, 'tab', { view: v.name })} data-testid="tab">{v.name}{#if tab === v.name && !sameShown(v, now)}<span class="changed" aria-label="changed"></span>{/if}</button>{/each}
      </div>
    {/if}
    {#if on.length}<div class="on">{#each on as [name, off]}<span class="pick" data-testid="lib-tag-on">{name}<button class="bare" title="Remove the filter" aria-label="Remove {name}" onclick={off}>×</button></span>{/each}</div>{/if}
    {#if active}{@render notes()}{/if}
    {#if problem}<p class="bad">{problem}</p>{/if}
  </div>

  <div class="body" class:beside={about}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scroll" class:docked={selected.length} oncontextmenu={(e) => !e.target.closest('input, select') && items.length && context(e, 'space')} onfocusin={(e) => { const k = info && cardAt(e.target); if (k) info = k; }} style:margin-top="{hero ? -barH : 0}px" bind:this={gridEl} bind:clientWidth={gw} bind:clientHeight={gh} onscroll={scrolled}>
    <div class="lhead" bind:clientHeight={headH} bind:this={headEl}>
      {#if hero}
        <div class="hero" style:padding-top="{barH + 16}px" data-testid="hero" role="presentation" oncontextmenu={(e) => cardMenu(e, hero)}>
          <span class="frame"><Pic item={hero} strip={heroCard.strip} /></span>
          <div class="said">
            <h3>{heroCard.title}</h3>
            <p>{heroLine}</p>
            {#if heroCard.strip}<Strip strip={heroCard.strip} w={Math.min(560, inner)} h={27} progress={going ? heroCard.progress : null} />{/if}
            <button class="go" onclick={(e) => open(hero, e.currentTarget.closest('.hero').querySelector('.frame'))}>{going ? 'Resume' : 'Play'}</button>
          </div>
        </div>
      {/if}
      {#if arranging && plain}
        <div class="arrange" data-testid="arrange">
          <label class="line big"><span class="what">Big picture</span><span class="n">The item played last, or the newest one</span><input type="checkbox" checked={here.hero} onchange={(e) => arrange({ hero: e.currentTarget.checked })} data-testid="hero-on" /></label>
          {#each homeRows as r, i (r.id)}
            <div class="line" data-row={r.id} data-testid="arrange-row">
              <span class="grip" aria-hidden="true" title="Drag to move the row" onpointerdown={(e) => { e.preventDefault(); dragging = r.id; }}><Glyph name="grip" /></span>
              <span class="what">{rowName(r.id)}{#if !ROWS[r.id]}<small>{r.id.startsWith('view:') ? 'View' : 'List'}</small>{/if}</span>
              <span class="minis">{#each r.items.slice(0, 8) as item (item.key)}<span class="mini"><Pic {item} /></span>{:else}<span class="dim">Empty, so it does not show</span>{/each}</span>
              <span class="btns">
                <button class="icon up" title="Move up" aria-label="Move {rowName(r.id)} up" disabled={!i} onclick={() => moveRow(r.id, -1)}><Glyph name="up" /></button>
                <button class="icon down" title="Move down" aria-label="Move {rowName(r.id)} down" disabled={i === homeRows.length - 1} onclick={() => moveRow(r.id, 1)}><Glyph name="down" /></button>
                <button class="icon" title="Remove the row" aria-label="Remove {rowName(r.id)}" onclick={() => arrange({ rows: here.rows.filter((id) => id !== r.id) })} data-testid="row-remove"><Glyph name="close" /></button>
              </span>
            </div>
          {/each}
          <div class="ends">
            {#if spare.length}<select value="" aria-label="Add a row" onchange={(e) => { arrange({ rows: [...here.rows, e.currentTarget.value] }); e.currentTarget.value = ''; }} data-testid="row-add"><option value="" hidden>Add a row</option>{#each spare as [name, ids]}<optgroup label={name}>{#each ids as id}<option value={id}>{rowName(id)}</option>{/each}</optgroup>{/each}</select>{/if}
            <span class="gap"></span>
            <button title="Put back the rows {s.view === 'wall' ? 'the wall' : 'the shelves'} had at first" onclick={() => (home = { ...home, [s.view]: HOME[s.view] })} data-testid="arrange-reset">Reset</button>
            <button class="go" onclick={() => (arranging = false)} data-testid="arrange-done">Done</button>
          </div>
        </div>
      {:else}
        {#each homeRows as r (r.id)}{#if r.items.length}{@render row(r)}{/if}{/each}
      {/if}
      {#if items.length}<h2 class="head"><span data-testid="lib-count">{tab || (plain ? 'All' : 'Found')} <span class="num dim">{rows.length}</span></span>
        {#if savable}<button class="bare quiet" title="Keep this search, its filters, sort and layout as a tab" onclick={(e) => under(e, 'save', { name: [now.q, ...on.map((o) => o[0])].filter(Boolean).join(', ').slice(0, 60) || SORTS[s.sort] })} data-testid="save-view">Save view</button>{/if}
        {#if plain && !arranging}<button class="bare quiet" title="Choose the rows above the grid and their order" onclick={customize} data-testid="customize">Customize</button>{/if}</h2>{/if}
      {#if !loaded}
        <p class="empty">Scanning…</p>
      {:else if !items.length}
        <div class="none">
          <span class="field" style:mask-image={ditherMask('empty')} style:-webkit-mask-image={ditherMask('empty')}></span>
          <p class="empty" data-testid="lib-empty">
            {#if scans && !folders.length && !stashSet}Add a folder with your packs, or with videos and their beans and funscripts.
            {:else if scans && folders.length}No packs, beans or funscripts in these folders{stashSet ? ' or tagged Paw in Stash' : ''}. A video is listed only with a bean or funscript of the same name.
            {:else if stashSet}Stash has no scene tagged Paw.
            {:else}Connect Stash, or open a file.{android ? ' Android gives an app no folder to scan, so the library has only Stash.' : ''}{/if}
          </p>
          <span class="starts">
            {#if scans}<button class="go" disabled={picking} onclick={addFolder}>Add folder</button>{/if}
            {#if !stashSet}<button class:go={!scans} onclick={onstash}>Connect Stash</button>{/if}
          </span>
        </div>
      {:else if !rows.length}
        <p class="empty">Nothing matches.</p>
      {/if}
    </div>
    <div class="grid" style:height="{Math.ceil(rows.length / cols) * rh}px" data-testid="grid">
      {#each shown as r, i (listKey(r.item))}
        {@const n = first * cols + i}
        <div class="cell" style:left="{(n % cols) * (cw + gap)}px" style:top="{Math.floor(n / cols) * rh}px" role="presentation" oncontextmenu={(e) => cardMenu(e, r.item)}>
          <Card item={r.item} card={r.card} w={cw} {mode} selected={sel.has(r.item.key)} {details} onopen={(i, frame, e) => pressed(e, i, frame, rows.map((x) => x.item))} />
        </div>
      {/each}
    </div>
  </div>
  {#if about}
    <Info item={about.item} st={about.st} card={about.card} onclose={closeInfo} onedit={canEdit(about.item) ? () => edit(about.item) : null}
      onplay={(frame, at) => open(about.item, frame, undefined, at)} onrate={(n) => rate([about.item], n)} onpick={(name) => change([about.item], { pick: name }, 'another script picked')}
      onfilter={(what, name) => only(what === 'tag' ? { tags: [name] } : { [what]: name })} onlists={(e) => under(e, 'lists', { items: [about.item] })} ondrop={(name) => unlist([about.item], name)} />
  {/if}
  <div class="dock">
    {#if toast}<div class="toast" role="status" data-testid="toast"><span>{toast.text}</span>{#if toast.undo}<button class="bare quiet" title="Undo (Ctrl+Z)" onclick={undo} data-testid="undo">Undo</button>{/if}</div>{/if}
    {#if selected.length}
      <div class="chosen" role="group" aria-label="Selected items" data-testid="selected">
        <span class="many"><b class="num" data-testid="selected-n">{selected.length}</b> selected</span>
        <button class="go" title="Play them one after the other" onclick={() => { const l = selected; sel = new Set(); open(l[0], null, l); }} data-testid="sel-play">Play these</button>
        <button aria-pressed={all(selected, (st) => st?.fav)} onclick={() => favour(selected)} data-testid="sel-fav">Favourite</button>
        <button onclick={() => change(selected, MARK.seen, 'watched')} data-testid="sel-seen">Watched</button>
        <button title="As if they were never played. Their positions are forgotten" onclick={() => change(selected, MARK.unseen, 'not watched')} data-testid="sel-unseen">Not watched</button>
        <Stars value={[1, 2, 3, 4, 5].find((n) => all(selected, (st) => st?.stars === n)) ?? 0} onrate={(n) => rate(selected, n)} />
        <button aria-haspopup="menu" title="Add them to a list or remove them from one (L)" onclick={(e) => under(e, 'lists', { items: selected, up: true })} data-testid="sel-list">Add to list</button>
        <button class="icon clear" title="Clear the selection (Esc)" aria-label="Clear the selection" onclick={() => (sel = new Set())} data-testid="sel-clear"><Glyph name="close" /></button>
      </div>
    {/if}
  </div>
  </div>

  {#if menu}{#key menu}
    <Menu x={menu.x} y={menu.y} up={menu.up} data-testid={menu.kind === 'card' ? 'card-menu' : `menu-${menu.kind}`}>
      {#if menu.kind === 'card'}
        {@const on = menu.items}
        {@const one = on.length === 1 ? on[0] : null}
        {@const st = libState[on[0].key]}
        {@const length = one && deckOf(on, libState)[0].card.length}
        {#if one}
          <button class="bare item" role="menuitem" onclick={done(() => open(one))}><span>Play</span></button>
          <button class="bare item" role="menuitem" onclick={done(() => (info = one.key))} data-testid="menu-info"><span>Info</span><span class="key">I</span></button>
        {:else}<p class="about">{on.length} items</p>{/if}
        <div class="rates"><Stars value={one ? st?.stars : 0} onrate={(n) => done(() => rate(on, n))()} /></div>
        <hr />
        {#if !one || !isSeen(st, length)}<button class="bare item" role="menuitem" onclick={done(() => change(on, MARK.seen, 'watched'))} data-testid="menu-seen"><span>Mark as watched</span></button>{/if}
        {#if !one || isSeen(st, length)}<button class="bare item" role="menuitem" title="As if it was never played. The position is forgotten" onclick={done(() => change(on, MARK.unseen, 'not watched'))} data-testid="menu-unseen"><span>Mark as not watched</span></button>{/if}
        {#if one && resumeAt(st, length)}<button class="bare item" role="menuitem" title="Forget the position, so it starts at the beginning" onclick={done(() => change(on, MARK.stop, 'removed from Continue'))} data-testid="menu-stop"><span>Remove from Continue</span></button>{/if}
        <button class="bare item" role="menuitem" onclick={done(() => favour(on))} data-testid="menu-fav"><span>{all(on, (x) => x?.fav) ? 'Remove from favourites' : 'Add to favourites'}</span></button>
        <button class="bare item" role="menuitem" onclick={() => { typed = ''; menu = { ...menu, kind: 'lists' }; }} data-testid="menu-list"><span>Add to list…</span><span class="key">L</span></button>
        <hr />
        {#if one && canEdit(one)}<button class="bare item" role="menuitem" onclick={done(() => edit(one))} data-testid={one.kind === 'stash' ? 'menu-tags' : 'menu-edit'}><span>{one.kind === 'stash' ? 'Edit tags…' : one.kind === 'pack' ? 'Edit pack…' : 'Make a pack…'}</span></button>{/if}
        {#if one}<button class="bare item" role="menuitem" onclick={done(() => flip(one.key))} data-testid="menu-select"><span>Select</span><span class="key">Ctrl+click</span></button>
        {:else}<button class="bare item" role="menuitem" onclick={done(() => (sel = new Set()))}><span>Clear the selection</span><span class="key">Esc</span></button>{/if}
      {:else if menu.kind === 'lists'}
        <p class="about">{menu.items.length === 1 ? menu.items[0].title : `${menu.items.length} items`}</p>
        {@render listLines(menu.items)}
        {@render nameForm('New list', 'Add')}
      {:else if menu.kind === 'tab'}
        {@const v = menu.view}
        <button class="bare item" role="menuitem" disabled={sameShown(views.find((x) => x.name === v), now)} title="Keep the search, filters, sort and layout shown now in this view" onclick={done(() => { keep(views.map((x) => (x.name === v ? { name: v, ...now } : x)), home, `View ${v}: updated`); tab = v; })} data-testid="tab-update"><span>Update to what is shown</span></button>
        <button class="bare item" role="menuitem" onclick={() => { typed = v; menu = { ...menu, kind: 'rename' }; }} data-testid="tab-rename"><span>Rename…</span></button>
        <button class="bare item" role="menuitem" onclick={done(() => removeView(v))} data-testid="tab-delete"><span>Delete</span></button>
      {:else if menu.kind === 'space'}
        {#if plain && !arranging}<button class="bare item" role="menuitem" onclick={done(customize)} data-testid="space-customize"><span>Customize</span></button>{/if}
        <button class="bare item" role="menuitem" disabled={!rows.length} onclick={done(() => (sel = new Set(rows.map((r) => r.item.key))))}><span>Select all</span><span class="key">Ctrl+A</span></button>
        <button class="bare item" role="menuitem" disabled={!undos.length} onclick={done(undo)}><span>Undo</span><span class="key">Ctrl+Z</span></button>
      {:else}
        {@render nameForm('Name', menu.kind === 'rename' ? 'Rename' : views.some((v) => v.name === typed.trim()) ? 'Replace' : 'Save')}
      {/if}
    </Menu>
  {/key}{/if}
</section>

<svelte:window onfocus={() => active && refresh()}
  onpointerdown={(e) => { if (menu && !e.target.closest?.('.menu')) menu = null; if (pop && !e.target.closest?.('.popper')) pop = ''; }}
  onpointermove={dragRow} onpointerup={() => (dragging = null)} onpointercancel={() => (dragging = null)}
  onkeydown={keys} onblur={() => (menu = null)} />

<style>
  .library { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .top0 { position: relative; z-index: 3; background: var(--bg); padding-bottom: .5rem; }
  .lit .top0 { background: linear-gradient(color-mix(in srgb, var(--bg-sunken) 80%, transparent), transparent); }
  .top0 > p, .on { margin: .3rem 16px 0; }
  .top0 > :global(.status) { display: block; margin: 0 16px; }
  .top0 > :global(.status .note) { padding-top: .5rem; }
  .bar { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; padding: .7rem 16px 0; }
  .group { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
  .end { margin-left: auto; justify-content: flex-end; }
  .bar h1 { flex: none; width: 10.6rem; }
  .bar :global(button:not(.bare, .icon, .seg *)), .popper > :global(button) { padding-inline: .75rem; }
  .bar > input { flex: 1 1 6rem; max-width: 26rem; min-width: 0; }
  .bar > input:focus { border-color: var(--highlight); outline: none; }
  .warnb { color: var(--warn); }
  .views button { width: 2.4rem; padding: 0; }
  .views svg { width: 16px; height: 16px; fill: currentColor; }
  .popper { position: relative; }
  .pop { position: absolute; z-index: 10; top: calc(100% + 4px); left: 0; width: 17rem; padding: .8rem; display: grid; gap: .55rem; background: var(--bg-raised); border: 1px solid var(--line-3); box-shadow: 0 8px 24px rgb(0 0 0 / .6); }
  .pop.wide { width: min(26rem, 90vw); }
  .right .pop { left: auto; right: 0; }
  .pop label { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); align-items: center; color: var(--tx-mut); font-size: .9rem; }
  .pop label.check { display: flex; gap: .5rem; color: var(--tx); }
  .src { display: flex; align-items: center; gap: .6rem; }
  .src .mono { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .on { display: flex; flex-wrap: wrap; gap: .4rem; }
  .pick { display: inline-flex; align-items: center; height: 1.8rem; padding-left: .55rem; font-size: .85rem; background: var(--bg-card); border: 1px solid var(--line-2); color: var(--tx-hi); }
  .pick button { height: 100%; padding: 0 .5rem; margin-left: .3rem; border: 0; background: none; color: var(--tx-mut); }
  .pick button:hover { color: var(--bad); }
  .scroll { flex: 1; min-height: 12rem; overflow-y: auto; overflow-x: hidden; padding: 0 16px 16px; }
  .lhead { display: flow-root; }
  h2 { font-size: 1.05rem; font-weight: 500; color: var(--tx-hi); margin: .6rem 0 .5rem; }
  .row { display: flex; gap: 14px; overflow-x: auto; padding-bottom: 10px; margin-bottom: .3rem; scrollbar-width: thin; }
  .wall .row { gap: 4px; }
  .rcell { flex: none; }
  .hero { position: relative; margin: 0 -16px .6rem; padding: 0 16px 1.6rem; min-height: clamp(17rem, 42vh, 26rem); display: flex; align-items: flex-end; overflow: hidden; }
  .hero .frame { position: absolute; inset: 0 0 0 30%; overflow: hidden; }
  .hero::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(90deg, var(--bg) 30%, color-mix(in srgb, var(--bg) 50%, transparent) 60%, transparent 85%), linear-gradient(transparent 65%, var(--bg)); }
  .said { position: relative; z-index: 1; max-width: 100%; }
  .said h3 { font-size: clamp(1.6rem, 3vw, 2.5rem); line-height: 1.1; font-weight: 500; color: var(--tx-hi); max-width: 22em; }
  .said p { margin: .4rem 0 .9rem; }
  .go { min-height: 2.8rem; padding: 0 1.8rem; font-size: .8rem; }
  .said .go { margin-top: 1rem; }
  .grid { position: relative; }
  .cell { position: absolute; }
  .body { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .sort { display: inline-flex; }
  .sort select { width: 8.8rem; }
  .tabs { display: flex; gap: .2rem; margin: .35rem 16px 0; overflow-x: auto; scrollbar-width: none; }
  .tabs button { flex: none; position: relative; max-width: 16rem; padding: .35rem .7rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tx-mut); }
  .tabs button:first-child { margin-left: -.7rem; }
  .tabs button:hover, .tabs button[aria-pressed=true] { color: var(--tx-hi); }
  .tabs button[aria-pressed=true]::after { content: ''; position: absolute; left: .7rem; right: .7rem; bottom: 0; height: 2px; background: var(--highlight); }
  .tabs button:focus-visible { outline-offset: -2px; }
  .changed { display: inline-block; width: 6px; height: 6px; margin-left: .45rem; vertical-align: .1em; background: var(--highlight); }
  .head { display: flex; align-items: center; gap: 1.1rem; }
  .head > :first-child { margin-right: auto; }
  .quiet { flex: none; padding: .3rem 0; font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); }
  .quiet:hover { color: var(--tx-hi); }
  .all:hover { color: var(--highlight); }
  .docked { padding-bottom: 6rem; }
  .arrange { margin: .6rem 0 1.2rem; border: 1px solid var(--line-2); }
  .line { display: grid; grid-template-columns: 1.2rem 11rem minmax(0, 1fr) auto; align-items: center; gap: 0 .8rem; min-height: 4.2rem; padding: 0 .6rem 0 .9rem; border-bottom: 1px solid var(--line-1); background: var(--bg); }
  .big { grid-template-columns: 1fr auto auto; cursor: pointer; min-height: 3.2rem; padding-right: 1rem; }
  .what { color: var(--tx-hi); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .what small { margin-left: .5rem; color: var(--tx-mut); }
  .grip { color: var(--line-4); cursor: grab; touch-action: none; line-height: 0; padding: 1.2rem 0; }
  .grip:hover { color: var(--tx-hi); }
  .minis { display: flex; gap: 4px; overflow: hidden; }
  .mini { flex: none; position: relative; width: 96px; height: 54px; overflow: hidden; background: var(--bg-sunken); }
  .btns { display: flex; }
  .ends { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; padding: .8rem .9rem; }
  .ends .go { min-height: 2.2rem; padding: 0 1.2rem; }
  .ends .gap { flex: 1; }
  .dock { position: absolute; z-index: 5; left: 0; right: 0; bottom: .9rem; display: grid; justify-items: center; gap: .5rem; padding: 0 1rem; pointer-events: none; container-type: inline-size; }
  .beside .dock { right: min(26rem, 100%); }
  .dock > * { pointer-events: auto; background: var(--bg-raised); border: 1px solid var(--line-3); box-shadow: 0 8px 24px rgb(0 0 0 / .6); }
  .toast { display: flex; align-items: center; gap: 1.2rem; max-width: 100%; padding: .55rem .9rem; color: var(--tx-hi); }
  .toast span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .toast .quiet { color: var(--highlight); }
  .chosen { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: .4rem; max-width: 100%; padding: .5rem .6rem .5rem 1rem; }
  .chosen .go { min-height: 2.2rem; padding: 0 1rem; }
  .many { margin-right: .5rem; color: var(--tx-mut); white-space: nowrap; }
  .many b { color: var(--tx-hi); font-weight: 500; }
  /* no room for one row: the count, Play and Clear have their own */
  @container (max-width: 59rem) {
    .chosen { justify-content: flex-start; padding-left: .6rem; }
    .chosen::before { content: ''; order: 1; flex-basis: 100%; }
    .chosen > :not(.many, .go, .clear), .chosen > :global(.stars) { order: 2; }
    .many { margin: 0 auto 0 .3rem; }
  }
  @media (max-width: 520px) { .sort select { width: 7.8rem; } }
  .rates { padding: 0 .5rem; }
  .name { display: flex; gap: .4rem; padding: .35rem .7rem; }
  .name input { flex: 1; min-width: 0; }
  .name input:focus { border-color: var(--highlight); outline: none; }
  @media (prefers-reduced-motion: no-preference) { .toast, .chosen { animation: rise .14s ease-out; } }
  @keyframes rise { from { opacity: 0; translate: 0 8px; } }
  @media (max-width: 720px) {
    .line:not(.big) { grid-template-columns: 1.2rem minmax(0, 1fr) auto; }
    .minis, .big .n { display: none; }
    .line { min-height: 3.2rem; }
    .beside .dock { right: 0; }
  }
  .none { display: grid; justify-items: center; gap: 1.1rem; padding: 12vh 1rem 3rem; text-align: center; }
  .none .field { width: 576px; aspect-ratio: 16 / 9; background: linear-gradient(90deg, var(--reality), var(--intent), var(--highlight)); mask-size: 100% 100%; -webkit-mask-size: 100% 100%; opacity: .7; }
  @media (max-width: 620px) { .none .field { width: 288px; } }
  .none .empty { max-width: 36rem; font-size: 1.15rem; color: var(--tx); }
  .starts { display: flex; gap: .6rem; }
</style>
