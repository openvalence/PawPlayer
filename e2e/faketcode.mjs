// faketcode.mjs -- a TCode device that moves nothing: it answers D0, D1 and D2 as an SR6 does and keeps every line it gets.
// Over a WebSocket (fakeintiface.mjs' server) or UDP. -> {host, got, close}; got has the lines after the questions.
import { createSocket } from 'node:dgram';
import { fakeIntiface } from './fakeintiface.mjs';
import { addFake } from './guard.mjs';

const ANSWER = 'Fake SR6\nTCode v0.3\nL0 0 9999 Up\nL1 0 9999 Forward\nL2 0 9999 Left\nR0 0 9999 Twist\nR1 0 9999 Roll\nR2 0 9999 Pitch\nV0 0 9999 Vibe\n';
export async function fakeTcode(udp = false) {
  const got = [], text = (l) => { if (l.startsWith('D0\n')) return ANSWER; got.push(l); };
  if (!udp) { const S = await fakeIntiface({ text }); return { got, host: S.url.slice(5), close: S.close }; }
  const s = createSocket('udp4');
  s.on('message', (m, from) => { const r = text(m.toString()); if (r) s.send(r, from.port, from.address); });
  await new Promise((ok) => s.bind(0, '127.0.0.1', ok));
  const host = `127.0.0.1:${s.address().port}`;
  addFake(`udp://${host}`);
  return { got, host, close: () => new Promise((ok) => s.close(ok)) };
}
/** Every place an axis was sent to, 0..1. */
export const placesOf = (got, id) => got.flatMap((l) => [...l.matchAll(new RegExp(`\\b${id}(\\d{4})I`, 'g'))].map((m) => +m[1] / 9999));
