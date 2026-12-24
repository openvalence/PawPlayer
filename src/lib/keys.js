// keys.js -- the player's commands and the key each one has. A key's name is Ctrl+ for Ctrl or Cmd, Shift+ for Shift on a
// key that is not a character, then KeyboardEvent.key (a letter in lower case). Settings gives a command another key;
// Esc, Shift+Esc and Pause are fixed, so leaving and stop all always work.
/** id: [what it does, its key at first]. In the order Settings lists them. */
export const COMMANDS = {
  play: ['Play or pause', ' '],
  back: ['Seek back', 'ArrowLeft'],
  fwd: ['Seek forward', 'ArrowRight'],
  back1: ['Seek back 1 s', 'Shift+ArrowLeft'],
  fwd1: ['Seek forward 1 s', 'Shift+ArrowRight'],
  frameBack: ['Previous frame, while paused', ','],
  frame: ['Next frame, while paused', '.'],
  slower: ['Slower', '<'],
  faster: ['Faster', '>'],
  loop: ['A-B loop: set A, set B, clear', 'l'],
  prev: ['Previous item', 'p'],
  next: ['Next item', 'n'],
  script: ['Next script', 'b'],
  skip: ['Skip to the next move', 'k'],
  peak: ['Go to the next fast part', 'x'],
  chapter: ['Next chapter', 'PageDown'],
  chapterBack: ['Start of the chapter, or the one before', 'PageUp'],
  mark: ['Mark this moment, or remove the mark', 'h'],
  moment: ['Go to the next marked moment', 'j'],
  ahead: ['Motion ahead: always, or with the controls', 'g'],
  seen: ['Watched or not watched', 'w'],
  subs: ['Subtitles on or off', 'v'],
  subsEarlier: ['Subtitles 100 ms earlier', '{'],
  subsLater: ['Subtitles 100 ms later', '}'],
  zoomIn: ['Zoom in', 'Ctrl+='],
  zoomOut: ['Zoom out', 'Ctrl+-'],
  zoomOff: ['Reset the zoom', 'Ctrl+0'],
  turn: ['Turn the picture a quarter', 'r'],
  shot: ['Copy this frame', 'c'],
  top: ['Keep the window on top', 't'],
  louder: ['Volume up', 'ArrowUp'],
  quieter: ['Volume down', 'ArrowDown'],
  mute: ['Mute', 'm'],
  full: ['Full screen', 'f'],
  mini: ['Mini player over the library, and back', 's'],
  details: ['Details', 'i'],
  device: ['Device panel', 'd'],
  shorter: ['Shorter strokes on the device', '-'],
  longer: ['Longer strokes on the device', '='],
  softer: ['Less intensity on the device', 'Shift+ArrowDown'],
  harder: ['More intensity on the device', 'Shift+ArrowUp'],
  earlier: ['Device offset 10 ms earlier', '['],
  later: ['Device offset 10 ms later', ']'],
  search: ['Search the library or Stash', '/'],
  open: ['Open file', 'Ctrl+o'],
  settings: ['Settings', 'Ctrl+,'],
  help: ['This list of keys', '?'],
};
/** The commands as the key sheet and Settings group them; one that is in none of these comes under Other. */
const GROUPS = {
  Play: ['play', 'slower', 'faster', 'loop', 'skip', 'peak', 'script', 'prev', 'next', 'seen'],
  Move: ['back', 'fwd', 'back1', 'fwd1', 'frameBack', 'frame', 'chapterBack', 'chapter', 'mark', 'moment'],
  'Picture and sound': ['full', 'zoomIn', 'zoomOut', 'zoomOff', 'turn', 'shot', 'louder', 'quieter', 'mute', 'subs', 'subsEarlier', 'subsLater'],
  Device: ['device', 'softer', 'harder', 'shorter', 'longer', 'earlier', 'later'],
  Window: ['details', 'ahead', 'mini', 'top', 'search', 'open', 'settings', 'help'],
};
export const grouped = () => {
  const named = new Set(Object.values(GROUPS).flat()), rest = Object.keys(COMMANDS).filter((id) => !named.has(id));
  return Object.entries({ ...GROUPS, ...(rest.length && { Other: rest }) });
};
/** Held down, only these repeat; a held toggle acts once. */
export const REPEATS = new Set(['back', 'fwd', 'back1', 'fwd1', 'frameBack', 'frame', 'louder', 'quieter', 'shorter', 'longer', 'softer', 'harder', 'subsEarlier', 'subsLater', 'zoomIn', 'zoomOut']);
const FIXED = new Set(['Escape', 'Shift+Escape', 'Pause', 'Shift+Pause', 'Tab', 'Shift+Tab', 'Enter', 'Shift+Enter']);
const MODIFIER = /^(Shift\+)?(Shift|Control|Alt|AltGraph|Meta|CapsLock|Dead|Process|Unidentified)$/;

export const keyName = (e) => (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.key.length === 1 ? e.key.toLowerCase() : (e.shiftKey ? 'Shift+' : '') + e.key);
const WORDS = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Escape: 'Esc', PageUp: 'PgUp', PageDown: 'PgDn' };
/** A key's name as a person reads it: "Ctrl+O", "Shift+Left", "Space". '' for none. */
export function keyLabel(name) {
  const [, mods, key] = /^((?:Ctrl\+)?(?:Shift\+)?)(.*)$/s.exec(name);
  return mods + (WORDS[key] ?? (key.length === 1 ? key.toUpperCase() : key));
}
/** A label's keys one by one, as caps to draw: "Ctrl+Left" is Ctrl and Left. */
export function keyCaps(label) {
  const [, mods, key] = /^((?:Ctrl\+)?(?:Shift\+)?)(.*)$/s.exec(label);
  return [...mods.split('+').filter(Boolean), key];
}
/** The key of a command: own {id: key} is what Settings changed, '' for none. A key a person gave a command stays with it when a
 *  later version has a command of its own there at first. */
export const keyOf = (own, id) => own[id] ?? (Object.values(own).includes(COMMANDS[id][1]) ? '' : COMMANDS[id][1]);
/** Every key that does something -> its command. */
export const bound = (own) => new Map(Object.keys(COMMANDS).map((id) => [keyOf(own, id), id]).filter(([k]) => k));
/** The command `id` gets the key `name`; a command that had it has none. -> the new own, or null for a key that cannot be given. */
export function rebind(own, id, name) {
  if (FIXED.has(name) || MODIFIER.test(name.replace(/^Ctrl\+/, ''))) return null;
  const next = { ...own }, had = bound(own).get(name);
  if (had) next[had] = '';
  next[id] = name;
  for (const k of Object.keys(next)) if (next[k] === COMMANDS[k][1]) delete next[k];
  return next;
}
