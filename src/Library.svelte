<script>
  // The library: the folders added (the desktop app's scan) and the scenes tagged Paw of a Stash, as a wall of pictures, as
  // shelves or as a list. Above the grid is a home of rows, which a person arranges (Customize). Under the search are the
  // places to go: Home, the lists, the views saved (lib/home.js keeps them), Statistics and Problems. A search or a filter
  // shows only what matches. The grid can be parted into groups and draws only what is on screen (lib/grid.js). Items can be
  // selected; every change to them can be undone.
  import { untrack, tick } from 'svelte';
  import Card, { cardHeight } from './Card.svelte';
  import Line, { LINE, columnsFor } from './Line.svelte';
  import Search from './Search.svelte';
  import Hero from './Hero.svelte';
  import ListHead from './ListHead.svelte';
  import Empty from './Empty.svelte';
  import Info from './Info.svelte';
  import Menu from './Menu.svelte';
  import Stars from './Stars.svelte';
  import Bar from './Bar.svelte';
  import Glyph from './Glyph.svelte';
  import { SIZE, NONE, ROWS, HOME, LAYOUTS, cleanShown, sameShown, layoutOf, rowItems, rowName, rowFilter, loadView, saveView, listNames, orderOf, setOrder, moveKeys } from './lib/home.js';
  import { blocksOf, heightOf, onScreen, atY, yOf } from './lib/grid.js';
  import { named, wordsOf } from './lib/search.js';
  import { loadWatched, problemsOf } from './lib/report.js';
  import { count } from './lib/play.js';
  import { loadLibrary, scanProgress, merged, deckOf, sift, groupsOf, recent, continuing, stashTwin, scans, stashItem, withKnownScripts, askStashScripts, listKey, upward, GROUPS, KINDS, SORTS, WATCHED, MARK, isSeen, resumeAt } from './lib/library.js';
  import { stashClient, loadStash } from './lib/stash.js';
  import { thumbs } from './lib/thumbs.js';

  // active: the library is on screen. libState: per item key {pick, pos, played, plays, fav, seen, stars, lists, marks}, the App's.
  // onopen(item, frame, list, at): list is what plays next, at where it starts (ms), else where it stopped
  // onedit({paths, title, stash}): the editor for a pack (with the Stash scene it is the same video as, for writing its
  // tags back), Make a pack for a video with its scripts (desktop only), or a Stash scene's tags alone (no paths)
  // details: what a card shows (lib/prefs.js CARD); hint(command): its key, for a tooltip
  // onstate({key: state}): the new state of the items that changed, undefined for none; onstash(): the Stash panel
  // tools and notes: the app's own buttons and messages
  let { active, libState, details, hint, onopen, onloaded, onedit, onstate, onstash, tools, notes } = $props();
  const inside = (n) => { const r = n.getBoundingClientRect(); n.style.translate = `${Math.max(8 - r.left, Math.min(0, innerWidth - 8 - r.right))}px ${Math.min(0, innerHeight - 8 - r.bottom)}px`; };

  let folders = $state([]), bare = $state.raw([]); // bare: the videos with no script
  let offline = $state([]);          // folders that could not be read at the last scan; their items are the cache's
  let picking = $state(false);       // the folder picker is open
  let folderItems = $state.raw([]);
  let stashItems = $state.raw([]);
  let loaded = $state(false), scanning = $state(false), progress = $state.raw(null); // progress: lib/library.js scanProgress, once a scan takes long
  let problem = $state('');
  let stashProblem = $state('');
  let stashSet = $state(false);
  // ---- what is shown: f narrows it, s is its layout. On Home the layout is kept as it is; a saved view and a list have their own ----
  const { views: keptViews, home: keptHome, lists: keptLists, ...kept } = loadView();
  let f = $state({ ...NONE }), s = $state({ ...kept });
  let views = $state.raw(keptViews), home = $state.raw(keptHome), orders = $state.raw(keptLists);
  // where one is: '' for Home, 'view:NAME', 'list:NAME', or a page of its own, 'lists', 'stats' or 'problems'
  let tab = $state(''), base = kept; // base: Home's own layout
  const PAGES = ['lists', 'stats', 'problems'], page = $derived(PAGES.includes(tab) ? tab : ''), view = $derived(tab.startsWith('view:') ? tab.slice(5) : ''), list = $derived(tab.startsWith('list:') ? tab.slice(5) : '');
  $effect(() => { const l = { ...s }; if (!tab) base = l; saveView({ ...base, views, home, lists: orders }); });
  const now = $derived(cleanShown({ ...f, ...s }));

  const items = $derived([...folderItems, ...stashItems]);
  const deck = $derived(deckOf(items, libState));
  const words = $derived(wordsOf(f.q)), sort = $derived(s.sort === 'hand' && !f.list ? 'added' : s.sort); // the list's order is a list's alone
  const rows = $derived(sift(deck, { ...now, q: words, sort, order: f.list ? orderOf(orders, f.list) : null }));
  const lists = $derived(listNames(orders, libState));
  const ctx = $derived({ items, state: libState, deck, views, seed: launch, lists: orders });
  // the filters that are on, each with what turns it off
  const on = $derived([
    f.fav && ['Favourites', () => (f.fav = false)], f.watched && [WATCHED[f.watched], () => (f.watched = '')],
    f.stars && [f.stars === 5 ? 'Rated 5' : `Rated ${f.stars} or more`, () => (f.stars = 0)], f.list && f.list !== list && [f.list, () => (f.list = '')],
    f.kind && [KINDS[f.kind], () => (f.kind = '')], f.axis && [f.axis, () => (f.axis = '')],
    ...f.tags.map((t) => [t, () => (f.tags = f.tags.filter((x) => x !== t))]),
    f.artist && [f.artist, () => (f.artist = '')], f.character && [f.character, () => (f.character = '')],
  ].filter(Boolean));
  const plain = $derived(!tab && !now.q && !on.length); // nothing narrows the grid, so the rows above it show
  const hits = $derived(words && active ? named(f.q, { items, deck, lists, f }) : []);
  function show(shown, to = '') {
    const c = cleanShown(shown);
    f = Object.fromEntries(Object.keys(NONE).map((k) => [k, c[k]]));
    s = layoutOf(c);
    goTo(to);
  }
  let tabsEl = $state();
  $effect(() => { tab; tabsEl?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
  function goTo(to) { tab = to; arranging = false; hold = null; gridEl.scrollTop = top = 0; }
  const goHome = () => show({ ...NONE, ...base }), openPage = (p) => show({ ...NONE, ...base }, p);
  const openList = (name) => show({ ...NONE, ...base, list: name, sort: 'hand', rev: false, group: '' }, `list:${name}`);
  // another list picked in the filter is that list; none is Home. What is typed on a page is looked for in the library
  $effect(() => { if (list && f.list !== list) untrack(() => (f.list ? (tab = `list:${f.list}`) : goHome())); });
  $effect(() => { if (page && (f.q || on.length)) untrack(() => (tab = '')); });
  // one name, tag or list by itself, from the info panel or a row's heading
  const only = (filter) => (filter.list ? openList(filter.list) : show({ ...NONE, ...base, ...filter }));
  // another order starts at its top, which is the grid's, not the page's
  const reorder = () => { hold = null; if (top > start) gridEl.scrollTop = start; };
  function sortBy(sort) { s.sort = sort; s.rev = false; if (sort === 'random') s.seed = Math.floor(Math.random() * 2 ** 31); reorder(); }

  // ---- the saved views ----
  const savable = $derived((now.q || on.length || (!list && (sort !== 'added' || s.rev || s.group))) && !views.some((v) => sameShown(v, now)));
  const viewNow = $derived(view && views.find((v) => v.name === view)), changed = $derived(!!viewNow && !sameShown(viewNow, now));
  /** Keeps what is given of {views, home, orders}, with an undo that also calls `also`. */
  function keep(next, text, also) {
    const was = { views, home, orders }, put = (x) => { views = x.views ?? views; home = x.home ?? home; orders = x.orders ?? orders; };
    put(next);
    if (text) did(text, () => { put(was); also?.(); });
  }
  const rowsBecome = (fn) => Object.fromEntries(Object.entries(home).map(([k, x]) => [k, { ...x, rows: fn(x.rows) }]));
  const renamed = (a, b) => rowsBecome((r) => r.map((id) => (id === a ? b : id))), without = (a) => rowsBecome((r) => r.filter((id) => id !== a));
  function saveAs(name) {
    keep({ views: views.some((v) => v.name === name) ? views.map((v) => (v.name === name ? { name, ...now } : v)) : [...views, { name, ...now }] });
    tab = `view:${name}`;
  }
  function updateView(name) { keep({ views: views.map((v) => (v.name === name ? { name, ...now } : v)) }, `View ${name}: updated`); tab = `view:${name}`; }
  function renameView(old, name) {
    keep({ views: views.map((v) => (v.name === old ? { ...v, name } : v)), home: renamed(`view:${old}`, `view:${name}`) }, `View ${old}: renamed ${name}`, () => { if (view === name) tab = `view:${old}`; });
    if (view === old) tab = `view:${name}`;
  }
  function removeView(name) {
    keep({ views: views.filter((v) => v.name !== name), home: without(`view:${name}`) }, `View ${name}: deleted`);
    if (view === name) goHome();
  }

  // ---- the lists: what is in one is kept with the items, its name and order with the views ----
  const inList = (name) => sift(deck, { list: name, sort: 'hand', order: orderOf(orders, name) });
  /** Every item's state that has the list, those not in the library now too, with its `lists` through fn; and the way back. */
  function relist(name, fn) {
    const was = Object.entries(libState).filter(([, st]) => st?.lists?.includes(name));
    onstate(Object.fromEntries(was.map(([k, st]) => { const l = fn(st.lists); return [k, patched(k, { lists: l.length ? l : undefined })]; })));
    return () => onstate(Object.fromEntries(was.map(([k, st]) => [k, patched(k, { lists: st.lists })])));
  }
  function newList(name) { keep({ orders: setOrder(orders, name, []) }, `List ${name}: made`, () => { if (list === name) openPage('lists'); }); openList(name); }
  function renameList(old, name) {
    const back = relist(old, (l) => l.map((x) => (x === old ? name : x))), here = list === old;
    if (here) { f.list = name; tab = `list:${name}`; }
    keep({ orders: [...orders.filter((l) => l.name !== old), { name, keys: orders.find((l) => l.name === old)?.keys ?? [] }], home: renamed(`list:${old}`, `list:${name}`), views: views.map((v) => (v.list === old ? { ...v, list: name } : v)) },
      `List ${old}: renamed ${name}`, () => { back(); if (list === name) { f.list = old; tab = `list:${old}`; } });
  }
  function removeList(name) {
    const back = relist(name, (l) => l.filter((x) => x !== name));
    if (list === name) openPage('lists');
    keep({ orders: orders.filter((l) => l.name !== name), home: without(`list:${name}`) }, `List ${name}: deleted`, back);
  }

  // ---- home: the rows above the grid ----
  const launch = 1 + Math.floor(Math.random() * 2 ** 31); // the random pick is another one at each launch
  const here = $derived(home[s.view]);
  const going = $derived(plain && here.hero ? continuing(items, libState, 1)[0] : null);
  const hero = $derived(plain && here.hero && !arranging ? going ?? rowItems('new', ctx)[0] ?? rows[0]?.item ?? null : null);
  const homeRows = $derived(plain ? here.rows.map((id) => ({ id, items: rowItems(id, ctx, id === 'continue' || id === 'new' ? hero : null) })) : []);
  let arranging = $state(false);
  const spare = $derived(!arranging ? [] : [['Rows', Object.keys(ROWS)], ['Views', views.map((v) => `view:${v.name}`)], ['Lists', lists.map((l) => `list:${l}`)]].map(([n, ids]) => [n, ids.filter((id) => !here.rows.includes(id))]).filter(([, ids]) => ids.length));
  const arrange = (patch) => { home = { ...home, [s.view]: { ...here, ...patch } }; };
  function customize() { arranging = true; toast = null; hold = null; gridEl.scrollTop = 0; }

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
  const ICONS = { wall: 'M1 2h6v5H1zM9 2h6v5H9zM1 9h6v5H1zM9 9h6v5H9z', shelves: 'M1 2h14v6H1zM1 10h4v4H1zM6 10h4v4H6zM11 10h4v4h-4z', list: 'M1 2h3v2H1zM6 2h9v2H6zM1 7h3v2H1zM6 7h9v2H6zM1 12h3v2H1zM6 12h9v2H6z' };
  const all = (list, is) => list.length > 0 && list.every((i) => is(libState[i.key]));
  const rate = (list, n) => change(list, { stars: n || undefined }, n ? `rated ${n}` : 'rating cleared');
  const favour = (list) => { const off = all(list, (st) => st?.fav); change(list, { fav: off ? undefined : true }, off ? 'removed from favourites' : 'added to favourites'); };
  // at the end of the list, unless it is in there
  const enlist = (list, name) => {
    const put = list.filter((i) => !libState[i.key]?.lists?.includes(name)).map((i) => i.key), kept = inList(name).map((r) => r.item.key);
    orders = setOrder(orders, name, [...new Set([...kept, ...put])]);
    change(list, (st) => ({ lists: [...(st.lists ?? []).filter((l) => l !== name), name] }), `added to ${name}`);
  };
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
    if (held) return;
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
  // a name typed: what it does, by the menu's kind
  const NAMED = {
    save: (name) => saveAs(name), rename: (name, m) => name !== m.view && renameView(m.view, name),
    'new-list': (name) => newList(name), 'rename-list': (name, m) => name !== m.list && renameList(m.list, name),
    lists: (name, m) => enlist(m.items, known(name, lists)),
  };
  function submit(e) {
    e.preventDefault();
    const name = typed.trim(), m = menu;
    if (!name) return;
    menu = null;
    NAMED[m.kind](name, m);
  }
  const taken = $derived(!menu || !typed.trim() ? '' : menu.kind === 'rename' ? views.some((v) => v.name !== menu.view && v.name === typed.trim()) && 'view'
    : /-list$/.test(menu.kind) && lists.some((l) => l !== menu.list && l.toLowerCase() === typed.trim().toLowerCase()) && 'list');

  // ---- the info panel, for the item of this key ----
  let info = $state('');
  const about = $derived(info ? deck.find((r) => r.item.key === info) ?? null : null);

  let pop = $state(''); // the open popover: 'filter' or 'sources'
  const problems = $derived(tab === 'problems' ? problemsOf(deck, { offline, bare }) : []);
  // what stops an item from playing right, for the number on the tab; the page also lists what may be meant to be so
  const wrong = $derived(offline.length + deck.filter((r) => r.item.kind !== 'stash' && (r.card.error || r.card.match === null)).length);

  // ---- loading: at launch, when the window gets focus back, when the library comes back on screen ----
  let again = false, told = false;
  async function refresh() {
    if (scanning) { again = true; return; }
    scanning = true;
    // a scan that takes long says how far it is; the first one from the start
    let ask, tell = async () => { progress = await scanProgress().catch(() => null); ask = setTimeout(tell, 250); };
    ask = setTimeout(tell, loaded ? 800 : 150);
    try {
      const lib = await loadLibrary();
      folders = lib.folders;
      offline = lib.offline ?? [];
      bare = lib.bare ?? [];
      folderItems = merged(folderItems, lib.items);
      problem = '';
    } catch (e) { problem = `The library could not be scanned: ${e?.message ?? e}`; }
    clearTimeout(ask);
    tell = () => {};
    progress = null;
    loaded = true;
    await stash();
    scanning = false;
    if (!told) { told = true; onloaded(recent(items, libState)); }
    if (again) { again = false; refresh(); }
  }
  let counts = {}, client = null, clientOf = '';
  async function stash() {
    let set = {};
    try { set = await loadStash(); } catch { /* none kept */ }
    stashSet = !!set.url;
    if (!set.url) { stashItems = []; stashProblem = ''; return; }
    // one client as long as the address and the key stay, so an unchanged scene is the same item
    if (clientOf !== JSON.stringify(set)) { client = stashClient(set); clientOf = JSON.stringify(set); counts = {}; }
    try {
      const scenes = await client.library();
      stashItems = merged(stashItems, scenes.map((s) => stashItem(client, s, counts)));
      stashProblem = '';
      const ask = scenes.map((s) => s.id).filter((id) => !Number.isInteger(counts[id]));
      if (ask.length) {
        Object.assign(counts, await client.has(ask).catch(() => ({})));
        stashItems = merged(stashItems, scenes.map((s) => stashItem(client, s, counts)));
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

  // ---- the grid: rows of cards at least `size` wide filling the width, or lines, in blocks with a heading each when it is
  // parted; only what is on screen is drawn. What is above it scrolls with it; start is how far down the page it begins. ----
  const PAD = 16, HEAD = 52, COLS = 32; // the heading of a group and the one of the list's columns, css px
  let gw = $state(1200), gh = $state(600), top = $state(0), headH = $state(0), barH = $state(0);
  const lines = $derived(s.view === 'list'), mode = $derived(s.view === 'wall' ? 'tile' : 'shelf');
  const gap = $derived(lines ? 0 : s.view === 'wall' ? 4 : 14);
  const inner = $derived(Math.max(0, gw - 2 * PAD));
  const cols = $derived(lines ? 1 : Math.max(1, Math.floor((inner + gap) / (Math.min(s.size, inner) + gap))));
  const cw = $derived(Math.floor((inner - gap * (cols - 1)) / cols));
  const rh = $derived(lines ? LINE : cardHeight(mode, cw) + gap);
  const columns = $derived(columnsFor(inner));
  const rowW = $derived(Math.min(lines ? 220 : cw, 260)); // the cards of a row above the grid
  const start = $derived(headH + (lines ? COLS : 0));
  const blocks = $derived(blocksOf(groupsOf(rows, s.group), cols, rh, HEAD));
  const row0 = $derived(Math.floor((top - start) / rh)); // the row at the top edge: scrolling draws again only when it changes
  const shown = $derived(page ? [] : onScreen(blocks, cols, rh, (row0 - 1) * rh, (row0 + 2) * rh + gh));
  // the card at the top edge stays there when the columns change (the window, the card size) or what is above the grid does.
  // Only a person's own scrolling picks another one, so a window pulled narrow and wide again ends where it began.
  let hold = null, mine = -9; // mine: where this put the page itself, well off 0 when it did not
  function scrolled(e) {
    top = e.currentTarget.scrollTop;
    if (Math.abs(top - mine) <= 1) return;
    mine = -9;
    hold = top > start ? atY(blocks, cols, rh, top - start) : null;
  }
  $effect(() => { cols; rh; start; untrack(() => {
    if (!hold || !gw) return;
    gridEl.scrollTop = start + yOf(blocks, cols, rh, hold);
    mine = top = gridEl.scrollTop;
  }); });
  function toGroup(name) { const b = blocks.find((x) => x.name === name); if (b) gridEl.scrollTop = start + b.y; }

  // ---- a list's own order: its cards are dragged, or moved with Alt and the arrows ----
  const handy = $derived(!!f.list && sort === 'hand' && !s.rev && !s.group);
  let cellsEl = $state(), lift = $state.raw(null), held = false; // lift: {keys, x, y, at (the place a drop puts them), px, py (the mark's)}
  function grab(e, r) {
    if (!handy || e.button || e.pointerType === 'touch' || e.ctrlKey || e.shiftKey) return;
    lift = { keys: sel.has(r.item.key) ? selected.map((i) => i.key) : [r.item.key], x: e.clientX, y: e.clientY, at: -1 };
  }
  function drag(e) {
    if (!lift || (lift.at < 0 && Math.hypot(e.clientX - lift.x, e.clientY - lift.y) < 6)) return;
    const b = cellsEl.getBoundingClientRect(), row = Math.min(Math.max(0, Math.floor((e.clientY - b.top) / rh)), Math.ceil(rows.length / cols) - 1);
    const col = Math.min(cols, Math.max(0, Math.round((e.clientX - b.left) / (cw + gap))));
    const at = Math.min(rows.length, lines ? Math.max(0, Math.round((e.clientY - b.top) / rh)) : row * cols + col);
    lift = { ...lift, at, px: lines ? 0 : (at - row * cols) * (cw + gap) - gap / 2 - 1, py: (lines ? at : row) * rh };
    // near the top or the bottom edge the page goes along
    const g = gridEl.getBoundingClientRect(), by = e.clientY < g.top + 70 ? -14 : e.clientY > g.bottom - 70 ? 14 : 0;
    clearInterval(rolling);
    if (by) rolling = setInterval(() => gridEl.scrollBy(0, by), 16);
  }
  let rolling;
  function drop(put) {
    clearInterval(rolling);
    if (put && lift?.at >= 0) { moveTo(lift.keys, lift.at); held = true; setTimeout(() => (held = false)); } // the press that ends a drag opens nothing
    lift = null;
  }
  /** Puts items of the open list where the one shown at place `at` is. */
  function moveTo(moved, at) {
    const keys = inList(f.list).map((r) => r.item.key), to = rows[at] ? keys.indexOf(rows[at].item.key) : keys.length, next = moveKeys(keys, moved, to);
    if (next.join('\n') !== keys.join('\n')) keep({ orders: setOrder(orders, f.list, next) }, `${f.list}: order changed`);
  }
  function step(key, way) {
    const i = rows.findIndex((r) => r.item.key === key), to = i + (way[0] || way[1] * cols);
    if (i < 0 || to < 0 || to >= rows.length) return;
    moveTo([key], to > i ? to + 1 : to);
    tick().then(() => go(gridEl.querySelector(`[data-testid=grid] [data-key="${CSS.escape(key)}"]`)));
  }

  const heroOf = $derived(hero && deckOf([hero], libState)[0]);

  // ---- the keyboard: the arrows go to the nearest card that way, and the grid scrolls and draws the next row in time ----
  let last = null; // the key of the item opened last, focused again on the way back
  // with the list it is in, so the player can go to the next one
  const open = (item, frame, list = rows.map((r) => r.item), at) => { last = item.key; pop = ''; onopen(item, frame, list, at); };
  const SPOTS = '[data-testid=card], [data-testid=hero-play], [data-testid=list], [data-testid=list-new]'; // what the arrows go to
  const cards = () => [...gridEl.querySelectorAll(SPOTS)];
  const go = (el) => { el?.focus({ preventScroll: true }); el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); };
  $effect(() => { if (active) untrack(() => tick().then(() => last && cards().find((c) => c.dataset.key === last)?.focus({ preventScroll: true }))); });
  const cardAt = (el) => el?.closest?.('[data-testid=card]')?.dataset.key;
  const WAY = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  function arrows(e) {
    const way = WAY[e.key];
    if (!way || e.ctrlKey || e.metaKey) return;
    if (e.altKey) { if (handy && e.target.closest('[data-testid=grid] [data-testid=card]')) { e.preventDefault(); step(cardAt(e.target), way); } return; }
    // from the info panel they go on from its card
    const from = e.target.closest(SPOTS) ?? (e.target.closest('.info') && cards().findLast((c) => c.dataset.key === info));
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
    // past the end of a row of the grid it is the next one's first card
    if (!best && way[0] && from.closest('[data-testid=grid]')) { const all = [...gridEl.querySelectorAll('[data-testid=grid] [data-testid=card]')]; best = all[all.indexOf(from) + way[0]]; }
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
      if (lift) drop(false); else if (menu) menu = null; else if (pop) pop = ''; else if (info) closeInfo(); else if (arranging) arranging = false; else if (sel.size) sel = new Set(); else if (list) { const was = list; openPage('lists'); setTimeout(() => cards().find((c) => c.dataset.name === was)?.focus({ preventScroll: true }), 30); } else if (page) goHome(); else return;
      e.preventDefault();
      return;
    }
    if (menu || e.altKey || e.target.closest?.('input:not([type=checkbox], [type=range]), select, textarea')) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z') undo();
    else if (mod && k === 'a' && !page) sel = new Set(rows.map((r) => r.item.key));
    else if (!mod && (/^[0-5]$/.test(k) || k === 'l')) {
      const key = cardAt(e.target) ?? info, on = selected.length ? selected : items.filter((i) => i.key === key).slice(0, 1);
      if (!on.length) return;
      if (k !== 'l') rate(on, +k);
      else { const r = (document.activeElement === document.body ? gridEl : document.activeElement).getBoundingClientRect(); typed = ''; menu = { kind: 'lists', items: on, x: r.left + 12, y: r.top + 12 }; }
    } else return;
    e.preventDefault();
  }
  // a letter typed anywhere starts a search, but for those that are keys here: L and I on a card, and the app's own
  const TAKEN = $derived(['device', 'search', 'open', 'settings', 'help'].map(hint));
  function typing(e) {
    if (!active || pop || menu || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || !/^[\p{L}\p{N}]$/u.test(e.key) || !items.length || document.querySelector('dialog[open], .device-pane')) return;
    if (e.target.closest?.('input, select, textarea') || TAKEN.includes(` (${e.key.toUpperCase()})`)) return;
    if ((/^[0-5li]$/i.test(e.key)) && (cardAt(e.target) || info || sel.size)) return;
    e.stopPropagation();
    document.querySelector('[data-testid=lib-q]').focus(); // before the browser types the letter, so it goes there
  }
  function shuffle() {
    const list = rows.map((r) => r.item);
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    if (list.length) open(list[0], null, list);
  }

  // a Stash scene's scripts are read for the cards on screen, for their strip, axes and match
  $effect(() => { for (const i of [...shown.flatMap((b) => b.cards.map((r) => r.item)), ...homeRows.flatMap((r) => r.items), ...[hero, about?.item].filter(Boolean)]) if (i.kind === 'stash') askStashScripts(i, gotScripts); });
  let soon;
  function gotScripts() { clearTimeout(soon); soon = setTimeout(() => (stashItems = merged(stashItems, stashItems.map(withKnownScripts))), 200); }
</script>

{#snippet row(r)}
  {@const filter = rowFilter(r.id)}
  <h2>{#if filter || r.id.startsWith('view:')}<button class="bare all" title="Show all of them" onclick={() => (filter ? only(filter) : show(views.find((v) => `view:${v.name}` === r.id), r.id))}>{rowName(r.id)}</button>{:else}{rowName(r.id)}{/if}</h2>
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
  {#if taken}<p class="about">Another {taken} has this name.</p>{/if}
{/snippet}

{#snippet place(id, name, more = '', title = '')}
  <button class="bare" aria-pressed={tab === id || (id === 'lists' && !!list)} {title} onclick={() => (id === '' ? show({ ...NONE, ...(tab ? base : s) }) : openPage(id))} data-testid="tab-{id || 'home'}">{name}{#if more}<b>{more}</b>{/if}</button>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section class="library {s.view}" data-testid="library" onkeydown={(e) => { cardKeys(e); arrows(e); }} class:lit={hero && top < 40}>
  <div class="top0" bind:clientHeight={barH}>
    <div class="bar">
      <h1 class="mark">PawPlayer</h1>
      {#if items.length}<Search bind:f bind:open={() => pop === 'filter', (v) => (pop = v ? 'filter' : '')} {on} ctx={{ items, deck, lists }} hint={hint('search')} ondown={() => go(cards()[0])} />{/if}
      <span class="end">
        <span class="popper">
          <button aria-expanded={pop === 'sources'} class:warnb={offline.length || stashProblem} title="The folders and the Stash the library lists" onclick={() => (pop = pop === 'sources' ? '' : 'sources')} data-testid="lib-sources">Sources</button>
          {#if pop === 'sources'}
            <div class="pop" use:inside data-testid="folders">
              {#each folders as f (f)}
                <div class="src"><span><span class="mono">{f}</span><small>{count(folderItems.filter((i) => i.folder === f).length, 'item')}</small></span><button title="Remove the folder from the library; no file is deleted" onclick={() => removeFolder(f)}>Remove</button></div>
                {#if offline.includes(f)}<p class="warn" data-testid="offline">The folder is offline, so its items are listed as last scanned.</p>{/if}
              {/each}
              {#if scans}<button class="add" title="Its subfolders are scanned too" disabled={picking} onclick={addFolder}>Add folder</button>{/if}
              <button onclick={() => { pop = ''; onstash(); }} data-testid="stash-open">{stashSet ? 'Stash' : 'Connect Stash'}</button>
              {#if stashProblem}<p class="warn">{stashProblem}</p>{/if}
            </div>
          {/if}
        </span>
        <i class="rule"></i>
        {#if active}{@render tools()}{/if}
      </span>
    </div>
    {#if items.length}
      <div class="under">
        <div class="tabs" role="group" aria-label="Places" data-testid="tabs" bind:this={tabsEl} onwheel={(e) => { if (e.deltaY) tabsEl.scrollLeft += e.deltaY; }}>
          {@render place('', 'Home', '', 'The library with nothing narrowed')}
          {@render place('lists', 'Lists', lists.length || '', 'The lists, each in an order of its own')}
          {@render place('stats', 'Statistics', '', 'What was played and what is in the library')}
          {@render place('problems', 'Problems', wrong || '', 'Files that cannot be read, beans for another video, the same video twice')}
          {#if views.length}<i class="rule"></i>{/if}
          {#each views as v (v.name)}<button class="bare" aria-pressed={view === v.name} title={view === v.name && changed ? 'Go back to the view as saved' : 'Show the view'} onclick={() => show(v, `view:${v.name}`)} oncontextmenu={(e) => context(e, 'tab', { view: v.name })} data-testid="tab">{v.name}{#if view === v.name && changed}<span class="changed" aria-label="changed"></span>{/if}</button>{/each}
        </div>
        <span class="controls" class:gone={page}>
          {#if !list}<button class="bare quiet" title="Play the items shown in a random order" disabled={!rows.length} onclick={shuffle} data-testid="lib-shuffle">Shuffle</button>{/if}
          <select title="Part the grid into groups" aria-label="Groups" value={s.group} onchange={(e) => { s.group = e.currentTarget.value; reorder(); }} data-testid="lib-group">{#each Object.entries(GROUPS) as [k, name]}<option value={k}>{name}</option>{/each}</select>
          <span class="sort"><select title="Sort order" aria-label="Sort order" value={sort} onchange={(e) => sortBy(e.currentTarget.value)} data-testid="lib-sort">{#each Object.entries(SORTS) as [k, name]}{#if k !== 'hand' || f.list}<option value={k}>{name}</option>{/if}{/each}</select>
          {#if sort === 'random'}<button class="icon" title="Draw another random order" aria-label="Draw another random order" onclick={() => sortBy('random')} data-testid="lib-rev"><Glyph name="dice" /></button>
          {:else}<button class="icon" title="Reverse the order" aria-label="Reverse the order" onclick={() => { s.rev = !s.rev; reorder(); }} data-testid="lib-rev" data-up={upward(sort) !== s.rev}><Glyph name={upward(sort) !== s.rev ? 'up' : 'down'} /></button>{/if}</span>
          {#if !lines}<Bar bind:value={s.size} min={SIZE.min} max={SIZE.max} step={10} w={80} title="Card size" aria-label="Card size" data-testid="lib-size" />{/if}
          <span class="views seg" role="group" aria-label="Layout">
            {#each Object.entries(LAYOUTS) as [k, name] (k)}<button aria-pressed={s.view === k} title={name} aria-label={name} onclick={() => (s.view = k)} data-testid="view-{k}"><svg viewBox="0 0 16 16"><path d={ICONS[k]} /></svg></button>{/each}
          </span>
        </span>
      </div>
    {/if}
    {#if active}{@render notes()}{/if}
    {#if problem}<p class="bad">{problem}</p>{/if}
  </div>

  <div class="body" class:beside={about}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scroll" class:docked={selected.length} oncontextmenu={(e) => !e.target.closest('input, select') && items.length && !page && context(e, 'space')} onfocusin={(e) => { const k = info && cardAt(e.target); if (k) info = k; }} style:margin-top="{hero ? -barH : 0}px" bind:this={gridEl} bind:clientWidth={gw} bind:clientHeight={gh} onscroll={scrolled}>
    {#if !items.length}
      <Empty {loaded} {folders} {stashSet} {progress} {picking} onadd={addFolder} {onstash} onsources={() => (pop = 'sources')} />
    {:else if page === 'lists'}
      <h2 class="big">Lists</h2>
      {#await import('./Lists.svelte') then { default: Lists }}<Lists lists={lists.map((name) => ({ name, rows: inList(name) }))} onopen={openList} onplay={(l) => open(l[0].item, null, l.map((r) => r.item))} onmenu={(e, name) => context(e, 'list', { list: name })} onnew={(e) => under(e, 'new-list')} />{/await}
    {:else if page === 'stats'}
      {#await import('./Stats.svelte') then { default: Stats }}<Stats {deck} watched={loadWatched()} oninfo={(i) => (info = i.key)} onfilter={only} />{/await}
    {:else if page === 'problems'}
      {#await import('./Problems.svelte') then { default: Problems }}<Problems list={problems} {scanning} fixes={editable} oninfo={(i) => (info = i.key)} onfix={edit} onfolder={removeFolder} onscan={refresh} />{/await}
    {/if}
    <div class="lhead" class:gone={page || !items.length} bind:clientHeight={headH}>
      {#if hero}
        <Hero item={hero} st={heroOf.st} card={heroOf.card} w={inner} room={barH} onplay={(frame, at) => open(hero, frame, undefined, at)} onpick={(name) => change([hero], { pick: name }, 'another script picked')} oninfo={() => (info = hero.key)} onmenu={(e) => cardMenu(e, hero)} />
      {/if}
      {#if f.list}
        <ListHead name={f.list} {rows} sorted={handy} onplay={() => open(rows[0].item)} onshuffle={shuffle} onmenu={(e) => under(e, 'list', { list: f.list })} onorder={() => sortBy('hand')} />
      {/if}
      {#if arranging && plain}
        {#await import('./Arrange.svelte') then { default: Arrange }}<Arrange {here} rows={homeRows} {spare} layout={{ wall: 'the wall', shelves: 'the shelves', list: 'the list' }[s.view]} onchange={arrange} onreset={() => (home = { ...home, [s.view]: HOME[s.view] })} ondone={() => (arranging = false)} />{/await}
      {:else}
        {#each homeRows as r (r.id)}{#if r.items.length}{@render row(r)}{/if}{/each}
      {/if}
      {#if items.length && !(list && !words && !on.length)}<h2 class="head"><span class="found" data-testid="lib-count">{view || (plain ? 'All' : 'Found')} <span class="num dim">{rows.length}</span></span>
        {#if hits.length}<span class="hits">Only {#each hits as h (h.key + h.name)}<button class="bare" title="Show only the items with this {h.key}" onclick={() => Object.assign(f, h.set, { q: '' })} data-testid="lib-hit"><small>{h.key}</small> {h.name} <span class="num">{h.n}</span></button>{/each}</span>{/if}
        {#if progress?.of}<span class="num dim" role="status" data-testid="scan-more">Reading {progress.read} of {progress.of}</span>{/if}
        <span class="acts">
        {#if viewNow}{#if changed}<button class="bare quiet" title="Keep what is shown now in this view" onclick={() => updateView(view)} data-testid="view-update">Update view</button>{/if}<button class="bare quiet" aria-haspopup="menu" title="Rename or delete the view" onclick={(e) => under(e, 'tab', { view })} data-testid="view-edit">Edit view</button>{/if}
        {#if savable}<button class="bare quiet" title="Keep this search, its filters, sort and layout as a tab" onclick={(e) => under(e, 'save', { name: [words, ...on.map((o) => o[0])].filter(Boolean).join(', ').slice(0, 60) || (s.group ? GROUPS[s.group] : SORTS[sort]) })} data-testid="save-view">Save view</button>{/if}
        {#if plain && !arranging}<button class="bare quiet" title="Choose the rows above the grid and their order" onclick={customize} data-testid="customize">Customize</button>{/if}</span></h2>{/if}
      {#if items.length && !rows.length && !(list && !words && !on.length)}
        <div class="nothing"><p>Nothing matches{words ? ` “${words}”` : ''}{on.length ? ` with ${on.map((o) => o[0]).join(', ')}` : ''}.</p><button onclick={() => { f = { ...NONE, list: f.list }; }} data-testid="lib-reset">Clear the search and the filters</button></div>
      {/if}
    </div>
    {#if !page && rows.length}
    {#if lines}<div class="cols" style:grid-template-columns={columns.grid} style:height="{COLS}px" data-testid="columns"><span></span>{#each columns.c as c (c.id)}{#if c.sort}<button class="bare" class:num={c.num} aria-pressed={sort === c.sort} title={sort === c.sort ? 'Reverse the order' : `Sort by ${SORTS[c.sort].toLowerCase()}`} onclick={() => { if (sort === c.sort) { s.rev = !s.rev; reorder(); } else sortBy(c.sort); }} data-testid="col-{c.id}">{c.name}{#if sort === c.sort}<Glyph name={upward(sort) !== s.rev ? 'up' : 'down'} size={9} />{/if}</button>{:else}<span>{c.name}</span>{/if}{/each}</div>{/if}
    <div class="grid" class:handy class:dragged={lift?.at >= 0} style:height="{heightOf(blocks)}px" bind:this={cellsEl} data-testid="grid" role="presentation" ondragstart={(e) => e.preventDefault()}>
      {#each shown as b (b.block.name)}
        <div class="block" style:top="{b.block.y}px" style:height="{b.block.h}px">
          {#if b.block.name}<h3 class="gh" style:height="{HEAD}px" style:top="{lines ? COLS : 0}px" data-testid="group"><select class="jump" aria-label="Go to a group" title="Go to another group" value={b.block.name} onchange={(e) => { const to = e.currentTarget.value; e.currentTarget.value = b.block.name; toGroup(to); }}>{#each blocks as x (x.name)}<option>{x.name}</option>{/each}</select><span class="num dim">{b.block.rows.length}</span></h3>{/if}
          {#each b.cards as r, i (listKey(r.item))}
            {@const n = b.first + i}
            <div class="cell" class:lifted={lift?.at >= 0 && lift.keys.includes(r.item.key)} style:width={lines ? '100%' : null} style:left="{(n % cols) * (cw + gap)}px" style:top="{b.block.head + Math.floor(n / cols) * rh}px" role="presentation" onpointerdown={(e) => grab(e, r)} oncontextmenu={(e) => cardMenu(e, r.item)}>
              {#if lines}<Line item={r.item} card={r.card} st={r.st} cols={columns} {words} selected={sel.has(r.item.key)} onopen={(i, frame, e) => pressed(e, i, frame, rows.map((x) => x.item))} />
              {:else}<Card item={r.item} card={r.card} w={cw} {mode} {words} selected={sel.has(r.item.key)} {details} onopen={(i, frame, e) => pressed(e, i, frame, rows.map((x) => x.item))} />{/if}
            </div>
          {/each}
        </div>
      {/each}
      {#if lift?.at >= 0}<i class="mark0" style:left="{lift.px}px" style:top="{lift.py}px" style:width={lines ? '100%' : '3px'} style:height={lines ? '3px' : `${rh - gap}px`} data-testid="drop-mark"></i>{/if}
    </div>
    {/if}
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
        {#if f.list && all(on, (x) => x?.lists?.includes(f.list))}<button class="bare item" role="menuitem" onclick={done(() => unlist(on, f.list))} data-testid="menu-unlist"><span>Remove from {f.list}</span></button>{/if}
        <hr />
        {#if one && canEdit(one)}<button class="bare item" role="menuitem" onclick={done(() => edit(one))} data-testid={one.kind === 'stash' ? 'menu-tags' : 'menu-edit'}><span>{one.kind === 'stash' ? 'Edit tags…' : one.kind === 'pack' ? 'Edit pack…' : 'Make a pack…'}</span></button>{/if}
        {#if one}<button class="bare item" role="menuitem" onclick={done(() => flip(one.key))} data-testid="menu-select"><span>Select</span><span class="key">Ctrl+click</span></button>
        {:else}<button class="bare item" role="menuitem" onclick={done(() => (sel = new Set()))}><span>Clear the selection</span><span class="key">Esc</span></button>{/if}
      {:else if menu.kind === 'lists'}
        <p class="about">{menu.items.length === 1 ? menu.items[0].title : `${menu.items.length} items`}</p>
        {@render listLines(menu.items)}
        {@render nameForm('New list', 'Add')}
      {:else if menu.kind === 'list'}
        {@const name = menu.list}
        {#if list !== name}<button class="bare item" role="menuitem" onclick={done(() => openList(name))}><span>Open</span></button>{/if}
        <button class="bare item" role="menuitem" onclick={() => { typed = name; menu = { ...menu, kind: 'rename-list' }; }} data-testid="list-rename"><span>Rename…</span></button>
        <button class="bare item" role="menuitem" title="The items stay in the library" onclick={done(() => removeList(name))} data-testid="list-delete"><span>Delete</span></button>
      {:else if menu.kind === 'tab'}
        {@const v = menu.view}
        <button class="bare item" role="menuitem" disabled={sameShown(views.find((x) => x.name === v), now)} title="Keep the search, filters, sort and layout shown now in this view" onclick={done(() => updateView(v))} data-testid="tab-update"><span>Update to what is shown</span></button>
        <button class="bare item" role="menuitem" onclick={() => { typed = v; menu = { ...menu, kind: 'rename' }; }} data-testid="tab-rename"><span>Rename…</span></button>
        <button class="bare item" role="menuitem" onclick={done(() => removeView(v))} data-testid="tab-delete"><span>Delete</span></button>
      {:else if menu.kind === 'space'}
        {#if plain && !arranging}<button class="bare item" role="menuitem" onclick={done(customize)} data-testid="space-customize"><span>Customize</span></button>{/if}
        <button class="bare item" role="menuitem" disabled={!rows.length} onclick={done(() => (sel = new Set(rows.map((r) => r.item.key))))}><span>Select all</span><span class="key">Ctrl+A</span></button>
        <button class="bare item" role="menuitem" disabled={!undos.length} onclick={done(undo)}><span>Undo</span><span class="key">Ctrl+Z</span></button>
      {:else}
        {@render nameForm('Name', menu.kind === 'new-list' ? 'Make' : menu.kind !== 'save' ? 'Rename' : views.some((v) => v.name === typed.trim()) ? 'Replace' : 'Save')}
      {/if}
    </Menu>
  {/key}{/if}
</section>

<svelte:window onfocus={() => active && refresh()}
  onpointerdown={(e) => { if (menu && !e.target.closest?.('.menu')) menu = null; if (pop && !e.target.closest?.('.popper')) pop = ''; }}
  onpointermove={drag} onpointerup={() => drop(true)} onpointercancel={() => drop(false)}
  onkeydowncapture={typing} onkeydown={keys} onblur={() => { menu = null; drop(false); }} />

<style>
  .library { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .top0 { position: relative; z-index: 3; background: var(--bg); padding-bottom: .3rem; }
  .lit .top0 { background: linear-gradient(color-mix(in srgb, var(--bg-sunken) 86%, transparent), color-mix(in srgb, var(--bg-sunken) 68%, transparent) 78%, transparent); }
  .top0 > p { margin: .3rem 16px 0; }
  .top0 > :global(.status) { display: block; margin: 0 16px; }
  .top0 > :global(.status .note) { padding-top: .5rem; }
  .bar { display: flex; gap: .6rem 1.4rem; align-items: center; padding: .7rem 16px 0; }
  .bar h1 { flex: none; }
  .bar > :global(.search) { flex: 1 1 20rem; max-width: 54rem; }
  .end { display: flex; align-items: center; gap: .4rem; margin-left: auto; }
  .end :global(button:not(.bare)) { padding-inline: .7rem; }
  .end :global(button:not(.bare, .live, .stop, [aria-expanded=true], [aria-pressed=true], :active)) { background: none; }
  .rule { flex: none; width: 1px; height: 1.2rem; margin: 0 .5rem; background: var(--line-3); }
  .warnb { color: var(--warn); }
  .popper { position: relative; }
  .pop { position: absolute; z-index: 10; top: calc(100% + 4px); right: 0; width: min(28rem, calc(100vw - 16px)); padding: .8rem; display: grid; gap: .55rem; background: var(--bg-raised); border: 1px solid var(--line-3); box-shadow: 0 8px 24px rgb(0 0 0 / .6); }
  .src { display: flex; align-items: center; gap: .6rem; }
  .src > span { flex: 1; min-width: 0; overflow-wrap: anywhere; color: var(--tx-hi); }
  .src small { display: block; color: var(--tx-mut); }
  /* where to go, and at the right how it is laid out: quiet beside the search */
  .under { display: flex; align-items: center; gap: .3rem 1.6rem; margin: .45rem 16px 0; }
  .tabs { flex: 1 1 auto; display: flex; align-items: center; min-width: 0; margin-left: -.7rem; overflow-x: auto; scrollbar-width: none; }
  .tabs button { flex: none; position: relative; max-width: 16rem; padding: .45rem .7rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tx-mut); }
  .tabs button:hover, .tabs button[aria-pressed=true] { color: var(--tx-hi); }
  .tabs button[aria-pressed=true]::after { content: ''; position: absolute; left: .7rem; right: .7rem; bottom: 0; height: 2px; background: var(--highlight); }
  .tabs button:focus-visible { outline-offset: -2px; }
  .tabs b { margin-left: .4rem; font: 400 .75em var(--mono); color: var(--tx-mut); }
  .tabs [data-testid=tab-problems] b { color: var(--warn); }
  .changed { display: inline-block; width: 6px; height: 6px; margin-left: .45rem; vertical-align: .1em; background: var(--highlight); }
  .controls { flex: none; display: flex; align-items: center; gap: .3rem 1rem; }
  .controls.gone { visibility: hidden; }
  .controls select { font: 500 .72rem/1 var(--mono); letter-spacing: .02em; field-sizing: content; min-height: 2rem; padding: 0 1.4rem 0 .4rem; background-color: transparent; border-color: transparent; background-position: calc(100% - .3rem) 50%; }
  .controls select:hover { border-color: var(--reality); }
  .sort { display: inline-flex; align-items: center; }
  .sort .icon:not(.bare) { width: 1.8rem; min-height: 2rem; }
  .views button:not(.bare) { width: 2.2rem; min-height: 2rem; padding: 0; }
  .views svg { width: 16px; height: 16px; fill: currentColor; }
  .scroll { flex: 1; min-height: 12rem; overflow-y: auto; overflow-x: hidden; overflow-anchor: none; padding: 0 16px 16px; }
  .lhead { display: flow-root; }
  .lhead.gone { display: none; }
  h2 { font-size: 1.05rem; font-weight: 500; color: var(--tx-hi); margin: .6rem 0 .5rem; }
  .big { margin: 1rem 0 1.2rem; font-size: clamp(1.7rem, 3.6vw, 3rem); line-height: 1.08; letter-spacing: -.01em; }
  .row { display: flex; gap: 14px; overflow-x: auto; margin-bottom: .3rem; }
  .row::-webkit-scrollbar-thumb { background-color: transparent; } /* a row's own bar shows while it is pointed at */
  .row:hover::-webkit-scrollbar-thumb, .row:focus-within::-webkit-scrollbar-thumb { background-color: var(--line-4); }
  .wall .row { gap: 4px; }
  .rcell { flex: none; }
  .grid { position: relative; }
  .block { position: absolute; left: 0; right: 0; }
  .cell { position: absolute; }
  /* the heading of a group stays at the top while its cards pass under it */
  .gh { position: sticky; z-index: 2; display: flex; align-items: center; gap: .3rem; margin: 0 -16px; padding: 0 16px; font-size: 1.25rem; font-weight: 500; color: var(--tx-hi); background: var(--bg); }
  .jump { field-sizing: content; max-width: 80%; min-height: 2.2rem; padding: 0 1.6rem 0 0; font-size: inherit; background-color: transparent; border: 0; background-position: calc(100% - .4rem) 50%; }
  .cols { position: sticky; z-index: 3; top: 0; display: grid; align-items: center; gap: 0 1rem; margin: 0 -16px; padding: 0 calc(16px + .6rem) 0 16px; background: var(--bg); border-bottom: 1px solid var(--line-3); font: 500 .7rem/1 var(--mono); letter-spacing: .02em; text-transform: uppercase; color: var(--tx-mut); }
  .cols button { display: flex; align-items: center; gap: .35rem; height: 100%; font: inherit; letter-spacing: inherit; text-transform: inherit; }
  .cols .num { justify-content: flex-end; }
  .cols button:hover, .cols button[aria-pressed=true] { color: var(--tx-hi); }
  .handy .cell { cursor: grab; }
  .handy :global(.cell button) { cursor: inherit; }
  .dragged .cell { pointer-events: none; }
  .lifted { opacity: .3; }
  .mark0 { position: absolute; z-index: 2; background: var(--highlight); pointer-events: none; }
  .body { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .head { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem 1.1rem; min-height: 1.8rem; }
  .found { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hits { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; color: var(--tx-mut); font-size: .9rem; font-weight: 400; }
  .hits button { padding: .15rem .55rem; background: var(--bg-card); box-shadow: inset 0 0 0 1px var(--line-2); color: var(--tx-hi); }
  .hits button:hover { box-shadow: inset 0 0 0 1px var(--reality); }
  .hits small { color: var(--tx-mut); }
  .head .acts { display: flex; gap: 1.1rem; margin-left: auto; }
  .quiet { flex: none; padding: .3rem 0; font: 500 .72rem/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--tx-mut); }
  .quiet:not(:disabled):hover { color: var(--tx-hi); }
  .all:hover { color: var(--highlight); }
  .nothing { display: grid; justify-items: start; gap: 1rem; padding: 8vh 0; font-size: 1.3rem; color: var(--tx-hi); overflow-wrap: anywhere; }
  .docked { padding-bottom: 6rem; }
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
  .rates { padding: 0 .5rem; }
  .name { display: flex; gap: .4rem; padding: .35rem .7rem; }
  .name input { flex: 1; min-width: 0; }
  .name input:focus { border-color: var(--highlight); outline: none; }
  @media (prefers-reduced-motion: no-preference) { .toast, .chosen { animation: rise .14s ease-out; } }
  @keyframes rise { from { opacity: 0; translate: 0 8px; } }
  @media (max-width: 1100px) { .under { flex-wrap: wrap; } .controls.gone { display: none; } .tabs { flex-basis: 100%; } .controls { flex: 1 1 100%; min-width: 0; } .controls :is(.sort, select) { min-width: 0; } .controls .views { margin-left: auto; } }
  @media (max-width: 900px) { .bar { flex-wrap: wrap; } .bar > :global(.search) { order: 1; flex-basis: 100%; max-width: none; } }
  @media (max-width: 560px) { .bar h1 { display: none; } .bar .end { width: 100%; justify-content: space-between; } .end .rule { display: none; } .end :global(button:not(.bare)) { padding-inline: .5rem; } .controls :global(.bar) { display: none; } .controls { gap: .3rem .5rem; } }
  @media (min-width: 1100px) { .beside .scroll { margin-right: 26rem; } } /* beside the cards where there is room, else over them */
  @media (max-width: 720px) { .beside .dock { right: 0; } }
</style>
