// edit.rs -- Save for the pack editor (src/Edit.svelte, src/lib/edit.js). The page sends a plan: the manifest without
// `files`, and the entries in pack order, each one copied raw from the pack being edited (`from`), read from a file
// (`path`) or given as text (`text`). Nothing is written until the page calls save.
//
// The new pack is written into a temp file beside the destination, in one streaming pass of STORED ZIP64 entries as
// Pawscript's pack.rs writes them: the manifest first with zeroed hashes of the same length, each entry's CRC-32 and
// SHA-256 computed while it is copied, the local headers patched, then the manifest rewritten with the real hashes. It is
// read back (the manifest, every entry's size, the SHA-256 of every entry that is new or changed) and only then renamed
// over the destination, which replaces it in one step. A failure or a cancel removes the temp file and leaves the
// destination as it was. An entry copied from the pack is checked against the pack's own SHA-256 while it is copied, so a
// damaged pack is never copied into a new one.
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use crate::library::{rd, zip_dir};

const CHUNK: usize = 1 << 20;
const DOS_DATE: u16 = 0x0021; // 1980-01-01: the manifest carries the real date
const TITLE_MAX: usize = 128;
const TAGS_MAX: usize = 64; // the most tags or characters, and the longest one, in characters (manifest 2.1)
/// A new or changed entry larger than this is checked by its size alone on the read back: its SHA-256 was taken while it
/// was copied from his file, and reading a linked 4 GB video twice doubles the save.
const VERIFY_MAX: u64 = 256 << 20;
const ZEROS: &str = "0000000000000000000000000000000000000000000000000000000000000000";

#[derive(Deserialize, Debug, Clone)]
pub struct Plan {
  /// the pack being edited, when there is one; `from` entries are read from it
  #[serde(default)]
  pub src: Option<String>,
  pub dest: String,
  /// the manifest without `files`
  pub manifest: Value,
  pub entries: Vec<Item>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Item {
  pub name: String,
  pub role: String,
  /// copied raw from this entry of `src`
  #[serde(default)]
  pub from: Option<String>,
  #[serde(default)]
  pub path: Option<String>,
  #[serde(default)]
  pub text: Option<String>,
  /// the text holds a bean whose fingerprint's sha256 is 64 zeros: it becomes the video entry's SHA-256, taken while the
  /// video was copied (the video comes first)
  #[serde(default, rename = "videoSha")]
  pub video_sha: bool,
}

pub(crate) fn hex(b: &[u8]) -> String {
  b.iter().map(|x| format!("{x:02x}")).collect()
}

/// An entry name a reader may create under its unpack folder (paw.js safeName, spec/paw.md "Names").
pub fn safe_name(s: &str) -> bool {
  if s.is_empty() || s.chars().count() > 400 || s.starts_with('/') || s.chars().any(|c| "\\:<>\"|?*".contains(c) || c.is_control()) {
    return false;
  }
  s.split('/').all(|p| {
    let stem = p.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let digit = |c: Option<char>| c.is_some_and(|c| c.is_ascii_digit() || "\u{b9}\u{b2}\u{b3}".contains(c));
    let device = ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].contains(&stem.as_str())
      || (stem.chars().count() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && digit(stem.chars().nth(3)));
    !p.is_empty() && p != "." && p != ".." && !p.ends_with('.') && !p.ends_with(' ') && !device
  })
}

fn role_ok(r: &str) -> bool {
  let b = r.as_bytes();
  !b.is_empty() && b.len() <= 32 && b[0].is_ascii_lowercase() && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_' || *c == b'-')
}

/// The rules a reader of spec/paw.md refuses a .paw 2.x manifest by (paw.js checkPackManifest), the 2.1 title included. -> the
/// first problem, said the way the editor says it.
pub fn check_manifest(m: &Value) -> Result<(), String> {
  if m["format"] != "paw" {
    return Err("the manifest's format is not \"paw\"".into());
  }
  let v = m["version"].as_str().unwrap_or("");
  if !v.split_once('.').is_some_and(|(a, b)| a == "2" && !b.is_empty() && b.len() <= 6 && b.bytes().all(|c| c.is_ascii_digit())) {
    return Err(format!("the manifest's version {v:?} is not 2.x"));
  }
  if let Some(t) = m.get("title").filter(|t| !t.is_null()) {
    let t = t.as_str().ok_or("the title is not text")?;
    if t.is_empty() || t.chars().count() > TITLE_MAX {
      return Err(format!("the title is empty or over {TITLE_MAX} characters"));
    }
    if t.contains("://") {
      return Err("the title holds \"://\", and a pack title can't carry a link".into());
    }
  }
  if let Some(a) = m.get("artist").filter(|a| !a.is_null()) {
    let a = a.as_str().ok_or("the artist is not text")?;
    if a.is_empty() || a.chars().count() > TITLE_MAX || a.contains("://") {
      return Err(format!("the artist is empty, over {TITLE_MAX} characters or holds \"://\""));
    }
  }
  for k in ["tags", "characters"] {
    if let Some(t) = m.get(k).filter(|t| !t.is_null()) {
      let t = t.as_array().filter(|t| t.len() <= TAGS_MAX).ok_or(format!("the {k} are not a list of at most {TAGS_MAX}"))?;
      let mut seen = HashSet::new();
      for x in t {
        let x = x.as_str().filter(|x| !x.is_empty() && x.chars().count() <= TAGS_MAX && !x.contains("://")).ok_or(format!("one of the {k} is empty, over {TAGS_MAX} characters or holds \"://\""))?;
        if !seen.insert(x.to_lowercase()) {
          return Err(format!("{x} is in the {k} twice"));
        }
      }
    }
  }
  let files = m["files"].as_array().filter(|f| !f.is_empty()).ok_or("the manifest lists no files")?;
  let mut seen: HashSet<String> = ["paw.json".into(), "pawpack.json".into()].into();
  let mut n: HashMap<&str, usize> = HashMap::new();
  for f in files {
    let name = f["name"].as_str().unwrap_or("");
    if !safe_name(name) {
      return Err(format!("{name:?} is not a name a pack may hold"));
    }
    if !seen.insert(name.to_lowercase()) {
      return Err(format!("{name} is in the pack twice"));
    }
    let role = f["role"].as_str().unwrap_or("");
    if !role_ok(role) {
      return Err(format!("{name} has no role"));
    }
    *n.entry(role).or_default() += 1;
    if f["size"].as_u64().is_none() || !f["sha256"].as_str().is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit())) {
      return Err(format!("{name} has no size or no SHA-256"));
    }
  }
  for r in ["video", "project", "runs"] {
    if n.get(r).copied().unwrap_or(0) > 1 {
      return Err(format!("the pack has more than one {r}"));
    }
  }
  if !n.contains_key("bean") || !n.contains_key("script") {
    return Err("a .paw needs at least one bean and one funscript".into());
  }
  Ok(())
}

/// This computer's name in lower case, without a domain; "" when it cannot be told. Read once: `private` runs per string.
fn computer() -> &'static str {
  static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
  NAME.get_or_init(|| {
    let name = if cfg!(windows) {
      std::env::var("COMPUTERNAME").unwrap_or_default()
    } else {
      // Linux has the file; macOS has only the command
      let ask = |_| std::process::Command::new("hostname").output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
      fs::read_to_string("/proc/sys/kernel/hostname").or_else(ask).unwrap_or_default()
    };
    name.trim().split('.').next().unwrap_or("").to_lowercase()
  })
}

/// spec/paw.md "Never in a pack": a drive or UNC path, a user folder (`Users\<name>` with either slash, `/home/<name>`) or
/// this computer's name, in one string. A `users/` inside a URL (after `://`) is a web address, not a folder. -> what was
/// found.
fn private(text: &str) -> Option<String> {
  let b = text.as_bytes();
  for i in 0..b.len().saturating_sub(2) {
    let start = i == 0 || !b[i - 1].is_ascii_alphanumeric();
    if start && b[i].is_ascii_alphabetic() && b[i + 1] == b':' && (b[i + 2] == b'\\' || b[i + 2] == b'/') {
      return Some(format!("a drive path ({}:)", b[i] as char));
    }
  }
  let low = text.to_lowercase();
  if low.starts_with("\\\\") || low.contains(" \\\\") {
    return Some("a network path (\\\\server)".into());
  }
  for dir in ["users", "home"] {
    for (i, _) in low.match_indices(dir) {
      let before = low[..i].chars().next_back();
      let after = low[i + dir.len()..].trim_start_matches(['\\', '/']);
      let slash = after.len() < low.len() - i - dir.len();
      let in_url = low[..i].rsplit(char::is_whitespace).next().is_some_and(|w| w.contains("://"));
      let path = before.is_none_or(|c| c == '\\' || c == '/') && (dir == "users" || before.is_some());
      if path && slash && !in_url && after.chars().next().is_some_and(char::is_alphanumeric) {
        return Some("a user folder".into());
      }
    }
  }
  let host = computer();
  let part = |c: char| c.is_alphanumeric() || c == '-' || c == '_';
  if host.len() >= 3 && low.match_indices(host).any(|(i, _)| !low[..i].chars().next_back().is_some_and(part) && !low[i + host.len()..].chars().next().is_some_and(part)) {
    return Some("this computer's name".into());
  }
  None
}

/// The first string or key in v that holds something private -> (where, what).
fn find_private(v: &Value, at: &str) -> Option<(String, String)> {
  match v {
    Value::String(s) => private(s).map(|w| (at.to_string(), w)),
    Value::Array(a) => a.iter().enumerate().find_map(|(i, x)| find_private(x, &format!("{at}[{i}]"))),
    Value::Object(o) => o.iter().find_map(|(k, x)| {
      let here = if at.is_empty() { k.clone() } else { format!("{at}.{k}") };
      private(k).map(|w| (here.clone(), w)).or_else(|| find_private(x, &here))
    }),
    _ => None,
  }
}

/// Removes every string (and key) inside v that holds something private.
fn strip(v: &mut Value) {
  let bad = |x: &Value| x.as_str().is_some_and(|s| private(s).is_some());
  match v {
    Value::Array(a) => {
      a.retain(|x| !bad(x));
      a.iter_mut().for_each(strip);
    }
    Value::Object(o) => {
      o.retain(|k, x| private(k).is_none() && !bad(x));
      o.values_mut().for_each(strip);
    }
    _ => {}
  }
}

/// A bean's or funscript's text as it may go into a pack. In a funscript's `metadata`, the strings that hold a path or
/// this computer's name are removed, and `notes` says so; anything private anywhere else refuses the save, naming the
/// entry and the field.
fn scrub(name: &str, role: &str, text: String, notes: &mut Vec<String>) -> Result<String, String> {
  let refuse = |at: &str, what: &str| format!("Not saved: {name} holds {what} in {at}, and a pack never carries one (spec/paw.md, \"Never in a pack\"). Remove it from the file and add the file again.");
  let Ok(mut v) = serde_json::from_str::<Value>(&text) else {
    return match private(&text) {
      Some(w) => Err(refuse("its text", &w)),
      None => Ok(text),
    };
  };
  let Some((at, what)) = find_private(&v, "") else { return Ok(text) };
  let in_meta = at == "metadata" || at.starts_with("metadata.") || at.starts_with("metadata[");
  if role != "script" || !in_meta {
    return Err(refuse(&at, &what));
  }
  if v["metadata"].is_string() {
    v.as_object_mut().map(|o| o.remove("metadata"));
  } else if let Some(m) = v.get_mut("metadata") {
    strip(m);
  }
  if let Some((at, what)) = find_private(&v, "") {
    return Err(refuse(&at, &what));
  }
  notes.push(if what.contains("name") { format!("Removed this computer's name from {name}'s metadata.") } else { format!("Removed the file path from {name}'s metadata.") });
  Ok(serde_json::to_string(&v).unwrap_or(text))
}

/// Where a plan may write, decided here because the page is not trusted with paths. -> whether a file there may be
/// replaced. Allowed: (a) the pack being edited, once it reads as a pack; (b) the path the last Save as dialog returned
/// (`save_as`, which the caller takes so it is used once); (c) with no pack being edited, `<stem>.paw` beside the plan's
/// video, which is never replaced (Make a pack). A video re-encoded here (encode.rs) counts as the file it was made from,
/// which `source` gives, so the pack goes beside his video and never into the encode folder.
pub fn dest_rule(plan: &Plan, save_as: Option<&str>, source: &dyn Fn(&str) -> Option<String>) -> Result<bool, String> {
  let norm = crate::library::norm;
  if !plan.dest.to_lowercase().ends_with(".paw") {
    return Err(format!("Not saved: {} does not end in .paw.", plan.dest));
  }
  if save_as == Some(plan.dest.as_str()) {
    return Ok(true);
  }
  match &plan.src {
    Some(s) if norm(s) == norm(&plan.dest) => {
      let mut f = File::open(s).map_err(|e| format!("The pack could not be opened: {e}"))?;
      let len = f.metadata().map_err(|e| e.to_string())?.len();
      let d = zip_dir(&mut f, len).map_err(|e| format!("Not saved: {s} does not read as a pack ({e})."))?;
      if !d.contains_key("paw.json") && !d.contains_key("pawpack.json") {
        return Err(format!("Not saved: {s} has no manifest, so it is not a pack."));
      }
      Ok(true)
    }
    None if plan.entries.iter().any(|e| e.role == "video" && e.path.as_ref().is_some_and(|v| norm(&Path::new(&source(v).unwrap_or_else(|| v.clone())).with_extension("paw").to_string_lossy()) == norm(&plan.dest))) => Ok(false),
    _ => Err(format!("Not saved: {} is not the pack being edited, a name picked in Save as, or the pack beside the video.", plan.dest)),
  }
}

/// The new pack moved into place without replacing a file: one that appeared since the save started stays.
#[cfg(windows)]
fn rename_new(from: &Path, to: &Path) -> std::io::Result<()> {
  use std::os::windows::ffi::OsStrExt;
  let w = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<u16>>();
  // MoveFileExW with no MOVEFILE_REPLACE_EXISTING fails with ERROR_ALREADY_EXISTS when `to` is there
  if unsafe { windows_sys::Win32::Storage::FileSystem::MoveFileExW(w(from).as_ptr(), w(to).as_ptr(), 0) } == 0 {
    return Err(std::io::Error::last_os_error());
  }
  Ok(())
}
#[cfg(not(windows))]
fn rename_new(from: &Path, to: &Path) -> std::io::Result<()> {
  use rustix::{fs::{renameat_with, RenameFlags, CWD}, io::Errno};
  match renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE) {
    // a file system with no such rename (NFS): a second name for the file fails when `to` is there, then the first one goes
    Err(Errno::INVAL | Errno::NOSYS | Errno::NOTSUP) => {
      fs::hard_link(from, to)?;
      fs::remove_file(from)
    }
    r => Ok(r?),
  }
}

/// Temp files of ours (`.<name>.paw.<pid>-<n>.tmp`) left by a save that crashed, over a day old, removed.
fn clear_stale(dir: &Path) {
  let ours = |n: &str| {
    n.starts_with('.') && n.strip_suffix(".tmp").and_then(|s| s.rsplit_once(".paw.")).is_some_and(|(_, id)| id.split_once('-').is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && (a.to_owned() + b).bytes().all(|c| c.is_ascii_digit())))
  };
  let day = std::time::Duration::from_secs(86_400);
  for e in fs::read_dir(dir).into_iter().flatten().flatten() {
    let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > day);
    if old && ours(&e.file_name().to_string_lossy()) {
      let _ = fs::remove_file(e.path());
    }
  }
}

// ---- ZIP records (as Pawscript's pack.rs: every entry carries ZIP64 sizes and offsets) ----

fn local_header(name: &str, crc: u32, size: u64) -> Vec<u8> {
  let mut h = Vec::with_capacity(50 + name.len());
  h.extend(0x0403_4b50u32.to_le_bytes());
  h.extend(45u16.to_le_bytes());
  h.extend(0x0800u16.to_le_bytes()); // names are UTF-8
  h.extend(0u16.to_le_bytes()); // stored
  h.extend(0u16.to_le_bytes());
  h.extend(DOS_DATE.to_le_bytes());
  h.extend(crc.to_le_bytes());
  h.extend(u32::MAX.to_le_bytes());
  h.extend(u32::MAX.to_le_bytes());
  h.extend((name.len() as u16).to_le_bytes());
  h.extend(20u16.to_le_bytes());
  h.extend(name.as_bytes());
  h.extend(1u16.to_le_bytes());
  h.extend(16u16.to_le_bytes());
  h.extend(size.to_le_bytes());
  h.extend(size.to_le_bytes());
  h
}

struct Written {
  name: String,
  crc: u32,
  size: u64,
  off: u64,
}

fn central(e: &Written) -> Vec<u8> {
  let mut h = Vec::with_capacity(80 + e.name.len());
  h.extend(0x0201_4b50u32.to_le_bytes());
  h.extend(45u16.to_le_bytes());
  h.extend(45u16.to_le_bytes());
  h.extend(0x0800u16.to_le_bytes());
  h.extend(0u16.to_le_bytes());
  h.extend(0u16.to_le_bytes());
  h.extend(DOS_DATE.to_le_bytes());
  h.extend(e.crc.to_le_bytes());
  h.extend(u32::MAX.to_le_bytes());
  h.extend(u32::MAX.to_le_bytes());
  h.extend((e.name.len() as u16).to_le_bytes());
  h.extend(28u16.to_le_bytes());
  h.extend([0u8; 6]); // comment length, disk, internal attributes
  h.extend(0u32.to_le_bytes());
  h.extend(u32::MAX.to_le_bytes());
  h.extend(e.name.as_bytes());
  h.extend(1u16.to_le_bytes());
  h.extend(24u16.to_le_bytes());
  h.extend(e.size.to_le_bytes());
  h.extend(e.size.to_le_bytes());
  h.extend(e.off.to_le_bytes());
  h
}

fn end_records(n: u64, cd_off: u64, cd_size: u64) -> Vec<u8> {
  let mut h = Vec::with_capacity(98);
  h.extend(0x0606_4b50u32.to_le_bytes());
  h.extend(44u64.to_le_bytes());
  h.extend(45u16.to_le_bytes());
  h.extend(45u16.to_le_bytes());
  h.extend([0u8; 8]);
  h.extend(n.to_le_bytes());
  h.extend(n.to_le_bytes());
  h.extend(cd_size.to_le_bytes());
  h.extend(cd_off.to_le_bytes());
  h.extend(0x0706_4b50u32.to_le_bytes());
  h.extend(0u32.to_le_bytes());
  h.extend((cd_off + cd_size).to_le_bytes());
  h.extend(1u32.to_le_bytes());
  h.extend(0x0605_4b50u32.to_le_bytes());
  h.extend([0u8; 4]);
  h.extend(0xFFFFu16.to_le_bytes());
  h.extend(0xFFFFu16.to_le_bytes());
  h.extend(u32::MAX.to_le_bytes());
  h.extend(u32::MAX.to_le_bytes());
  h.extend(0u16.to_le_bytes());
  h
}

/// Progress over a number of bytes, what they are for, and the cancel flag checked between chunks.
struct Meter<'a> {
  total: u64,
  done: u64,
  cancel: &'a AtomicBool,
  emit: &'a mut dyn FnMut(Value),
  /// "copy" while the pack is written, "check" while it is read back, and the entry it is at
  step: &'static str,
  name: String,
}
impl Meter<'_> {
  fn add(&mut self, n: u64) -> Result<(), String> {
    if self.cancel.load(Ordering::Relaxed) {
      return Err("Cancelled. Nothing was saved.".into());
    }
    let before = self.done * 100 / self.total.max(1);
    self.done += n;
    if self.done * 100 / self.total.max(1) != before {
      self.say(self.done as f64 / self.total.max(1) as f64);
    }
    Ok(())
  }
  fn say(&mut self, p: f64) {
    (self.emit)(json!({ "p": p, "step": self.step, "name": self.name }));
  }
  fn at(&mut self, step: &'static str, name: &str) {
    (self.step, self.name) = (step, name.into());
  }
}

/// Exactly `len` bytes from r to w -> (CRC-32, SHA-256 hex). A source that ends early has changed since it was picked.
fn copy(r: &mut impl Read, w: &mut impl Write, len: u64, meter: &mut Meter, what: &str) -> Result<(u32, String), String> {
  let (mut crc, mut sha, mut buf, mut left) = (crc32fast::Hasher::new(), Sha256::new(), vec![0u8; CHUNK], len);
  while left > 0 {
    let n = r.read(&mut buf[..CHUNK.min(left as usize)]).map_err(|e| format!("{what} could not be read: {e}"))?;
    if n == 0 {
      return Err(format!("{what} is shorter than when it was added, so it changed since. Nothing was saved."));
    }
    crc.update(&buf[..n]);
    sha.update(&buf[..n]);
    if w.write_all(&buf[..n]).is_err() {
      return Err("The new pack could not be written. The disk may be full. Nothing was saved.".into());
    }
    left -= n as u64;
    meter.add(n as u64)?;
  }
  Ok((crc.finalize(), hex(&sha.finalize())))
}

/// The temp file, removed unless the save finished.
struct Temp(PathBuf, bool);
impl Drop for Temp {
  fn drop(&mut self) {
    if !self.1 {
      let _ = fs::remove_file(&self.0);
    }
  }
}

/// Saves a plan. `may_replace` (dest_rule): the destination may be replaced if it is there; if not, a file that appears
/// there during the save is not replaced either. progress gets {p: 0..1, step, name} (Meter). -> {path, size, notes}: notes say what was removed
/// from a funscript's metadata.
pub fn save(plan: &Plan, may_replace: bool, cancel: &AtomicBool, progress: &mut dyn FnMut(Value)) -> Result<Value, String> {
  let dest = Path::new(&plan.dest);
  let fname = dest.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
  if !plan.manifest.is_object() {
    return Err("The manifest is not an object.".into());
  }
  if dest.exists() && !may_replace {
    return Err(format!("{fname} is there already. Use Save as to pick another name, or to replace it."));
  }
  // the manifest as it will be, with zeroed hashes, checked before anything is written
  let mut sizes = vec![];
  let mut src_dir = match &plan.src {
    Some(s) if plan.entries.iter().any(|e| e.from.is_some()) => {
      let mut f = File::open(s).map_err(|e| format!("The pack could not be opened: {e}"))?;
      let len = f.metadata().map_err(|e| e.to_string())?.len();
      let dir = zip_dir(&mut f, len)?;
      let (at, size, _) = *dir.get("paw.json").or_else(|| dir.get("pawpack.json")).ok_or("The pack has no manifest.")?;
      let m: Value = serde_json::from_slice(&rd(&mut f, at, size.min(64 << 20) as usize)?).map_err(|_| "The pack's manifest is not JSON.")?;
      let shas: HashMap<String, String> = m["files"].as_array().into_iter().flatten().filter_map(|x| Some((x["name"].as_str()?.into(), x["sha256"].as_str()?.to_lowercase()))).collect();
      Some((f, dir, shas))
    }
    _ => None,
  };
  // every bean and funscript read now, from wherever it comes, and checked for private text (spec/paw.md "Never in a
  // pack"); from here on it is written as text, so what was checked is what is written
  let mut notes = vec![];
  let mut entries = plan.entries.clone();
  for e in entries.iter_mut().filter(|e| e.role == "bean" || e.role == "script") {
    let bytes = match (&e.from, &e.path, &e.text) {
      (Some(n), None, None) => {
        let (sf, d, want) = src_dir.as_mut().ok_or("The pack is not open.")?;
        let &(at, size, crc) = d.get(n).ok_or(format!("{n} is not in the pack."))?;
        let b = rd(sf, at, size as usize)?;
        if crc32fast::hash(&b) != crc || want.get(n).is_some_and(|w| *w != hex(&Sha256::digest(&b))) {
          return Err(format!("{n} in the pack fails its checksum, so the pack is damaged. Nothing was saved."));
        }
        b
      }
      (None, Some(p), None) => fs::read(p).map_err(|x| format!("{p} could not be read: {x}"))?,
      (None, None, Some(t)) => t.clone().into_bytes(),
      _ => return Err(format!("{}: the plan gives it no single source.", e.name)),
    };
    let t = String::from_utf8(bytes).map_err(|_| format!("Not saved: {} is not UTF-8 text.", e.name))?;
    *e = Item { text: Some(scrub(&e.name, &e.role, t, &mut notes)?), from: None, path: None, ..e.clone() };
  }
  let plan = &Plan { entries, ..plan.clone() };
  for e in &plan.entries {
    sizes.push(match (&e.from, &e.path, &e.text) {
      (Some(n), None, None) => src_dir.as_ref().and_then(|(_, d, _)| d.get(n)).map(|x| x.1).ok_or(format!("{n} is not in the pack."))?,
      (None, Some(p), None) => fs::metadata(p).map_err(|e| format!("{p} could not be read: {e}"))?.len(),
      (None, None, Some(t)) => t.len() as u64,
      _ => return Err(format!("{}: the plan gives it no single source.", e.name)),
    });
  }
  let mut base = plan.manifest.clone();
  for k in ["title", "tags", "artist", "characters"] {
    if base[k].is_null() {
      base.as_object_mut().map(|o| o.remove(k));
    }
  }
  let files = |shas: &[String]| -> Value { plan.entries.iter().zip(&sizes).zip(shas).map(|((e, s), h)| json!({ "name": e.name, "role": e.role, "size": s, "sha256": h })).collect() };
  let manifest = |shas: &[String]| -> Vec<u8> {
    let mut m = base.clone();
    m["files"] = files(shas);
    serde_json::to_vec_pretty(&m).unwrap_or_default()
  };
  let zeros = vec![ZEROS.to_string(); plan.entries.len()];
  let first = manifest(&zeros);
  check_manifest(&serde_json::from_slice(&first).unwrap_or(Value::Null)).map_err(|e| format!("Not saved: {e}."))?;
  if let Some((at, what)) = find_private(&base, "") {
    return Err(format!("Not saved: the manifest holds {what} in {at}, and a pack never carries one (spec/paw.md, \"Never in a pack\")."));
  }

  let dir = dest.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or(Path::new("."));
  clear_stale(dir);
  let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.subsec_nanos());
  let tmp_path = dir.join(format!(".{fname}.{}-{nonce}.tmp", std::process::id()));
  let mut tmp = Temp(tmp_path.clone(), false);
  let mut f = fs::OpenOptions::new().read(true).write(true).create_new(true).open(&tmp.0).map_err(|e| format!("A file could not be made in {}: {e}", dir.display()))?;
  let total = sizes.iter().sum::<u64>() + sizes.iter().zip(&plan.entries).filter(|(&s, e)| e.from.is_none() && s <= VERIFY_MAX).map(|(s, _)| s).sum::<u64>();
  let mut meter = Meter { total: total.max(1), done: 0, cancel, emit: progress, step: "copy", name: String::new() };
  let bad_write = |_| "The new pack could not be written. The disk may be full. Nothing was saved.".to_string();

  let head = local_header("paw.json", 0, first.len() as u64);
  f.write_all(&head).and_then(|_| f.write_all(&first)).map_err(bad_write)?;
  let man_at = head.len() as u64;
  let mut out = vec![Written { name: "paw.json".into(), crc: 0, size: first.len() as u64, off: 0 }];
  let mut pos = man_at + first.len() as u64;
  let mut shas = vec![];
  let mut video_sha: Option<String> = None;
  let mut src_dir = src_dir;
  for (e, &size) in plan.entries.iter().zip(&sizes) {
    meter.at("copy", &e.name);
    let head = local_header(&e.name, 0, size);
    f.write_all(&head).map_err(bad_write)?;
    let (crc, sha) = if let Some(n) = &e.from {
      let (sf, d, want) = src_dir.as_mut().ok_or("The pack is not open.")?;
      let (at, _, scrc) = d[n];
      sf.seek(SeekFrom::Start(at)).map_err(|e| e.to_string())?;
      let r = copy(sf, &mut f, size, &mut meter, n)?;
      if r.0 != scrc || want.get(n).is_some_and(|w| *w != r.1) {
        return Err(format!("{n} in the pack fails its checksum, so the pack is damaged. Nothing was saved."));
      }
      r
    } else if let Some(p) = &e.path {
      let mut sf = File::open(p).map_err(|x| format!("{p} could not be opened: {x}. Nothing was saved."))?;
      let r = copy(&mut sf, &mut f, size, &mut meter, p)?;
      if sf.read(&mut [0u8; 1]).map_err(|x| x.to_string())? != 0 {
        return Err(format!("{p} is longer than when it was added, so it changed since. Nothing was saved."));
      }
      r
    } else {
      let mut t = e.text.clone().unwrap_or_default();
      if e.video_sha {
        let v = video_sha.as_ref().ok_or(format!("{}: the video has to come before the beans that take its SHA-256.", e.name))?;
        let at = t.find(&format!("\"sha256\":\"{ZEROS}\"")).ok_or(format!("{}: no SHA-256 to fill in.", e.name))? + 10;
        t.replace_range(at..at + 64, v);
      }
      copy(&mut t.as_bytes(), &mut f, size, &mut meter, &e.name)?
    };
    if e.role == "video" {
      video_sha = Some(sha.clone());
    }
    f.seek(SeekFrom::Start(pos + 14)).and_then(|_| f.write_all(&crc.to_le_bytes())).map_err(bad_write)?;
    let end = pos + head.len() as u64 + size;
    f.seek(SeekFrom::Start(end)).map_err(bad_write)?;
    out.push(Written { name: e.name.clone(), crc, size, off: pos });
    shas.push(sha);
    pos = end;
  }
  drop(src_dir);
  let last = manifest(&shas);
  if last.len() != first.len() {
    return Err("The manifest changed length while it was written. Nothing was saved.".into());
  }
  out[0].crc = crc32fast::hash(&last);
  f.seek(SeekFrom::Start(14)).and_then(|_| f.write_all(&out[0].crc.to_le_bytes())).map_err(bad_write)?;
  f.seek(SeekFrom::Start(man_at)).and_then(|_| f.write_all(&last)).map_err(bad_write)?;
  f.seek(SeekFrom::Start(pos)).map_err(bad_write)?;
  let cd: Vec<u8> = out.iter().flat_map(central).collect();
  f.write_all(&cd).and_then(|_| f.write_all(&end_records(out.len() as u64, pos, cd.len() as u64))).and_then(|_| f.sync_all()).map_err(bad_write)?;

  // read back: the manifest, every size, and the SHA-256 of what is new or changed
  let len = f.metadata().map_err(|e| e.to_string())?.len();
  let fail = |why: String| format!("The new pack failed its check after writing ({why}). Nothing was saved.");
  let dir_back = zip_dir(&mut f, len).map_err(fail)?;
  let (at, size, crc) = *dir_back.get("paw.json").ok_or_else(|| fail("no manifest".into()))?;
  let m_back = rd(&mut f, at, size as usize).map_err(fail)?;
  if crc32fast::hash(&m_back) != crc || m_back != last {
    return Err(fail("the manifest reads back different".into()));
  }
  let m: Value = serde_json::from_slice(&m_back).map_err(|_| fail("the manifest is not JSON".into()))?;
  check_manifest(&m).map_err(fail)?;
  for (e, want) in plan.entries.iter().zip(&shas) {
    let &(at, size, _) = dir_back.get(&e.name).ok_or_else(|| fail(format!("{} is missing", e.name)))?;
    let listed = m["files"].as_array().and_then(|l| l.iter().find(|x| x["name"] == e.name.as_str())).and_then(|x| x["size"].as_u64());
    if listed != Some(size) {
      return Err(fail(format!("{} has the wrong size", e.name)));
    }
    if e.from.is_none() && size <= VERIFY_MAX {
      meter.at("check", &e.name);
      f.seek(SeekFrom::Start(at)).map_err(|e| e.to_string())?;
      let (_, sha) = copy(&mut (&mut f).take(size), &mut std::io::sink(), size, &mut meter, &e.name)?;
      if &sha != want {
        return Err(fail(format!("{} fails its SHA-256 check", e.name)));
      }
    }
  }
  drop(f);
  // the pack keeps who may read and write it (Windows gives the new file its folder's rights)
  #[cfg(unix)]
  if let Ok(m) = fs::metadata(dest) {
    let _ = fs::set_permissions(&tmp.0, m.permissions());
  }
  if cancel.load(Ordering::Relaxed) {
    return Err("Cancelled. Nothing was saved.".into());
  }
  // one rename puts the new pack in place of the old one; a new
  // pack never replaces a file that appeared while it was written
  let moved = if may_replace { fs::rename(&tmp.0, dest) } else { rename_new(&tmp.0, dest) };
  moved.map_err(|e| match e.raw_os_error() {
    Some(5 | 32 | 33) if cfg!(windows) => format!("{fname} is open in PawPlayer or another program, so it could not be replaced. Close it there and save again. Nothing was changed."),
    _ if e.kind() == std::io::ErrorKind::AlreadyExists => format!("{fname} appeared in the folder while the pack was written, so it was not replaced. Use Save as to pick another name. Nothing was changed."),
    _ => format!("{fname} could not be put in place: {e}. Nothing was changed."),
  })?;
  tmp.1 = true;
  meter.say(1.0);
  Ok(json!({ "path": plan.dest, "size": len, "notes": notes }))
}

#[cfg(test)]
mod tests {
  use super::*;

  fn dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("pawplayer-edit-{}-{tag}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
  }
  const BEAN: &str = r#"{"format":"bean","version":1,"label":"a","fingerprint":{"durationMs":4004,"fps":[30000,1001]},"documents":[{"apply":"replace","paw":{"format":"paw","version":1,"channels":{"stroke":[[0,0],[1000,1000]]}}}]}"#;
  const FUN: &str = r#"{"actions":[{"at":0,"pos":0},{"at":1000,"pos":100}]}"#;
  fn man(title: Option<&str>) -> Value {
    json!({ "format": "paw", "version": if title.is_some() { "2.1" } else { "2.0" }, "title": title, "created": "2026-12-18T00:00:00.000Z", "video": { "name": "clip.mp4", "durationMs": 4004 } })
  }
  fn text(name: &str, role: &str, t: &str) -> Item {
    Item { name: name.into(), role: role.into(), from: None, path: None, text: Some(t.into()), video_sha: false }
  }
  fn from(name: &str, role: &str) -> Item {
    Item { name: name.into(), role: role.into(), from: Some(name.into()), path: None, text: None, video_sha: false }
  }
  fn path(name: &str, role: &str, p: &Path) -> Item {
    Item { name: name.into(), role: role.into(), from: None, path: Some(p.to_string_lossy().into()), text: None, video_sha: false }
  }
  fn go(plan: &Plan, replace: bool) -> Result<Value, String> {
    save(plan, replace, &AtomicBool::new(false), &mut |_| {})
  }
  /// The pack read the way the library reads it: (manifest, name -> bytes).
  fn read(p: &Path) -> (Value, HashMap<String, Vec<u8>>) {
    let mut f = File::open(p).unwrap();
    let len = f.metadata().unwrap().len();
    let d = zip_dir(&mut f, len).unwrap();
    let all: HashMap<String, Vec<u8>> = d.iter().map(|(n, &(at, size, _))| (n.clone(), rd(&mut f, at, size as usize).unwrap())).collect();
    (serde_json::from_slice(&all["paw.json"]).unwrap(), all)
  }
  fn sha(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
  }
  /// A first pack: a 3 MiB "video" (3 chunks), a bean and two funscripts, made from files the way Make a pack does.
  fn first(d: &Path) -> (PathBuf, Vec<u8>) {
    let video: Vec<u8> = (0..3u32 << 20).map(|i| (i * 7 % 251) as u8).collect();
    fs::write(d.join("clip.mp4"), &video).unwrap();
    fs::write(d.join("clip.bean"), BEAN).unwrap();
    let dest = d.join("clip.paw");
    let plan = Plan {
      src: None,
      dest: dest.to_string_lossy().into(),
      manifest: man(None),
      entries: vec![path("clip.mp4", "video", &d.join("clip.mp4")), path("clip.bean", "bean", &d.join("clip.bean")), text("clip.funscript", "script", FUN), text("clip.roll.funscript", "script", FUN), text("clip.pawproj", "project", "{}")],
    };
    go(&plan, false).unwrap();
    (dest, video)
  }
  fn leftovers(d: &Path) -> Vec<String> {
    fs::read_dir(d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".tmp")).collect()
  }

  #[test]
  fn make_then_edit_round_trip() {
    let d = dir("round");
    let (pack, video) = first(&d);
    let (m, all) = read(&pack);
    check_manifest(&m).unwrap();
    assert_eq!(m["files"][0]["sha256"], sha(&video));
    assert_eq!(all["clip.mp4"], video);
    // edit: a title, a bean added, a funscript removed, the video replaced by another file; the project copied as it is
    let video2: Vec<u8> = (0..(1u32 << 20) + 5).map(|i| (i % 13) as u8).collect();
    fs::write(d.join("other.mp4"), &video2).unwrap();
    let bean2 = BEAN.replace("\"durationMs\":4004", "\"sha256\":\"0000000000000000000000000000000000000000000000000000000000000000\",\"durationMs\":4004");
    let mut moved = text("clip.bean", "bean", &bean2);
    moved.video_sha = true;
    let plan = Plan {
      src: Some(pack.to_string_lossy().into()),
      dest: pack.to_string_lossy().into(),
      manifest: {
        let mut m = man(Some("A title"));
        m["tags"] = json!(["solo", "Animated"]);
        m["artist"] = "Studio X".into();
        m["characters"] = json!(["Fox", "Wolf"]);
        m
      },
      entries: vec![path("clip.mp4", "video", &d.join("other.mp4")), moved, text("added.bean", "bean", BEAN), from("clip.funscript", "script"), from("clip.pawproj", "project")],
    };
    let r = go(&plan, true).unwrap();
    assert_eq!(r["size"], fs::metadata(&pack).unwrap().len());
    let (m, all) = read(&pack);
    check_manifest(&m).unwrap();
    assert_eq!((m["title"].as_str(), m["version"].as_str()), (Some("A title"), Some("2.1")));
    assert_eq!((&m["tags"], &m["artist"], &m["characters"]), (&json!(["solo", "Animated"]), &json!("Studio X"), &json!(["Fox", "Wolf"])));
    let names: Vec<&str> = m["files"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["clip.mp4", "clip.bean", "added.bean", "clip.funscript", "clip.pawproj"]);
    assert_eq!(all["clip.mp4"], video2);
    assert!(!all.contains_key("clip.roll.funscript"));
    assert_eq!(all["clip.pawproj"], b"{}");
    // the bean took the new video's SHA-256, computed while the video was copied
    let b: Value = serde_json::from_slice(&all["clip.bean"]).unwrap();
    assert_eq!(b["fingerprint"]["sha256"], sha(&video2));
    for f in m["files"].as_array().unwrap() {
      assert_eq!(f["sha256"], sha(&all[f["name"].as_str().unwrap()]), "{}", f["name"]);
    }
    // the page's reader (load.js readPack: zip.js, paw.js checkPackManifest, every entry's size and SHA-256) takes it
    let load = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/lib/load.js").canonicalize().unwrap();
    let js = format!(
      "const m = await import('file:///{}'); const fs = await import('node:fs'); const r = await m.readPack(new Blob([fs.readFileSync(process.argv[1])])); console.log(r.manifest.title + '|' + r.files.map((f) => f.state).join(','));",
      load.to_string_lossy().replace('\\', "/").trim_start_matches("//?/").trim_start_matches('/')
    );
    let out = std::process::Command::new("node").args(["--input-type=module", "-e", &js, &pack.to_string_lossy()]).output().expect("node");
    assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "A title|checked,checked,checked,checked,checked", "{}", String::from_utf8_lossy(&out.stderr));
    // the library reads its title
    let info = crate::library::tests_pack_info(&pack);
    assert_eq!(info["title"], "A title");
    assert_eq!((&info["tags"], &info["artist"], &info["characters"]), (&json!(["solo", "Animated"]), &json!("Studio X"), &json!(["Fox", "Wolf"])));
    assert!(leftovers(&d).is_empty(), "no temp file left");
    assert!(!d.join("clip.paw.bak").exists(), "no backup copy");
  }

  #[test]
  fn every_entry_is_zip64() {
    let d = dir("zip64");
    let (pack, _) = first(&d);
    let b = fs::read(&pack).unwrap();
    let n = b.len();
    // the end record says "look in the ZIP64 record", and the locator before it points at that record
    assert_eq!(&b[n - 22..n - 18], &[0x50, 0x4b, 5, 6]);
    assert_eq!(&b[n - 20 + 8..n - 20 + 8 + 4], &[0xff; 4], "the end record's offset is 0xffffffff");
    assert_eq!(&b[n - 42..n - 38], &[0x50, 0x4b, 6, 7]);
    let z64 = u64::from_le_bytes(b[n - 34..n - 26].try_into().unwrap()) as usize;
    assert_eq!(&b[z64..z64 + 4], &[0x50, 0x4b, 6, 6]);
    let cd_at = u64::from_le_bytes(b[z64 + 48..z64 + 56].try_into().unwrap()) as usize;
    // each central header has 0xffffffff sizes and offset, and the real ones in its ZIP64 extra, matching where the
    // local header is
    let mut p = cd_at;
    let mut seen = 0;
    while &b[p..p + 4] == [0x50, 0x4b, 1, 2] {
      let nl = u16::from_le_bytes([b[p + 28], b[p + 29]]) as usize;
      assert_eq!(&b[p + 20..p + 28], &[0xff; 8]);
      assert_eq!(&b[p + 42..p + 46], &[0xff; 4]);
      let x = p + 46 + nl;
      assert_eq!(u16::from_le_bytes([b[x], b[x + 1]]), 1, "the ZIP64 extra");
      let off = u64::from_le_bytes(b[x + 20..x + 28].try_into().unwrap()) as usize;
      assert_eq!(&b[off..off + 4], &[0x50, 0x4b, 3, 4]);
      assert_eq!(&b[off + 30..off + 30 + nl], &b[p + 46..p + 46 + nl], "the local name is the central name");
      p = x + 28;
      seen += 1;
    }
    assert_eq!(seen, 6);
  }

  #[test]
  fn a_failure_leaves_the_pack_as_it_was() {
    let d = dir("fail");
    let (pack, _) = first(&d);
    let before = fs::read(&pack).unwrap();
    let gone = d.join("gone.mp4");
    fs::write(&gone, b"x").unwrap();
    let mut plan = Plan {
      src: Some(pack.to_string_lossy().into()),
      dest: pack.to_string_lossy().into(),
      manifest: man(None),
      entries: vec![path("clip.mp4", "video", &gone), from("clip.bean", "bean"), from("clip.funscript", "script")],
    };
    fs::remove_file(&gone).unwrap(); // removed after it was picked
    assert!(go(&plan, true).unwrap_err().contains("could not be read"));
    // a source that shrinks while it is copied: the size was taken first
    fs::write(&gone, vec![1u8; 3 << 20]).unwrap();
    plan.entries[0] = path("clip.mp4", "video", &gone);
    let p2 = plan.clone();
    let g = gone.clone();
    let err = save(&p2, true, &AtomicBool::new(false), &mut |x| {
      let f = x["p"].as_f64().unwrap();
      if f > 0.0 && f < 0.5 {
        let _ = fs::write(&g, b"short");
      }
    })
    .unwrap_err();
    assert!(err.contains("changed since"), "{err}");
    // a cancel
    let stop = AtomicBool::new(false);
    assert!(save(&plan, true, &stop, &mut |_| stop.store(true, Ordering::Relaxed)).unwrap_err().contains("Cancelled"));
    assert_eq!(fs::read(&pack).unwrap(), before, "the pack is byte for byte as it was");
    assert!(leftovers(&d).is_empty(), "no temp file left: {:?}", leftovers(&d));
  }

  #[test]
  fn progress_names_what_is_copied_then_what_is_checked() {
    let d = dir("said");
    let (pack, _) = first(&d);
    let video = d.join("new.mp4");
    fs::write(&video, vec![1u8; 3 << 20]).unwrap();
    let plan = Plan { src: Some(pack.to_string_lossy().into()), dest: pack.to_string_lossy().into(), manifest: man(None), entries: vec![path("clip.mp4", "video", &video), from("clip.bean", "bean"), from("clip.funscript", "script")] };
    let mut said: Vec<Value> = vec![];
    save(&plan, true, &AtomicBool::new(false), &mut |x| said.push(x)).unwrap();
    let steps: Vec<_> = said.iter().filter(|x| x["name"] == "clip.mp4").map(|x| x["step"].as_str().unwrap()).collect();
    assert!(steps.starts_with(&["copy"]) && steps.ends_with(&["check"]), "{steps:?}");
    assert!(said.windows(2).all(|w| w[0]["p"].as_f64() <= w[1]["p"].as_f64()), "it never goes back");
    assert_eq!(said.last().unwrap()["p"], 1.0);
  }

  #[test]
  fn a_save_that_breaks_the_spec_is_refused_before_writing() {
    let d = dir("refuse");
    let (pack, _) = first(&d);
    let before = fs::read(&pack).unwrap();
    let p = pack.to_string_lossy().into_owned();
    let plan = |entries: Vec<Item>, m: Value| Plan { src: Some(p.clone()), dest: p.clone(), manifest: m, entries };
    let no_bean = plan(vec![from("clip.mp4", "video"), from("clip.funscript", "script")], man(None));
    assert!(go(&no_bean, true).unwrap_err().contains("at least one bean and one funscript"));
    let no_script = plan(vec![from("clip.mp4", "video"), from("clip.bean", "bean")], man(None));
    assert!(go(&no_script, true).unwrap_err().contains("at least one bean and one funscript"));
    let long = "é".repeat(129);
    assert!(go(&plan(vec![from("clip.bean", "bean"), from("clip.funscript", "script")], man(Some(&long))), true).unwrap_err().contains("128"));
    check_manifest(&json!({ "format": "paw", "version": "2.1", "title": "é".repeat(128), "files": [{ "name": "a.bean", "role": "bean", "size": 1, "sha256": ZEROS }, { "name": "a.funscript", "role": "script", "size": 1, "sha256": ZEROS }] })).unwrap();
    assert!(go(&plan(vec![from("clip.bean", "bean"), from("clip.funscript", "script")], man(Some("see https://example.com"))), true).unwrap_err().contains("://"));
    // tags and characters: none repeated ignoring case, no link, 64 at most; the artist as the title
    for (k, v) in [("tags", json!(["solo", "Solo"])), ("characters", json!(["https://x.y"])), ("tags", json!(vec!["t"; 65])), ("artist", json!("")), ("artist", json!("x://y"))] {
      let mut m = man(None);
      m["version"] = "2.1".into();
      m[k] = v;
      assert!(go(&plan(vec![from("clip.bean", "bean"), from("clip.funscript", "script")], m), true).is_err(), "{k} refused");
    }
    let twice = plan(vec![from("clip.bean", "bean"), text("CLIP.BEAN", "bean", BEAN), from("clip.funscript", "script")], man(None));
    assert!(go(&twice, true).unwrap_err().contains("twice"));
    let private = plan(vec![from("clip.bean", "bean"), text("x.funscript", "script", r#"{"actions":[],"path":"D:\\clips\\x.mp4"}"#)], man(None));
    assert!(go(&private, true).unwrap_err().contains("drive path"));
    assert_eq!(fs::read(&pack).unwrap(), before);
    assert!(leftovers(&d).is_empty());
  }

  #[test]
  fn make_a_pack_never_replaces_a_file_unasked() {
    let d = dir("unasked");
    let (pack, _) = first(&d);
    let before = fs::read(&pack).unwrap();
    let plan = Plan { src: None, dest: pack.to_string_lossy().into(), manifest: man(None), entries: vec![text("a.bean", "bean", BEAN), text("a.funscript", "script", FUN)] };
    assert!(go(&plan, false).unwrap_err().contains("is there already"));
    assert_eq!(fs::read(&pack).unwrap(), before);
    go(&plan, true).unwrap(); // the Save as dialog asked
    assert_ne!(fs::read(&pack).unwrap(), before);    // a file that appears at the destination while a new pack is written is not replaced
    let late = d.join("late.paw");
    let plan = Plan { dest: late.to_string_lossy().into(), ..plan };
    let l = late.clone();
    let err = save(&plan, false, &AtomicBool::new(false), &mut |_| {
      let _ = fs::write(&l, b"his");
    })
    .unwrap_err();
    assert!(err.contains("appeared in the folder"), "{err}");
    assert_eq!(fs::read(&late).unwrap(), b"his");
    assert!(leftovers(&d).is_empty());
  }

  #[test]
  fn it_writes_only_where_it_may() {
    let d = dir("dest");
    let (pack, _) = first(&d);
    let p = |x: &Path| x.to_string_lossy().into_owned();
    let video = d.join("clip.mp4");
    let entries = vec![path("clip.mp4", "video", &video), text("a.bean", "bean", BEAN), text("a.funscript", "script", FUN)];
    let plan = |src: Option<&Path>, dest: &Path| Plan { src: src.map(p), dest: p(dest), manifest: man(None), entries: entries.clone() };
    // (a) the pack being edited, once it reads as one
    assert_eq!(dest_rule_(&plan(Some(&pack), &pack), None), Ok(true));
    // a video named as the pack being edited, and over itself: not a .paw; a .paw that is not a pack
    assert!(dest_rule_(&plan(Some(&video), &video), None).unwrap_err().contains("does not end in .paw"));
    let fake = d.join("fake.paw");
    fs::write(&fake, b"not a zip").unwrap();
    assert!(dest_rule_(&plan(Some(&fake), &fake), None).unwrap_err().contains("does not read as a pack"));
    // (b) the path the Save as dialog returned, and no other
    let elsewhere = d.join("sub").join("x.paw");
    assert_eq!(dest_rule_(&plan(Some(&pack), &elsewhere), Some(&p(&elsewhere))), Ok(true));
    assert!(dest_rule_(&plan(Some(&pack), &elsewhere), Some(&p(&pack))).unwrap_err().contains("is not the pack being edited"));
    assert!(dest_rule_(&plan(Some(&pack), &elsewhere), None).is_err());
    // (c) Make a pack: <stem>.paw beside the video, never replaced
    assert_eq!(dest_rule_(&plan(None, &d.join("clip.paw")), None), Ok(false));
    assert!(dest_rule_(&plan(None, &d.join("other.paw")), None).is_err());
    assert!(dest_rule_(&plan(None, &d.join("clip.mp4.paw")), None).is_err());
    assert!(dest_rule_(&plan(None, &d.join("clip.bean")), None).is_err());
    // a video re-encoded into the encode folder counts as the webm it was made from: the pack goes beside the webm, and
    // never beside the MP4 in the encode folder
    let enc = d.join("encodes").join("clip.1-1.mp4");
    let webm = p(&d.join("clip.webm"));
    let from = |v: &str| (v == p(&enc)).then(|| webm.clone());
    let made = Plan { src: None, dest: p(&d.join("clip.paw")), manifest: man(None), entries: vec![path("clip.mp4", "video", &enc), text("a.bean", "bean", BEAN)] };
    assert_eq!(dest_rule(&made, None, &from), Ok(false));
    assert!(dest_rule(&Plan { dest: p(&d.join("encodes").join("clip.1-1.paw")), ..made.clone() }, None, &from).is_err());
  }
  fn dest_rule_(plan: &Plan, save_as: Option<&str>) -> Result<bool, String> {
    dest_rule(plan, save_as, &|_| None)
  }

  #[test]
  fn a_path_in_a_funscripts_metadata_is_removed_and_said() {
    let d = dir("meta");
    let (pack, _) = first(&d);
    let p = pack.to_string_lossy().into_owned();
    let fun = r#"{"actions":[{"at":0,"pos":0}],"metadata":{"title":"x","script_url":"https://example.com/users/bob/x","notes":"from C:\\Clips\\x.mp4","tags":["a","/home/bob/x"]}}"#;
    let plan = Plan { src: Some(p.clone()), dest: p, manifest: man(None), entries: vec![from("clip.bean", "bean"), text("x.funscript", "script", fun)] };
    let r = go(&plan, true).unwrap();
    assert_eq!(r["notes"], json!(["Removed the file path from x.funscript's metadata."]));
    let (_, all) = read(&pack);
    let v: Value = serde_json::from_slice(&all["x.funscript"]).unwrap();
    assert_eq!(v["metadata"], json!({ "title": "x", "script_url": "https://example.com/users/bob/x", "tags": ["a"] }));
    // outside metadata, or in a bean, it is refused, naming the entry and the field
    let bean = BEAN.replace(r#""label":"a""#, r#""label":"/Users/bob/x""#);
    let plan = Plan { entries: vec![text("b.bean", "bean", &bean), text("x.funscript", "script", FUN)], ..plan };
    let err = go(&plan, true).unwrap_err();
    assert!(err.contains("b.bean holds a user folder in label"), "{err}");
  }

  #[test]
  fn stale_temp_files_of_ours_are_removed() {
    let d = dir("stale");
    for n in [".clip.paw.12-34.tmp", ".clip.paw.notours.tmp", "clip.paw.12-34.tmp"] {
      let f = File::create(d.join(n)).unwrap();
      f.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(2 * 86_400)).unwrap();
    }
    File::create(d.join(".new.paw.1-2.tmp")).unwrap();
    clear_stale(&d);
    let mut left = leftovers(&d);
    left.sort();
    assert_eq!(left, [".clip.paw.notours.tmp", ".new.paw.1-2.tmp", "clip.paw.12-34.tmp"]);
  }

  #[test]
  fn a_damaged_entry_is_not_copied() {
    let d = dir("damaged");
    let (pack, video) = first(&d);
    let mut b = fs::read(&pack).unwrap();
    let at = b.windows(video.len().min(64)).position(|w| w == &video[..64]).unwrap();
    b[at + 1000] ^= 0xff; // one byte of the video flipped inside the pack
    fs::write(&pack, &b).unwrap();
    let p = pack.to_string_lossy().into_owned();
    let plan = Plan { src: Some(p.clone()), dest: p, manifest: man(Some("t")), entries: vec![from("clip.mp4", "video"), from("clip.bean", "bean"), from("clip.funscript", "script")] };
    assert!(go(&plan, true).unwrap_err().contains("fails its checksum"));
    assert_eq!(fs::read(&pack).unwrap(), b);
  }

  #[test]
  fn this_computers_name_is_known_and_kept_out() {
    assert!(!computer().is_empty() && computer() == computer().to_lowercase());
    if computer().len() >= 3 {
      assert_eq!(private(&format!("made on {}", computer().to_uppercase())).as_deref(), Some("this computer's name"));
    }
  }

  #[test]
  fn names_and_private_text() {
    assert!(safe_name("clip.mp4") && safe_name("a/b.bean"));
    for n in ["", "/a", "a\\b", "c:x", "a/../b", "CON.mp4", "com1", "a.", "a ", "x?"] {
      assert!(!safe_name(n), "{n}");
    }
    assert!(private(r#"{"url":"https://example.com/x"}"#).is_none());
    assert!(private(r#""C:\\Users\\x""#).is_some());
    assert!(private("/home/someone/x").is_some());
    assert!(private("12:00:00").is_none());
    assert!(private("https://example.com/users/bob").is_none(), "a URL is not a folder");
    assert!(private("/Users/bob/x").is_some() && private("users\\bob").is_some());
    assert!(private("the users of it").is_none() && private("home/x").is_none());
  }
}
