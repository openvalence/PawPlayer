// zip.js -- a reader for the .paw container: a plain ZIP, ZIP64 records, entries STORED. It reads the central directory
// from a Blob, a File or a LocalFile (file.js) by slices, so a video of any size is never loaded. An entry is a slice of
// the pack.
// ponytail: STORED only (the spec's rule); a deflated entry is refused, add inflate when a .paw needs it.

const u16 = (v, o) => v.getUint16(o, true), u32 = (v, o) => v.getUint32(o, true), u64 = (v, o) => Number(v.getBigUint64(o, true));
const bytes = async (blob, a, b) => new DataView(await blob.slice(a, b).arrayBuffer());

/** The CRC32 (IEEE) of a Uint8Array. */
export function crc32(b) {
  let c = ~0;
  for (let i = 0; i < b.length; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; }
  return ~c >>> 0;
}

/** -> [{name, size, crc, method, start, blob}] in file order; start is where the entry's bytes begin. Throws Error. */
export async function readZip(blob) {
  const tailLen = Math.min(blob.size, 22 + 65535 + 20);
  const tail = await bytes(blob, blob.size - tailLen, blob.size), tailAt = blob.size - tailLen;
  let e = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('it has no ZIP end record, so it is not a ZIP file or it is cut short');
  let count = u16(tail, e + 10), cdSize = u32(tail, e + 12), cdAt = u32(tail, e + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdAt === 0xffffffff) {
    if (e < 20 || u32(tail, e - 20) !== 0x07064b50) throw new Error('ZIP64 end record is missing');
    const z = await bytes(blob, u64(tail, e - 12), u64(tail, e - 12) + 56);
    if (u32(z, 0) !== 0x06064b50) throw new Error('ZIP64 end record is damaged');
    count = u64(z, 32); cdSize = u64(z, 40); cdAt = u64(z, 48);
  }
  const cd = await bytes(blob, cdAt, cdAt + cdSize), out = [];
  for (let p = 0, i = 0; i < count; i++) {
    if (p + 46 > cd.byteLength || u32(cd, p) !== 0x02014b50) throw new Error('ZIP directory is damaged');
    const method = u16(cd, p + 10), crc = u32(cd, p + 16), nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), commentLen = u16(cd, p + 32);
    let csize = u32(cd, p + 20), size = u32(cd, p + 24), lho = u32(cd, p + 42);
    const name = new TextDecoder().decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    for (let x = p + 46 + nameLen, end = x + extraLen; x + 4 <= end; x += 4 + u16(cd, x + 2)) {
      if (u16(cd, x) !== 1) continue;
      let y = x + 4;
      if (size === 0xffffffff) { size = u64(cd, y); y += 8; }
      if (csize === 0xffffffff) { csize = u64(cd, y); y += 8; }
      if (lho === 0xffffffff) lho = u64(cd, y);
    }
    const lh = await bytes(blob, lho, lho + 30);
    if (u32(lh, 0) !== 0x04034b50) throw new Error(`${name}: local header is damaged`);
    const ln = u16(lh, 26), start = lho + 30 + ln + u16(lh, 28);
    const local = new TextDecoder().decode(await blob.slice(lho + 30, lho + 30 + ln).arrayBuffer());
    if (local !== name) throw new Error(`${name}: its local name differs from its directory name`);
    if (method !== 0) throw new Error(`${name}: is compressed; a .paw stores every entry`);
    if (csize !== size) throw new Error(`${name}: sizes differ`);
    out.push({ name, size, crc, method, start, blob: blob.slice(start, start + size) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const byStart = [...out].sort((a, b) => a.start - b.start);
  for (let i = 1; i < byStart.length; i++) if (byStart[i].start < byStart[i - 1].start + byStart[i - 1].size) throw new Error('ZIP entries overlap');
  return out.sort((a, b) => a.start - b.start);
}
