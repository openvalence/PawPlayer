// fakeintiface.mjs -- a WebSocket server that speaks enough of Buttplug's v3 protocol to stand in for Intiface Central:
// text frames only, no extensions. S.got logs every message it took; S.reply[type](body) answers a type (Ok by default);
// S.send(msg) sends a message; S.drop() closes every connection, as Intiface stopping its server does. Used by
// test/device.test.mjs and e2e/desktop.e2e.mjs. It drives no device.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { addFake } from './guard.mjs';

/** text: what a server of plain text answers to a message, for faketcode.mjs; got has the messages then. */
export function fakeIntiface({ maxPing = 0, text } = {}) {
  const got = [], socks = new Set();
  const frame = (s) => { const p = Buffer.from(s), h = p.length < 126 ? Buffer.from([0x81, p.length]) : Buffer.from([0x81, 126, p.length >> 8, p.length & 255]); return Buffer.concat([h, p]); };
  const server = createServer();
  const S = {
    got,
    send: (m) => { for (const s of socks) s.write(frame(JSON.stringify([m]))); },
    reply: { RequestServerInfo: (b) => ({ ServerInfo: { Id: b.Id, ServerName: 'Fake Intiface', MessageVersion: 3, MaxPingTime: maxPing } }), RequestDeviceList: (b) => ({ DeviceList: { Id: b.Id, Devices: [] } }) },
    drop() { for (const s of socks) { s.write(Buffer.from([0x88, 0])); s.end(); } },
    close: () => new Promise((ok) => { for (const s of socks) s.destroy(); server.close(ok); }),
  };
  server.on('upgrade', (req, sock) => {
    socks.add(sock);
    sock.on('close', () => socks.delete(sock));
    sock.on('error', () => {}); // the app closed with the connection open; 'close' follows
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        let len = buf[1] & 127, off = 2;
        if (len === 126) { len = buf.readUInt16BE(2); off = 4; }
        if (buf.length < off + 4 + len) return;
        const mask = buf.subarray(off, off + 4), op = buf[0] & 15, p = Buffer.from(buf.subarray(off + 4, off + 4 + len)).map((x, i) => x ^ mask[i % 4]);
        buf = buf.subarray(off + 4 + len);
        if (op === 8) { sock.end(); return; }
        if (op !== 1) continue;
        if (text) { got.push(p.toString()); const r = text(p.toString()); if (r) sock.write(frame(r)); continue; }
        for (const m of JSON.parse(p.toString())) {
          const [type, b] = Object.entries(m)[0];
          got.push({ type, ...b });
          const r = S.reply[type]?.(b) ?? { Ok: { Id: b.Id } };
          if (r) sock.write(frame(JSON.stringify([r])));
        }
      }
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => { const url = `ws://127.0.0.1:${server.address().port}`; addFake(url); ok({ ...S, url }); }));
}
export const STROKER = { Id: 0, DeviceIndex: 3, DeviceName: 'Fake stroker', DeviceMessageTimingGap: 20, DeviceMessages: { LinearCmd: [{ StepCount: 100, ActuatorType: 'Position', FeatureDescriptor: '' }], ScalarCmd: [{ StepCount: 20, ActuatorType: 'Vibrate', FeatureDescriptor: '' }], StopDeviceCmd: {} } };
