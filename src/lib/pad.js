// pad.js -- a gamepad as keys. padReader() turns the Gamepad API's state, polled once a frame while a pad is connected, into
// the names of the presses in it: one when a button goes down, more while a direction is held. App.svelte acts on them as
// on the keyboard. The browser hands over a pad's state only while the page has the focus, so a pad used in a game does
// nothing here.
export const HOLD_MS = 400, REPEAT_MS = 120, STICK = 0.6, TRIGGER = 0.5;
/** The standard layout: 0 A, 1 B, 2 X, 3 Y, 4 and 5 the bumpers, 6 and 7 the triggers, 8 Back, 9 Start, 12 to 15 the
 *  directions. The triggers and Back stop the device, so it takes no aiming. */
export const PAD = { 0: 'a', 1: 'Escape', 2: 'b', 3: 'i', 4: 'p', 5: 'n', 6: 'Pause', 7: 'Pause', 8: 'Pause', 9: 'f', 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight' };

export function padReader() {
  const next = new Map(); // a name that is down -> when it repeats
  return (pads, t) => {
    const down = new Set(), out = [];
    for (const p of pads) {
      if (!p?.connected || p.mapping !== 'standard') continue;
      for (const [i, name] of Object.entries(PAD)) if (p.buttons[i]?.pressed || p.buttons[i]?.value > TRIGGER) down.add(name);
      const [x = 0, y = 0] = p.axes; // the left stick, the way it leans most
      if (Math.max(Math.abs(x), Math.abs(y)) > STICK) down.add(Math.abs(x) > Math.abs(y) ? (x < 0 ? 'ArrowLeft' : 'ArrowRight') : y < 0 ? 'ArrowUp' : 'ArrowDown');
    }
    for (const name of [...next.keys()]) if (!down.has(name)) next.delete(name);
    for (const name of down) {
      if (!next.has(name)) { out.push(name); next.set(name, name.startsWith('Arrow') ? t + HOLD_MS : Infinity); }
      else if (t >= next.get(name)) { out.push(name); next.set(name, t + REPEAT_MS); }
    }
    return out;
  };
}
