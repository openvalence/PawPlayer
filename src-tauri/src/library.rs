// library.rs -- the library on the desktop: the folders he adds, scanned for items, and the index that caches the scan.
// It reads his folders and never writes to them. A pack gives its manifest and its beans and funscripts (small entries
// read by offset, never the video); a bean its header and channels; a funscript its points. Each file's facts are cached
// by path, size and modified time, so a rescan of an unchanged folder opens no file.
//
// The index is index.json plus thumbs/ in the app's local data folder (PAWPLAYER_DATA overrides it, for the tests). It is
// a cache: deleting it costs a rescan and loses only the folder list and `state` (the page's picks and positions).
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::{Mutex, MutexGuard};
use std::time::UNIX_EPOCH;

use crate::{ext, video_of, VIDEO};

thread_local! {
  /// Every file the scan opens goes through `open` and is counted here (per thread, as the scan runs on one), so a test
  /// can prove an unchanged rescan opens none.
  static OPENS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
fn open(p: &Path) -> std::io::Result<File> {
  OPENS.with(|n| n.set(n.get() + 1));
  File::open(p) // read only
}

/// How far the scan that runs is, for the page to show while it waits: files found, and packs and scripts read of those that
/// have to be. All 0 between scans.
static FOUND: AtomicUsize = AtomicUsize::new(0);
static READ: AtomicUsize = AtomicUsize::new(0);
static TO_READ: AtomicUsize = AtomicUsize::new(0);

/// A frame's file is its id and this. The width is in it, so a frame kept at 320 px (`<id>.jpg`) is taken again once.
const FRAME: &str = ".640.jpg";
const STRIP: usize = 64; // speed buckets per script, the card's strip
const TEXT_MAX: u64 = 16 << 20; // a bean or funscript larger than this is not read (paw.js's BEAN_MAX_BYTES)
const AXES: [(&str, &str); 17] = [
  ("stroke", "stroke"), ("surge", "surge"), ("sway", "sway"), ("twist", "twist"), ("roll", "roll"), ("pitch", "pitch"),
  ("vibrate", "vibrate"), ("vib", "vib"), ("pump", "pump"), ("l0", "stroke"), ("l1", "surge"), ("l2", "sway"),
  ("r0", "twist"), ("r1", "roll"), ("r2", "pitch"), ("v0", "vibrate"), ("v1", "pump"),
];

#[derive(Serialize, Deserialize, Clone, PartialEq, Default)]
pub struct Entry {
  size: u64,
  mtime: u64,
  /// when the scan first saw this path, ms since 1970: "date added"
  seen: u64,
  #[serde(default)]
  info: Value,
  /// a video's width and height, and a loose one's length and frame rate, from the page when it took the thumbnail
  #[serde(default)]
  facts: Value,
}

#[derive(Serialize, Deserialize, Default)]
pub struct Index {
  #[serde(default)]
  folders: Vec<String>,
  #[serde(default)]
  state: Value,
  #[serde(default)]
  files: HashMap<String, Entry>,
}

// ---- reading one file ----

/// A funscript's channel from its name: "scene.roll.funscript" is roll, anything else stroke (load.js channelOf).
fn channel_of(name: &str) -> &'static str {
  let n = name.to_lowercase();
  let stem = n.strip_suffix(".funscript").unwrap_or(&n);
  stem.rsplit_once('.').and_then(|(_, a)| AXES.iter().find(|x| x.0 == a)).map_or("stroke", |x| x.1)
}

/// Speed per bucket over [0, dur] in funscript units a second (play.js heatBuckets), and the average speed. Positions 0..1000.
fn motion(k: &[(f64, f64)], dur: f64) -> (Vec<u32>, f64) {
  let mut out = vec![0u32; STRIP];
  let mut dist = 0.0;
  if dur <= 0.0 {
    return (out, 0.0);
  }
  for w in k.windows(2) {
    let ((ta, a), (tb, b)) = (w[0], w[1]);
    if tb <= ta {
      continue;
    }
    dist += (b - a).abs();
    let ups = ((b - a).abs() * 100.0 / (tb - ta)).round() as u32;
    let n = STRIP as f64;
    let from = ((ta / dur) * n).floor().max(0.0) as usize;
    let to = (((tb / dur) * n).ceil() as usize).max(from + 1).min(STRIP);
    for x in out.iter_mut().take(to).skip(from) {
      *x = (*x).max(ups);
    }
  }
  (out, (dist * 100.0 / dur).round())
}

fn keys(v: &Value) -> Vec<(f64, f64)> {
  v.as_array().map_or(vec![], |a| a.iter().filter_map(|k| Some((k.get(0)?.as_f64()?, k.get(1)?.as_f64()?))).collect())
}

/// What a script says about itself: {kind, name, label?, author?, fingerprint?, axes, dur, strip, speed} or {kind, name, error}.
fn script_info(name: &str, text: &[u8]) -> Value {
  let bean = name.to_lowercase().ends_with(".bean");
  let kind = if bean { "bean" } else { "funscript" };
  let Ok(j) = serde_json::from_slice::<Value>(text) else { return json!({ "kind": kind, "name": name, "error": "not JSON" }) };
  if bean {
    let fp = &j["fingerprint"];
    let docs = j["documents"].as_array().cloned().unwrap_or_default();
    if j["format"] != "bean" || !fp.is_object() || docs.is_empty() {
      return json!({ "kind": kind, "name": name, "error": "not a bean" });
    }
    let mut axes: Vec<String> = vec![];
    for d in &docs {
      for c in d["paw"]["channels"].as_object().into_iter().flatten().map(|x| x.0) {
        if !axes.contains(c) {
          axes.push(c.clone());
        }
      }
    }
    // ponytail: the strip is the first document's stroke channel before its layers; the evaluated motion needs paw.js
    let ch = &docs[0]["paw"]["channels"];
    let k = keys(if ch["stroke"].is_array() { &ch["stroke"] } else { ch.as_object().and_then(|o| o.values().next()).unwrap_or(&Value::Null) });
    let dur = fp["durationMs"].as_f64().unwrap_or_else(|| k.last().map_or(0.0, |x| x.0));
    let (strip, speed) = motion(&k, dur);
    json!({ "kind": kind, "name": name, "label": j["label"], "author": j["author"], "fingerprint": fp, "axes": axes, "dur": dur, "strip": strip, "speed": speed })
  } else {
    let Some(actions) = j["actions"].as_array() else { return json!({ "kind": kind, "name": name, "error": "no actions" }) };
    let k: Vec<(f64, f64)> = actions.iter().filter_map(|a| Some((a["at"].as_f64()?, a["pos"].as_f64()? * 10.0))).collect();
    let dur = k.last().map_or(0.0, |x| x.0);
    let (strip, speed) = motion(&k, dur);
    let title = j["metadata"]["title"].as_str().filter(|t| !t.is_empty());
    json!({ "kind": kind, "name": name, "label": title, "axes": [channel_of(name)], "dur": dur, "strip": strip, "speed": speed })
  }
}

fn read_text(p: &Path, size: u64) -> Result<Vec<u8>, String> {
  if size > TEXT_MAX {
    return Err("larger than 16 MiB".into());
  }
  let mut b = vec![];
  open(p).and_then(|mut f| f.read_to_end(&mut b)).map_err(|e| e.to_string())?;
  Ok(b)
}

pub(crate) fn rd(f: &mut (impl Read + Seek), at: u64, n: usize) -> Result<Vec<u8>, String> {
  let mut b = vec![0; n];
  f.seek(SeekFrom::Start(at)).and_then(|_| f.read_exact(&mut b)).map_err(|_| "the file is cut short".to_string())?;
  Ok(b)
}
/// A little-endian integer of n bytes at o; an error past the end, so a damaged ZIP is refused, never a panic.
fn le(b: &[u8], o: usize, n: usize) -> Result<u64, String> {
  let x = o.checked_add(n).and_then(|e| b.get(o..e)).ok_or("the ZIP directory is damaged")?;
  Ok(x.iter().rev().fold(0u64, |a, &y| (a << 8) | y as u64))
}

/// A pack's ZIP directory: name -> (data start, size, CRC-32), STORED entries only (zip.js readZip, without the checks the player
/// makes when it opens the pack). Every offset is checked, so a damaged file gives an error.
pub(crate) fn zip_dir(f: &mut (impl Read + Seek), len: u64) -> Result<HashMap<String, (u64, u64, u32)>, String> {
  let bad = || "the ZIP directory is damaged".to_string();
  if len < 22 {
    return Err("it is not a ZIP file".into());
  }
  let tail_len = len.min(22 + 65535 + 20);
  let tail = rd(f, len - tail_len, tail_len as usize)?;
  let e = (0..=tail.len() - 22).rev().find(|&i| le(&tail, i, 4) == Ok(0x06054b50)).ok_or("it has no ZIP end record")?;
  let (mut count, mut cd_size, mut cd_at) = (le(&tail, e + 10, 2)?, le(&tail, e + 12, 4)?, le(&tail, e + 16, 4)?);
  if count == 0xffff || cd_size == 0xffffffff || cd_at == 0xffffffff {
    if e < 20 || le(&tail, e - 20, 4)? != 0x07064b50 {
      return Err("the ZIP64 end record is missing".into());
    }
    let z = rd(f, le(&tail, e - 12, 8)?, 56)?;
    (count, cd_size, cd_at) = (le(&z, 32, 8)?, le(&z, 40, 8)?, le(&z, 48, 8)?);
  }
  if cd_size > 64 << 20 {
    return Err("the ZIP directory is larger than 64 MiB".into());
  }
  let cd = rd(f, cd_at, cd_size as usize)?;
  let mut out = HashMap::new();
  let mut p = 0usize;
  for _ in 0..count {
    if le(&cd, p, 4)? != 0x02014b50 {
      return Err(bad());
    }
    let crc = le(&cd, p + 16, 4)? as u32;
    let (method, nl, xl, cl) = (le(&cd, p + 10, 2)?, le(&cd, p + 28, 2)? as usize, le(&cd, p + 30, 2)? as usize, le(&cd, p + 32, 2)? as usize);
    let (csize, mut size, mut lho) = (le(&cd, p + 20, 4)?, le(&cd, p + 24, 4)?, le(&cd, p + 42, 4)?);
    let name = String::from_utf8_lossy(cd.get(p + 46..p + 46 + nl).ok_or_else(bad)?).into_owned();
    let (mut x, end) = (p + 46 + nl, p + 46 + nl + xl);
    while x + 4 <= end {
      let n = le(&cd, x + 2, 2)? as usize;
      if le(&cd, x, 2)? == 1 {
        let field = cd.get(x + 4..x + 4 + n).filter(|_| x + 4 + n <= end).ok_or_else(bad)?;
        let mut y = 0;
        if size == 0xffffffff {
          size = le(field, y, 8)?;
          y += 8;
        }
        if csize == 0xffffffff {
          y += 8;
        }
        if lho == 0xffffffff {
          lho = le(field, y, 8)?;
        }
      }
      x += 4 + n;
    }
    if method == 0 {
      let lh = rd(f, lho, 30)?;
      let start = lho.checked_add(30 + le(&lh, 26, 2)? + le(&lh, 28, 2)?).ok_or_else(bad)?;
      if start.checked_add(size).map_or(true, |e| e > len) {
        return Err(format!("{name} runs past the end of the file"));
      }
      out.insert(name, (start, size, crc));
    }
    p += 46 + nl + xl + cl;
  }
  Ok(out)
}

/// A pack: its manifest, the video as the manifest describes it, and each bean and funscript. The video is never read.
fn pack_info(p: &Path, len: u64) -> Result<Value, String> {
  let mut f = open(p).map_err(|e| e.to_string())?;
  let dir = zip_dir(&mut f, len)?;
  let (at, size, _) = *dir.get("paw.json").or_else(|| dir.get("pawpack.json")).ok_or("it has no paw.json")?;
  if size > 64 << 20 {
    return Err("the manifest is larger than 64 MiB".into());
  }
  let m: Value = serde_json::from_slice(&rd(&mut f, at, size as usize)?).map_err(|_| "the manifest is not JSON")?;
  let files = m["files"].as_array().ok_or("the manifest lists no files")?;
  let mut scripts = vec![];
  let mut video = Value::Null;
  for e in files {
    let name = e["name"].as_str().unwrap_or("");
    match e["role"].as_str() {
      Some("bean" | "script") => scripts.push(match dir.get(name) {
        Some(&(at, size, _)) if size <= TEXT_MAX => script_info(name, &rd(&mut f, at, size as usize)?),
        _ => json!({ "kind": if name.ends_with(".bean") { "bean" } else { "funscript" }, "name": name, "error": "missing or too large" }),
      }),
      Some("video") => {
        let v = &m["video"];
        video = json!({ "name": name, "durationMs": v["durationMs"], "fps": v["fps"], "size": e["size"], "sha256": e["sha256"] });
      }
      _ => {}
    }
  }
  let text = |k: &str| m[k].as_str().map(str::trim).filter(|t| !t.is_empty()).map(String::from);
  let list = |k: &str| -> Vec<String> { m[k].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).map(String::from).collect()).unwrap_or_default() };
  // the 2.1 details: tags, the artist and the characters, for the card, search and the filters
  Ok(json!({ "created": m["created"], "title": text("title"), "tags": list("tags"), "artist": text("artist"), "characters": list("characters"),
    "video": video, "scripts": scripts }))
}

/// pack_info for edit.rs's tests.
#[cfg(test)]
pub fn tests_pack_info(p: &Path) -> Value {
  pack_info(p, fs::metadata(p).unwrap().len()).unwrap()
}

/// file_info, and a file whose reading panics is that file's error, never the scan's.
fn safe_info(p: &Path, size: u64) -> Value {
  std::panic::catch_unwind(|| file_info(p, size)).unwrap_or_else(|_| json!({ "error": "the file could not be read" }))
}

fn file_info(p: &Path, size: u64) -> Value {
  let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
  match ext(p).as_str() {
    "paw" | "pawpack" => pack_info(p, size).unwrap_or_else(|e| json!({ "error": e })),
    "bean" | "funscript" => read_text(p, size).map_or_else(|e| json!({ "kind": ext(p), "name": name, "error": e }), |b| script_info(name, &b)),
    _ => Value::Null, // a video is never opened
  }
}

// ---- the scan ----

struct Found {
  path: PathBuf,
  size: u64,
  mtime: u64,
}

/// Each folder under root, with its files; symlinks and junctions are not followed.
fn walk(root: &Path, each: &mut impl FnMut(Vec<Found>)) {
  let mut stack = vec![root.to_path_buf()];
  while let Some(d) = stack.pop() {
    let Ok(rd) = fs::read_dir(&d) else { continue };
    let mut files = vec![];
    for e in rd.flatten() {
      let Ok(t) = e.file_type() else { continue };
      if t.is_symlink() {
        continue;
      }
      if t.is_dir() {
        stack.push(e.path());
      } else if let Ok(m) = e.metadata() {
        // the size and time come from the folder listing, so no file is opened here
        let mtime = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        files.push(Found { path: e.path(), size: m.len(), mtime });
      }
    }
    each(files);
  }
}

fn now() -> u64 {
  std::time::SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}
fn fname(p: &Path) -> String {
  p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string()
}
fn stem(p: &Path) -> String {
  p.file_stem().and_then(|n| n.to_str()).unwrap_or("").to_string()
}
/// The thumbnail's file name: the video (or pack) as it is now, so a changed file gets a new frame.
pub fn thumb_id(path: &str, size: u64, mtime: u64) -> String {
  let mut h: u64 = 0xcbf29ce484222325; // FNV-1a
  for b in format!("{path}|{size}|{mtime}").bytes() {
    h = (h ^ b as u64).wrapping_mul(0x100000001b3);
  }
  format!("{h:016x}")
}
/// The name a script with no video is grouped by: "a.bean", "a.funscript" and "a.roll.funscript" are "a".
fn orphan_key(p: &Path) -> String {
  let n = fname(p).to_lowercase();
  if let Some(s) = n.strip_suffix(".bean") {
    return s.into();
  }
  let s = n.strip_suffix(".funscript").unwrap_or(&n);
  match s.rsplit_once('.') {
    Some((a, b)) if AXES.iter().any(|x| x.0 == b) => a.into(),
    _ => s.into(),
  }
}

/// A path as two are compared: on Windows any case and either slash; elsewhere as it is, since a.paw and A.paw are two files.
// ponytail: macOS volumes usually ignore case, so one folder typed two ways there counts as two; its picker gives one spelling
pub(crate) fn norm(p: &str) -> String {
  if cfg!(windows) {
    p.replace('/', "\\").to_lowercase().trim_end_matches('\\').to_string()
  } else {
    p.trim_end_matches('/').to_string()
  }
}
/// inner is outer or a folder inside it.
pub fn within(inner: &str, outer: &str) -> bool {
  let (i, o) = (norm(inner), norm(outer));
  i == o || i.starts_with(&format!("{o}{}", std::path::MAIN_SEPARATOR))
}
/// The folders to walk: each once, and none that is inside another, so no file is listed twice.
fn roots(folders: &[String]) -> Vec<&String> {
  folders.iter().enumerate().filter(|&(n, f)| !folders.iter().enumerate().any(|(m, g)| m != n && within(f, g) && (norm(f) != norm(g) || m < n))).map(|x| x.1).collect()
}

/// A scan's result: the items, the paths of the videos with no script (which are no items), the cache as it is after the
/// scan, and the folders that could not be read.
pub struct Scan {
  pub items: Vec<Value>,
  pub bare: Vec<String>,
  pub cache: HashMap<String, Entry>,
  pub offline: Vec<String>,
}

/// Scripts with no video of their name beside them, and the video each belongs to in another of the folders: script -> video.
/// A bean goes to the one video as large as the file it was made for, byte for byte. Any script goes to the video whose name
/// starts its own (video_of) when there is one such video; a name under 4 letters ("1.mp4") says too little. A script whose
/// file name the video already has beside it, or got from another folder, stays by itself.
fn elsewhere(dirs: &[(&String, bool, Vec<Found>)], mut size_of: impl FnMut(&Found) -> Option<u64>) -> HashMap<PathBuf, PathBuf> {
  let is_video = |f: &&Found| VIDEO.contains(&ext(&f.path).as_str());
  let is_script = |f: &&Found| matches!(ext(&f.path).as_str(), "bean" | "funscript");
  let mut by_stem: HashMap<String, Vec<&Found>> = HashMap::new();
  let mut by_size: HashMap<u64, Vec<&Found>> = HashMap::new();
  let mut taken: HashSet<(PathBuf, String)> = HashSet::new();
  let mut alone = vec![];
  for (_, _, files) in dirs {
    let videos: Vec<PathBuf> = files.iter().filter(is_video).map(|f| f.path.clone()).collect();
    for f in files.iter().filter(is_video) {
      by_stem.entry(stem(&f.path).to_lowercase()).or_default().push(f);
      by_size.entry(f.size).or_default().push(f);
    }
    for f in files.iter().filter(is_script) {
      match video_of(&f.path, &videos) {
        Some(v) => drop(taken.insert((v.clone(), fname(&f.path).to_lowercase()))),
        None => alone.push(f),
      }
    }
  }
  let one = |l: Option<&Vec<&Found>>| l.filter(|l| l.len() == 1).map(|l| l[0].path.clone());
  let mut out = HashMap::new();
  for f in alone {
    let name = fname(&f.path).to_lowercase();
    // the longest name first: "scene.part2.funscript" is scene.part2.mp4's before scene.mp4's
    let named = || name.rmatch_indices('.').map(|(i, _)| &name[..i]).filter(|s| s.chars().count() >= 4).find_map(|s| by_stem.get(s)).and_then(|l| one(Some(l)));
    let video = size_of(f).filter(|&n| n > 0).and_then(|n| one(by_size.get(&n))).or_else(named);
    if let Some(v) = video.filter(|v| taken.insert((v.clone(), name.clone()))) {
      out.insert(f.path.clone(), v);
    }
  }
  out
}

/// The library's items from the folders. `old` is the cache before the scan; a file whose size and modified time are
/// unchanged is not opened. A folder that cannot be read now (a drive that is off, a share that is down) keeps its items
/// as the cache has them, marked offline. `thumbs` are the thumbnail ids on disk.
pub fn scan(folders: &[String], old: &HashMap<String, Entry>, thumbs: &HashSet<String>) -> Scan {
  let mut cache: HashMap<String, Entry> = HashMap::new();
  let mut items = vec![];
  let mut bare = vec![];
  let mut offline_roots = vec![];
  let t = now();
  let roots = roots(folders);
  let mut all: Vec<(&String, bool, Vec<Found>)> = vec![];
  for &root in &roots {
    let offline = fs::read_dir(root).is_err();
    let mut dirs: Vec<Vec<Found>> = vec![];
    if offline {
      offline_roots.push(root.clone());
      let mut by_dir: BTreeMap<PathBuf, Vec<Found>> = BTreeMap::new();
      for (k, e) in old.iter().filter(|(k, _)| within(k, root)) {
        let path = PathBuf::from(k);
        by_dir.entry(path.parent().map(Path::to_path_buf).unwrap_or_default()).or_default().push(Found { path, size: e.size, mtime: e.mtime });
      }
      dirs = by_dir.into_values().collect();
    } else {
      walk(Path::new(root), &mut |files| {
        FOUND.fetch_add(files.len(), Relaxed);
        dirs.push(files)
      });
    }
    all.extend(dirs.into_iter().map(|files| (root, offline, files)));
  }
  // what the cache has of a file, when the file is as it was. A pack read before the index kept its tags is read again, once
  let kept = |f: &Found, key: &str| old.get(key).filter(|o| o.size == f.size && o.mtime == f.mtime && !(o.info.get("created").is_some() && o.info.get("tags").is_none()));
  let reads = |f: &Found| matches!(ext(&f.path).as_str(), "paw" | "pawpack" | "bean" | "funscript");
  TO_READ.store(all.iter().flat_map(|(_, _, files)| files).filter(|f| reads(f) && kept(f, &f.path.to_string_lossy()).is_none()).count(), Relaxed);
  let mut fact = |f: &Found| -> Entry {
    let key = f.path.to_string_lossy().into_owned();
    if let Some(e) = cache.get(&key) {
      return e.clone();
    }
    let e = kept(f, &key).cloned().unwrap_or_else(|| {
      READ.fetch_add(reads(f) as usize, Relaxed);
      Entry { size: f.size, mtime: f.mtime, seen: old.get(&key).map_or(t, |o| o.seen), info: safe_info(&f.path, f.size), facts: Value::Null }
    });
    cache.insert(key, e.clone());
    e
  };
  let moved = elsewhere(&all, |f| fact(f).info["fingerprint"]["size"].as_u64());
  let mut guests: HashMap<&PathBuf, Vec<&Found>> = HashMap::new();
  for f in all.iter().flat_map(|(_, _, files)| files) {
    if let Some(v) = moved.get(&f.path) {
      guests.entry(v).or_default().push(f);
    }
  }
  for (root, offline, files) in &all {
    let kind = |f: &Found| ext(&f.path);
    let videos: Vec<PathBuf> = files.iter().filter(|f| VIDEO.contains(&kind(f).as_str())).map(|f| f.path.clone()).collect();
    // every video is kept in the cache (never opened), so its length survives a time with no script beside it
    for f in files.iter().filter(|f| VIDEO.contains(&kind(f).as_str())) {
      fact(f);
    }
    let mut by_video: BTreeMap<PathBuf, Vec<&Found>> = BTreeMap::new();
    let mut orphans: BTreeMap<String, Vec<&Found>> = BTreeMap::new();
    for f in files.iter().filter(|f| matches!(kind(f).as_str(), "bean" | "funscript")) {
      match video_of(&f.path, &videos) {
        Some(v) => by_video.entry(v.clone()).or_default().push(f),
        None if moved.contains_key(&f.path) => {}
        None => orphans.entry(orphan_key(&f.path)).or_default().push(f),
      }
    }
    for v in &videos {
      if let Some(g) = guests.get(v) {
        by_video.entry(v.clone()).or_default().extend(g.iter().copied());
      }
    }
    let base = |f: &Found, e: &Entry| {
      let path = f.path.to_string_lossy().into_owned();
      let id = thumb_id(&path, f.size, f.mtime);
      json!({ "path": path, "folder": root, "title": stem(&f.path), "added": e.seen, "size": f.size,
        "thumbId": id, "thumb": thumbs.contains(&id), "offline": offline })
    };
    for f in files.iter().filter(|f| matches!(kind(f).as_str(), "paw" | "pawpack")) {
      let e = fact(f);
      let mut it = base(f, &e);
      let i = &e.info;
      it["kind"] = "pack".into();
      // the title in its manifest (paw.json, 2.1), else its video's entry name (spec/paw.md) without the extension, else
      // the file name without .paw. A funscript's metadata title is never the pack's
      if let Some(t) = i["title"].as_str() {
        it["title"] = t.into();
      } else if let Some(v) = i["video"]["name"].as_str() {
        it["title"] = stem(Path::new(v)).into();
      }
      it["key"] = format!("paw:{}:{}", fname(&f.path), i["created"].as_str().unwrap_or("")).into();
      it["paths"] = json!([it["path"]]);
      it["names"] = json!([fname(&f.path)]);
      it["video"] = i["video"].clone();
      if it["video"].is_object() {
        for k in ["width", "height"] {
          if !e.facts[k].is_null() {
            it["video"][k] = e.facts[k].clone();
          }
        }
      }
      for k in ["tags", "artist", "characters"] {
        if !i[k].is_null() {
          it[k] = i[k].clone();
        }
      }
      it["scripts"] = if i["scripts"].is_array() { i["scripts"].clone() } else { json!([]) };
      if i["error"].is_string() {
        it["error"] = i["error"].clone();
      }
      // the page and the index name files by text, which this name is not (a Linux file name is any bytes)
      if f.path.to_str().is_none() {
        it["error"] = "Its file name or folder name is not valid Unicode, so it can't be opened. Rename it.".into();
      }
      if i["video"].is_null() {
        it["thumbId"] = Value::Null;
      }
      items.push(it);
    }
    bare.extend(videos.iter().filter(|v| !by_video.contains_key(*v)).map(|v| v.to_string_lossy().into_owned()));
    for (v, mut scripts) in by_video {
      let Some(vf) = files.iter().find(|f| f.path == v) else { continue };
      let e = fact(vf);
      scripts.sort_by_key(|s| (kind(s) != "bean", fname(&s.path)));
      let infos: Vec<Value> = scripts.iter().map(|s| fact(s).info).collect();
      let mut it = base(vf, &e);
      it["kind"] = "video".into();
      it["key"] = format!("video:{}:{}", fname(&v), vf.size).into();
      // funscripts first and the video last, as a launch argument brings them (lib.rs companions)
      let mut paths: Vec<String> = scripts.iter().rev().map(|s| s.path.to_string_lossy().into_owned()).collect();
      paths.push(it["path"].as_str().unwrap_or("").into());
      it["paths"] = json!(paths);
      it["names"] = json!(std::iter::once(fname(&v)).chain(scripts.iter().map(|s| fname(&s.path))).collect::<Vec<_>>());
      let mut video = json!({ "name": fname(&v), "size": vf.size });
      if let Some(o) = e.facts.as_object() {
        for (k, x) in o {
          video[k] = x.clone();
        }
      }
      it["video"] = video;
      it["scripts"] = json!(infos);
      items.push(it);
    }
    for (_, mut scripts) in orphans {
      scripts.sort_by_key(|s| fname(&s.path));
      let entries: Vec<Entry> = scripts.iter().map(|s| fact(s)).collect();
      let infos: Vec<Value> = entries.iter().map(|e| e.info.clone()).collect();
      let first = scripts[0];
      let mut it = base(first, &entries[0]);
      it["kind"] = "script".into();
      it["key"] = format!("script:{}", fname(&first.path)).into();
      it["title"] = orphan_title(&first.path).into();
      it["paths"] = json!(scripts.iter().map(|s| s.path.to_string_lossy().into_owned()).collect::<Vec<_>>());
      it["names"] = json!(scripts.iter().map(|s| fname(&s.path)).collect::<Vec<_>>());
      it["video"] = Value::Null;
      it["thumbId"] = Value::Null;
      it["scripts"] = json!(infos);
      items.push(it);
    }
  }
  Scan { items, bare, cache, offline: offline_roots }
}

fn orphan_title(p: &Path) -> String {
  let n = fname(p);
  n.get(..orphan_key(p).len()).unwrap_or(&n).to_string()
}

// ---- the index on disk, and the commands ----

pub struct Lib {
  dir: PathBuf,
  index: Mutex<Index>,
  scanning: Mutex<()>,
  /// the paths of the last scan's items: with `picked`, the only ones `files` hands the page and an edit reads
  allowed: Mutex<HashSet<String>>,
  /// files named on the command line, picked in a file dialog or saved by an edit (edit.rs)
  picked: Mutex<HashSet<String>>,
  /// the path the last Save as dialog returned, used by the next save only (edit.rs dest_rule)
  save_as: Mutex<Option<String>>,
}

/// A lock that a panic elsewhere does not leave poisoned for every later scan.
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
  m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Lib {
  /// The app's local data folder the index is in (PAWPLAYER_DATA in tests).
  pub fn dir(&self) -> &Path {
    &self.dir
  }
  pub fn new(dir: PathBuf) -> Lib {
    let index = fs::read(dir.join("index.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    Lib { dir, index: Mutex::new(index), scanning: Mutex::new(()), allowed: Mutex::new(HashSet::new()), picked: Mutex::new(HashSet::new()), save_as: Mutex::new(None) }
  }
  fn save(&self, i: &Index) -> Result<(), String> {
    fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
    let tmp = self.dir.join("index.json.tmp");
    let write = || -> std::io::Result<()> {
      let mut f = File::create(&tmp)?;
      std::io::Write::write_all(&mut f, &serde_json::to_vec(i)?)?;
      f.sync_all() // on disk before the rename, so a crash leaves the old index or the new one
    };
    write().map_err(|e| e.to_string())?;
    fs::rename(&tmp, self.dir.join("index.json")).map_err(|e| e.to_string())
  }
  fn thumbs(&self) -> PathBuf {
    self.dir.join("thumbs")
  }
  /// {folders, offline, state, items, bare}: the folders scanned now, the cache updated and saved when it changed.
  pub fn scan(&self) -> Result<Value, String> {
    let _one = lock(&self.scanning);
    let (folders, old) = {
      let i = lock(&self.index);
      (i.folders.clone(), i.files.clone())
    };
    let thumbs: HashSet<String> = fs::read_dir(self.thumbs())
      .map(|d| d.flatten().filter_map(|e| e.file_name().to_str()?.strip_suffix(FRAME).map(String::from)).collect())
      .unwrap_or_default();
    let r = scan(&folders, &old, &thumbs);
    for n in [&FOUND, &READ, &TO_READ] {
      n.store(0, Relaxed);
    }
    self.finish(r)
  }
  /// A scan into the index. A video's facts saved while the scan ran (thumb_save) are kept: the scan began from the
  /// cache as it was before them.
  fn finish(&self, mut r: Scan) -> Result<Value, String> {
    let mut i = lock(&self.index);
    for (k, e) in r.cache.iter_mut().filter(|(_, e)| e.facts.is_null()) {
      if let Some(o) = i.files.get(k).filter(|o| o.size == e.size && o.mtime == e.mtime) {
        e.facts = o.facts.clone();
      }
    }
    *lock(&self.allowed) = r.items.iter().flat_map(|it| it["paths"].as_array().cloned().unwrap_or_default()).filter_map(|p| p.as_str().map(String::from)).collect();
    if r.cache != i.files {
      i.files = r.cache;
      self.save(&i)?;
    }
    Ok(json!({ "folders": i.folders, "offline": r.offline, "state": i.state, "items": r.items, "bare": r.bare }))
  }
  /// The page may ask for this path's file: it belongs to an item of the last scan, or it was opened or picked.
  pub fn allowed(&self, path: &str) -> bool {
    lock(&self.allowed).contains(path) || lock(&self.picked).contains(path)
  }
  /// Paths opened from the command line, picked in a dialog or written by a save: the page may read and edit them.
  pub fn allow(&self, paths: impl IntoIterator<Item = String>) {
    lock(&self.picked).extend(paths);
  }
  /// The path a Save as dialog returned; the next save may write there, and replace a file there.
  pub fn set_save_as(&self, path: Option<String>) {
    *lock(&self.save_as) = path;
  }
  pub fn take_save_as(&self) -> Option<String> {
    lock(&self.save_as).take()
  }
  /// A folder added, unless it is in the library already, inside a folder that is, or holds one.
  pub fn add_folder(&self, p: String) -> Result<(), String> {
    let mut i = lock(&self.index);
    if let Some(g) = i.folders.iter().find(|g| within(&p, g)) {
      return Err(if norm(g) == norm(&p) { format!("{p} is in the library already.") } else { format!("{p} is inside {g}, which is in the library already.") });
    }
    if let Some(g) = i.folders.iter().find(|g| within(g, &p)) {
      return Err(format!("{p} holds {g}, which is in the library already. Remove {g} first."));
    }
    i.folders.push(p);
    self.save(&i)
  }
  /// {folders, state} as the index has them, with no scan, so a file opened at launch gets its pick at once; scan: how far
  /// the one that runs is, {found, read, of}.
  pub fn index(&self) -> Value {
    let i = lock(&self.index);
    json!({ "folders": i.folders, "state": i.state, "scan": { "found": FOUND.load(Relaxed), "read": READ.load(Relaxed), "of": TO_READ.load(Relaxed) } })
  }
  pub fn set_folders(&self, f: impl FnOnce(&mut Vec<String>)) -> Result<(), String> {
    let mut i = lock(&self.index);
    f(&mut i.folders);
    self.save(&i)
  }
  pub fn set_state(&self, state: Value) -> Result<(), String> {
    let mut i = lock(&self.index);
    i.state = state;
    self.save(&i)
  }
  /// A thumbnail and the video's facts (width and height, a loose one's length and frame rate), kept with the file's cache entry.
  pub fn save_thumb(&self, id: &str, path: &str, facts: Value, jpeg: &[u8]) -> Result<(), String> {
    if !id.chars().all(|c| c.is_ascii_hexdigit()) {
      return Err("bad thumbnail id".into());
    }
    fs::create_dir_all(self.thumbs()).map_err(|e| e.to_string())?;
    fs::write(self.thumbs().join(format!("{id}{FRAME}")), jpeg).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(self.thumbs().join(format!("{id}.jpg"))); // the 320 px one, if there was one
    let mut i = lock(&self.index);
    match i.files.get_mut(path) {
      Some(e) if !facts.is_null() => {
        e.facts = facts;
        self.save(&i)
      }
      _ => Ok(()),
    }
  }
  pub fn thumb(&self, id: &str) -> Result<Vec<u8>, String> {
    if !id.chars().all(|c| c.is_ascii_hexdigit()) {
      return Err("bad thumbnail id".into());
    }
    fs::read(self.thumbs().join(format!("{id}{FRAME}"))).map_err(|e| e.to_string())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  /// The fixture's real files (e2e/fixture.mjs, built by npm test into e2e/.out).
  fn fixture(name: &str) -> Vec<u8> {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../e2e/.out").join(name);
    fs::read(&p).unwrap_or_else(|_| panic!("no {}: run npm test first, it builds the fixture", p.display()))
  }
  fn folder(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("pawplayer-lib-{}-{tag}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(d.join("sub")).unwrap();
    let w = |n: &str, b: &[u8]| fs::write(d.join(n), b).unwrap();
    w("clip.paw", &fixture("clip.paw"));
    w("scene.mp4", &fixture("clip.mp4"));
    w("scene.bean", &fixture("clip.bean"));
    w("scene.roll.funscript", &fixture("clip.funscript"));
    w("novideo.mp4", b"not scanned");
    w("sub/alone.funscript", &fixture("clip.funscript"));
    w("sub/alone.roll.funscript", &fixture("clip.funscript"));
    w("sub/broken.bean", b"{ not json");
    w("notes.txt", b"x");
    d
  }
  /// Every file and folder under d with its size and modified time, to prove the scan changed nothing.
  fn listing(d: &Path) -> Vec<(PathBuf, u64, std::time::SystemTime)> {
    let mut out = vec![];
    let mut stack = vec![d.to_path_buf()];
    while let Some(x) = stack.pop() {
      for e in fs::read_dir(&x).unwrap().flatten() {
        // a folder's own time in its parent's listing is updated lazily by NTFS, so folders are compared by name only
        let m = fs::metadata(e.path()).unwrap();
        if m.is_dir() {
          stack.push(e.path());
          out.push((e.path(), 0, UNIX_EPOCH));
        } else {
          out.push((e.path(), m.len(), m.modified().unwrap()));
        }
      }
    }
    out.sort();
    out
  }
  fn by_kind<'a>(items: &'a [Value], kind: &str) -> Vec<&'a Value> {
    items.iter().filter(|i| i["kind"] == kind).collect()
  }

  #[test]
  fn scripts_in_another_folder_go_with_their_video() {
    let d = std::env::temp_dir().join(format!("pawplayer-lib-{}-apart", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    let (v, s) = (d.join("videos"), d.join("scripts"));
    fs::create_dir_all(v.join("old")).unwrap();
    fs::create_dir_all(s.join("more")).unwrap();
    let (mp4, bean, fun) = (fixture("clip.mp4"), String::from_utf8(fixture("clip.bean")).unwrap(), fixture("clip.funscript"));
    fs::write(v.join("Scene One.mp4"), &mp4).unwrap();
    fs::write(v.join("Scene One.part2.mp4"), b"part 2").unwrap();
    fs::write(v.join("1.mp4"), b"one").unwrap();
    fs::write(v.join("twice.mp4"), b"twice").unwrap();
    fs::write(v.join("old/twice.mp4"), b"twice, another").unwrap();
    fs::write(v.join("Beside.mp4"), b"beside!").unwrap();
    fs::write(v.join("Beside.funscript"), &fun).unwrap();
    for n in ["scene one.funscript", "Scene One.roll.funscript", "Scene One.part2.funscript", "1.funscript", "twice.funscript", "Beside.funscript"] {
      fs::write(s.join(n), &fun).unwrap();
    }
    // a bean of another name, made for a file as large as Scene One.mp4
    let mut b: Value = serde_json::from_str(&bean).unwrap();
    b["fingerprint"]["size"] = mp4.len().into();
    fs::write(s.join("more/renamed.bean"), b.to_string()).unwrap();
    let folders = [&v, &s].map(|p| p.to_string_lossy().into_owned());
    let first = scan(&folders, &HashMap::new(), &HashSet::new());
    let names = |title: &str| -> Vec<String> {
      first.items.iter().filter(|i| i["title"] == title && i["kind"] == "video").flat_map(|i| i["names"].as_array().unwrap().iter().skip(1).map(|n| n.as_str().unwrap().to_string()).collect::<Vec<_>>()).collect()
    };
    let mut one = names("Scene One");
    one.sort();
    assert_eq!(one, ["Scene One.roll.funscript", "renamed.bean", "scene one.funscript"]);
    assert_eq!(names("Scene One.part2"), ["Scene One.part2.funscript"], "the longest name wins");
    assert_eq!(names("Beside"), ["Beside.funscript"], "the one beside it, once");
    let mut alone: Vec<&str> = by_kind(&first.items, "script").iter().map(|i| i["title"].as_str().unwrap()).collect();
    alone.sort();
    assert_eq!(alone, ["1", "Beside", "twice"], "too short a name, taken already, two videos of the name");
    let paths = first.items.iter().find(|i| i["title"] == "Scene One").unwrap()["paths"].as_array().unwrap().clone();
    assert!(paths.last().unwrap().as_str().unwrap().ends_with("Scene One.mp4"), "the video is last");
    // again, unchanged: the same items and no file opened
    let n = OPENS.with(|x| x.get());
    let again = scan(&folders, &first.cache, &HashSet::new());
    assert_eq!(OPENS.with(|x| x.get()), n);
    assert_eq!(again.items, first.items);
    fs::remove_dir_all(&d).unwrap();
  }

  #[test]
  fn items_from_a_folder_and_nothing_written() {
    let d = folder("items");
    let before = listing(&d);
    let Scan { items, bare, cache, offline } = scan(&[d.to_string_lossy().into_owned()], &HashMap::new(), &HashSet::new());
    assert!(offline.is_empty());
    assert_eq!(listing(&d), before, "the scan wrote nothing into the folder");
    assert_eq!(bare.len(), 1, "a video with no script is named, not listed");
    assert!(bare[0].ends_with("novideo.mp4"));

    let pack = by_kind(&items, "pack");
    assert_eq!(pack.len(), 1);
    let p = pack[0];
    assert_eq!(p["key"], "paw:clip.paw:2026-12-14T12:00:00.000Z");
    assert_eq!(p["video"]["durationMs"], 4004);
    let names: Vec<&str> = p["scripts"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["clip.bean", "clip.nohash.bean", "clip.funscript", "clip.roll.funscript"]);
    assert_eq!(p["scripts"][0]["label"], "fixture cut");
    assert_eq!(p["scripts"][0]["axes"], json!(["roll", "stroke"]));
    assert_eq!(p["scripts"][3]["axes"], json!(["roll"]));
    assert_eq!(p["scripts"][2]["strip"].as_array().unwrap().len(), STRIP);
    assert!(p["scripts"][2]["speed"].as_f64().unwrap() > 0.0);

    let v = by_kind(&items, "video");
    assert_eq!(v.len(), 1, "a video with no script is not listed");
    assert_eq!(v[0]["title"], "scene");
    assert_eq!(v[0]["names"], json!(["scene.mp4", "scene.bean", "scene.roll.funscript"]));
    assert!(v[0]["paths"][2].as_str().unwrap().ends_with("scene.mp4"));
    assert_eq!(v[0]["scripts"][1]["axes"], json!(["roll"]));
    assert!(v[0]["thumbId"].is_string());

    let s = by_kind(&items, "script");
    let titles: Vec<&str> = s.iter().map(|i| i["title"].as_str().unwrap()).collect();
    assert_eq!(titles.len(), 2);
    assert!(titles.contains(&"alone") && titles.contains(&"broken"));
    let alone = s.iter().find(|i| i["title"] == "alone").unwrap();
    assert_eq!(alone["key"], "script:alone.funscript");
    assert_eq!(alone["scripts"].as_array().unwrap().len(), 2);
    let broken = s.iter().find(|i| i["title"] == "broken").unwrap();
    assert_eq!(broken["scripts"][0]["error"], "not JSON");
    assert!(cache.keys().all(|k| !k.ends_with("notes.txt")), "a file that is not a pack, script or video is not cached");
  }

  /// The files f opened.
  fn opens(f: impl FnOnce()) -> usize {
    let a = OPENS.with(|n| n.get());
    f();
    OPENS.with(|n| n.get()) - a
  }

  #[test]
  fn an_unchanged_rescan_opens_no_file() {
    let d = folder("cache");
    let data = std::env::temp_dir().join(format!("pawplayer-lib-{}-data", std::process::id()));
    let _ = fs::remove_dir_all(&data);
    let lib = Lib::new(data.clone());
    lib.set_folders(|f| f.push(d.to_string_lossy().into_owned())).unwrap();
    let mut first = Value::Null;
    assert!(opens(|| first = lib.scan().unwrap()) >= 5, "the first scan reads the pack and the scripts");
    let saved = fs::metadata(data.join("index.json")).unwrap().modified().unwrap();
    let mut again = Value::Null;
    assert_eq!(opens(|| again = lib.scan().unwrap()), 0, "an unchanged rescan opens no file");
    assert_eq!(first, again);
    assert_eq!(fs::metadata(data.join("index.json")).unwrap().modified().unwrap(), saved, "and saves no index");
    // the index on disk is the cache: a new Lib from it opens nothing either
    assert_eq!(opens(|| again = Lib::new(data.clone()).scan().unwrap()), 0);
    assert_eq!(first["items"], again["items"]);
    // a changed bean is read again, and only it
    std::thread::sleep(std::time::Duration::from_millis(20));
    fs::write(d.join("scene.bean"), fixture("clip.bean")).unwrap();
    assert_eq!(opens(|| { lib.scan().unwrap(); }), 1, "only the changed file is opened");
  }

  #[test]
  fn overlapping_folders_list_each_file_once() {
    let d = folder("overlap");
    let (outer, sub) = (d.to_string_lossy().into_owned(), d.join("sub").to_string_lossy().into_owned());
    let again = if cfg!(windows) { outer.to_uppercase() + "\\" } else { outer.clone() + "/" };
    for folders in [vec![outer.clone(), sub.clone()], vec![sub.clone(), outer.clone()], vec![outer.clone(), again.clone()]] {
      let r = scan(&folders, &HashMap::new(), &HashSet::new());
      let mut paths: Vec<&str> = r.items.iter().map(|i| i["path"].as_str().unwrap()).collect();
      let n = paths.len();
      paths.sort();
      paths.dedup();
      assert_eq!(paths.len(), n, "no item twice for {folders:?}");
      assert_eq!(n, 4, "the pack, the video, alone and broken");
    }
    let data = std::env::temp_dir().join(format!("pawplayer-lib-{}-overlap-data", std::process::id()));
    let _ = fs::remove_dir_all(&data);
    let lib = Lib::new(data);
    lib.add_folder(outer.clone()).unwrap();
    assert!(lib.add_folder(sub.clone()).unwrap_err().contains("is inside"));
    assert!(lib.add_folder(again).unwrap_err().contains("in the library already"));
    lib.set_folders(|f| *f = vec![sub.clone()]).unwrap();
    assert!(lib.add_folder(outer).unwrap_err().contains("holds"));
  }

  /// A Lib on a new data folder, scanning d.
  fn lib_on(d: &Path, tag: &str) -> Lib {
    let data = std::env::temp_dir().join(format!("pawplayer-lib-{}-{tag}-data", std::process::id()));
    let _ = fs::remove_dir_all(&data);
    let lib = Lib::new(data);
    lib.add_folder(d.to_string_lossy().into_owned()).unwrap();
    lib
  }
  fn video_facts(v: &Value) -> Value {
    v["items"].as_array().unwrap().iter().find(|i| i["kind"] == "video").map_or(Value::Null, |i| i["video"]["durationMs"].clone())
  }

  #[test]
  fn facts_saved_during_a_scan_are_kept() {
    let d = folder("race");
    let lib = lib_on(&d, "race");
    lib.scan().unwrap();
    let video = d.join("scene.mp4").to_string_lossy().into_owned();
    // a scan that began before the thumbnail was saved, and finishes after it
    let (folders, old) = {
      let i = lock(&lib.index);
      (i.folders.clone(), i.files.clone())
    };
    let late = scan(&folders, &old, &HashSet::new());
    lib.save_thumb("ab", &video, json!({ "durationMs": 4004, "fps": [30000, 1001] }), b"jpeg").unwrap();
    lib.finish(late).unwrap();
    assert_eq!(video_facts(&lib.scan().unwrap()), 4004);
  }

  #[test]
  fn an_offline_folder_keeps_its_items_and_a_lone_video_its_facts() {
    let d = folder("offline");
    let lib = lib_on(&d, "offline");
    let first = lib.scan().unwrap();
    let video = d.join("scene.mp4").to_string_lossy().into_owned();
    lib.save_thumb("ab", &video, json!({ "durationMs": 4004 }), b"jpeg").unwrap();
    // the folder is gone for a while (a drive that is off): its items stay, marked offline, with their dates added
    let away = d.with_extension("away");
    let _ = fs::remove_dir_all(&away);
    fs::rename(&d, &away).unwrap();
    let mut off = Value::Null;
    assert_eq!(opens(|| off = lib.scan().unwrap()), 0);
    assert_eq!(off["offline"], json!([d.to_string_lossy()]));
    let keys = |v: &Value| v["items"].as_array().unwrap().iter().map(|i| (i["key"].clone(), i["added"].clone())).collect::<Vec<_>>();
    let mut a = keys(&first);
    let mut b = keys(&off);
    a.sort_by_key(|x| x.0.to_string());
    b.sort_by_key(|x| x.0.to_string());
    assert_eq!(a, b);
    assert!(off["items"].as_array().unwrap().iter().all(|i| i["offline"] == true));
    assert_eq!(video_facts(&off), 4004);
    fs::rename(&away, &d).unwrap();
    let back = lib.scan().unwrap();
    assert!(back["offline"].as_array().unwrap().is_empty());
    assert_eq!(video_facts(&back), 4004);
    // a video whose scripts are gone is not listed, but keeps its facts for when a script comes back
    fs::rename(d.join("scene.bean"), d.join("scene.bean.off")).unwrap();
    fs::rename(d.join("scene.roll.funscript"), d.join("scene.roll.off")).unwrap();
    assert!(video_facts(&lib.scan().unwrap()).is_null());
    fs::rename(d.join("scene.bean.off"), d.join("scene.bean")).unwrap();
    assert_eq!(video_facts(&lib.scan().unwrap()), 4004);
  }

  #[test]
  fn a_damaged_pack_is_that_items_error_never_a_panic() {
    let good = fixture("clip.paw");
    let d = std::env::temp_dir().join(format!("pawplayer-lib-{}-damaged", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    let mut damaged = 0;
    // every byte of the ZIP directory and its end records set to 0x00 and to 0xff, and the file cut short at each of them
    let from = good.len() - 700;
    for at in from..good.len() {
      for v in [0x00u8, 0xff] {
        let mut b = good.clone();
        b[at] = v;
        let r = std::panic::catch_unwind(|| zip_dir(&mut std::io::Cursor::new(&b), b.len() as u64));
        assert!(r.is_ok(), "a panic with byte {at} set to {v:#x}");
        damaged += r.unwrap().is_err() as usize;
      }
      let cut = &good[..at];
      assert!(std::panic::catch_unwind(|| zip_dir(&mut std::io::Cursor::new(cut), at as u64)).is_ok(), "a panic when cut at {at}");
    }
    assert!(damaged > 100, "most damage is refused in words ({damaged})");
    // and in a scan it is that item's error
    fs::write(d.join("x.paw"), &good[..good.len() - 30]).unwrap();
    let r = scan(&[d.to_string_lossy().into_owned()], &HashMap::new(), &HashSet::new());
    assert_eq!(r.items.len(), 1);
    assert!(r.items[0]["error"].is_string());
  }

  #[test]
  fn paths_are_compared_the_platforms_way() {
    let s = std::path::MAIN_SEPARATOR;
    let (a, b) = (format!("{s}clips"), format!("{s}clips{s}sub"));
    assert!(within(&b, &a) && within(&a, &format!("{a}{s}")) && !within(&a, &b));
    assert!(!within(&format!("{s}clips2"), &a), "a longer name is not a folder inside");
    assert_eq!(norm("Clip.paw") == norm("clip.paw"), cfg!(windows), "two files where case tells names apart");
  }

  #[test]
  fn a_name_that_is_not_unicode_is_that_items_error() {
    #[cfg(windows)]
    let bad: std::ffi::OsString = std::os::windows::ffi::OsStringExt::from_wide(&[0x61, 0xd800]); // half a surrogate pair
    #[cfg(unix)]
    let bad: std::ffi::OsString = std::os::unix::ffi::OsStringExt::from_vec(vec![0x61, 0xff]);
    let d = std::env::temp_dir().join(format!("pawplayer-lib-{}-unicode", std::process::id())).join(bad);
    let _ = fs::remove_dir_all(&d);
    if fs::create_dir_all(&d).is_err() {
      return; // macOS: the file system refuses such a name
    }
    fs::write(d.join("x.paw"), fixture("clip.paw")).unwrap();
    let r = scan(&[d.parent().unwrap().to_string_lossy().into_owned()], &HashMap::new(), &HashSet::new());
    assert!(r.items[0]["error"].as_str().unwrap().contains("not valid Unicode"));
  }

  #[test]
  fn a_frame_kept_at_the_old_width_is_taken_again_once() {
    let d = folder("frames");
    let lib = lib_on(&d, "frames");
    let video = |v: &Value| v["items"].as_array().unwrap().iter().find(|i| i["kind"] == "video").unwrap().clone();
    let it = video(&lib.scan().unwrap());
    let id = it["thumbId"].as_str().unwrap();
    fs::create_dir_all(lib.thumbs()).unwrap();
    fs::write(lib.thumbs().join(format!("{id}.jpg")), b"320 px").unwrap();
    assert_eq!(video(&lib.scan().unwrap())["thumb"], false, "a 320 px frame does not count");
    lib.save_thumb(id, it["path"].as_str().unwrap(), Value::Null, b"640 px").unwrap();
    assert_eq!(video(&lib.scan().unwrap())["thumb"], true);
    assert_eq!(lib.thumb(id).unwrap(), b"640 px");
    assert_eq!(fs::read_dir(lib.thumbs()).unwrap().count(), 1, "the old frame is deleted");
  }

  #[test]
  fn a_packs_resolution_comes_with_its_frame_and_stays() {
    let d = folder("size");
    let lib = lib_on(&d, "size");
    let pack = |v: &Value| v["items"].as_array().unwrap().iter().find(|i| i["kind"] == "pack").unwrap().clone();
    let it = pack(&lib.scan().unwrap());
    assert!(it["video"]["width"].is_null());
    lib.save_thumb(it["thumbId"].as_str().unwrap(), it["path"].as_str().unwrap(), json!({ "width": 1920, "height": 1080 }), b"jpeg").unwrap();
    assert_eq!(opens(|| drop(lib.scan().unwrap())), 0);
    let v = pack(&lib.scan().unwrap())["video"].clone();
    assert_eq!((&v["width"], &v["height"], &v["durationMs"]), (&json!(1920), &json!(1080), &json!(4004)));
  }

  #[test]
  fn channel_and_orphan_names() {
    assert_eq!(channel_of("a.roll.funscript"), "roll");
    assert_eq!(channel_of("a.R0.funscript"), "twist");
    assert_eq!(channel_of("a.final.funscript"), "stroke");
    assert_eq!(orphan_key(Path::new("My.Scene.roll.funscript")), "my.scene");
    assert_eq!(orphan_title(Path::new("My.Scene.roll.funscript")), "My.Scene");
    assert_eq!(orphan_key(Path::new("My.Scene.final.funscript")), "my.scene.final");
  }
}
