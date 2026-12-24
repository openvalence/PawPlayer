// tracks.js -- subtitle files and audio tracks. A browser reads only WebVTT, and only from its own file, so a .srt is turned
// into one, and so are the subtitles stored in an MP4 (mp4.js mp4Subs).
/** A language by its code, in English; '' for none known. */
export const language = (code) => { try { const n = new Intl.DisplayNames(['en'], { type: 'language' }).of(code); return n && n !== code && n !== 'root' ? n : ''; } catch { return ''; } };

export const isSubs = (name) => /\.(srt|vtt)$/i.test(name);
/** A subtitle file's bytes as text: UTF-16 by its mark, UTF-8 when it is that, else Windows-1252, which old .srt files are. */
export function subsText(bytes) {
  const b = new Uint8Array(bytes), utf16 = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : '';
  if (utf16) return new TextDecoder(utf16).decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
/** .srt or .vtt text as WebVTT. */
export function toVtt(text) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT/.test(text)) return text;
  const time = (s) => s.trim().replace(',', '.').replace(/^\d:/, '0$&');
  return `WEBVTT\n\n${text.replace(/^(\d{1,2}:\d\d:\d\d[,.]\d{3})[ \t]*-->[ \t]*(\d{1,2}:\d\d:\d\d[,.]\d{3}).*$/gm, (_, a, b) => `${time(a)} --> ${time(b)}`).replace(/\{\\[^}]*\}/g, '')}`;
}
/** Cues [{t0, t1, text}], ms, as WebVTT. */
export function cuesVtt(cues) {
  const time = (ms) => new Date(Math.max(0, Math.round(ms))).toISOString().slice(11, 23), plain = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\s*\n\s*/g, '\n');
  return `WEBVTT\n\n${cues.map((c) => `${time(c.t0)} --> ${time(c.t1)}\n${plain(c.text)}\n`).join('\n')}`;
}
/** What a subtitle file is called in a list: the language its name ends in ("scene.en.srt"), else its name. */
export function subsLabel(name) {
  const m = /\.([a-z]{2,3}(?:-[a-z]{2,4})?)\.(?:srt|vtt)$/i.exec(name);
  return (m && language(m[1])) || name;
}
/** The audio tracks of a <video> as a list to pick from: [{i, label, on}]. Empty where the engine does not list them. */
export const audioList = (v) => Array.from(v?.audioTracks ?? [], (t, i) => {
  const own = /handler|^$/i.test(t.label) ? '' : t.label; // "SoundHandler" is what muxers write for no name
  return { i, label: [own || `Track ${i + 1}`, language(t.language)].filter(Boolean).join(' · '), on: t.enabled };
});
export function pickAudio(v, i) { Array.from(v.audioTracks, (t, k) => { t.enabled = k === i; }); }
