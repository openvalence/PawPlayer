// PawPlayer's desktop shell: one window around the web app (../src). The files named on the command line ("Open with",
// a double-click) and the library's files reach the page by an id (media.rs), read by ranges, so a pack of any size opens
// as a dropped file does. Stash is asked through the http plugin (src/lib/stash.js).
// The same library is the Android app (gen/android), where the page opens files with the system file picker. The
// library's folder scan (library.rs) is desktop only: Android gives an app no folder without its own permission.
// Device playback on the desktop runs Pawscript's embedded Buttplug server (paw-buttplug, its bp_* commands); it stops
// every device when the window labelled "main" is destroyed. The phone reaches its devices through Intiface Central.
#![cfg_attr(mobile, allow(dead_code))] // the launch arguments are the desktop's

use std::path::{Path, PathBuf};

#[cfg(desktop)]
mod edit;
#[cfg(desktop)]
mod encode;
#[cfg(desktop)]
mod home;
#[cfg(desktop)]
mod library;
#[cfg(desktop)]
mod media;
#[cfg(desktop)]
mod stash;
#[cfg(desktop)]
mod tcode;
#[cfg(desktop)]
mod place;

const VIDEO: [&str; 5] = ["mp4", "m4v", "mov", "webm", "mkv"];

fn ext(p: &Path) -> String {
  p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}
fn name(p: &Path) -> String {
  p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_lowercase()
}

/// The video a script belongs to: the one whose name without its extension starts the script's name, then a dot
/// (scene.mp4 for scene.bean and scene.roll.funscript); the longest such name when several do.
fn video_of<'a>(script: &Path, videos: &'a [PathBuf]) -> Option<&'a PathBuf> {
  let s = name(script);
  videos
    .iter()
    .filter(|v| v.file_stem().and_then(|x| x.to_str()).is_some_and(|stem| s.starts_with(&format!("{}.", stem.to_lowercase()))))
    .max_by_key(|v| v.file_stem().map_or(0, |x| x.len()))
}

/// What belongs with a file in its folder: a bean's or funscript's video, a video's beans and funscripts (funscripts
/// first, so a bean is what plays). A .paw has everything in it already.
fn companions(file: &Path) -> Vec<PathBuf> {
  let Some(Ok(dir)) = file.parent().map(std::fs::read_dir) else { return vec![] };
  let all: Vec<PathBuf> = dir.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_file())).map(|e| e.path()).filter(|p| p != file).collect();
  let videos: Vec<PathBuf> = all.iter().filter(|p| VIDEO.contains(&ext(p).as_str())).cloned().collect();
  match ext(file).as_str() {
    "bean" | "funscript" => video_of(file, &videos).into_iter().cloned().collect(),
    e if VIDEO.contains(&e) => {
      let mut mine: Vec<PathBuf> = all
        .into_iter()
        .filter(|p| matches!(ext(p).as_str(), "bean" | "funscript"))
        .filter(|p| video_of(p, &videos.iter().cloned().chain([file.to_path_buf()]).collect::<Vec<_>>()).is_some_and(|v| v == file))
        .collect();
      mine.sort_by_key(|p| (ext(p) == "bean", name(p)));
      mine
    }
    _ => vec![],
  }
}

/// The subtitle files beside a video or a pack: its name, then .srt or .vtt, with anything between ("scene.en.srt").
fn subtitles(file: &Path) -> Vec<PathBuf> {
  if !VIDEO.contains(&ext(file).as_str()) && !matches!(ext(file).as_str(), "paw" | "pawpack") {
    return vec![];
  }
  let Some(Ok(dir)) = file.parent().map(std::fs::read_dir) else { return vec![] };
  let stem = format!("{}.", file.file_stem().unwrap_or_default().to_string_lossy().to_lowercase());
  let mut all: Vec<PathBuf> = dir
    .flatten()
    .map(|e| e.path())
    .filter(|p| matches!(ext(p).as_str(), "srt" | "vtt") && name(p).to_lowercase().starts_with(&stem) && p.is_file())
    .collect();
  all.sort();
  all
}

/// The options of a launch. Another program (Pawscript) starts PawPlayer with them; anyone else names files only.
#[derive(Debug, Default, PartialEq)]
struct Options {
  /// The files are a script being made: the ones named and nothing beside them, and the page keeps nothing about them.
  preview: bool,
  /// Where to start, in ms.
  at: Option<u64>,
  /// Options this version does not know, or with a value it cannot read. The page notes them in its console.
  ignored: Vec<String>,
}

/// The launch arguments split into the options, in any order, and the files. Whatever starts with -- is an option, never
/// a file that is missing: a newer Pawscript may send one this version does not know.
fn options(args: &[String]) -> (Options, Vec<String>) {
  let (mut o, mut files) = (Options::default(), vec![]);
  for a in args {
    let at = a.strip_prefix("--at=").and_then(|v| v.parse::<f64>().ok()).filter(|v| v.is_finite() && *v >= 0.0);
    if a == "--preview" {
      o.preview = true;
    } else if let Some(ms) = at {
      o.at = Some(ms.round() as u64);
    } else if a.starts_with("--") {
      o.ignored.push(a.clone());
    } else {
      files.push(a.clone());
    }
  }
  (o, files)
}

/// The files a launch named, each one's companions before it unless `alone`, so the file that was opened plays; and the
/// arguments that are not a file. A relative argument is taken from `cwd`, the folder the launch came from.
fn launch_files(args: &[String], cwd: &Path, alone: bool) -> (Vec<PathBuf>, Vec<String>) {
  let (mut files, mut missing) = (Vec::<PathBuf>::new(), vec![]);
  for a in args {
    let p = std::path::absolute(cwd.join(a)).unwrap_or_else(|_| cwd.join(a));
    if !p.is_file() {
      missing.push(a.clone());
      continue;
    }
    let beside = if alone { vec![] } else { companions(&p) };
    for f in beside.into_iter().chain([p]) {
      files.retain(|x| x != &f);
      files.push(f);
    }
  }
  (files, missing)
}

// The library's commands (library.rs). Each runs off the UI thread; an error comes back as its message.
#[cfg(desktop)]
mod commands {
  use super::library::Lib;
  use super::media::Media;
  use serde_json::Value;
  use std::path::{Path, PathBuf};
  use std::sync::atomic::{AtomicBool, Ordering};
  use std::sync::Arc;
  use tauri::State;
  type L<'a> = State<'a, Arc<Lib>>;
  async fn off<T: Send + 'static>(lib: &L<'_>, f: impl FnOnce(&Lib) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let lib = lib.inner().clone();
    tauri::async_runtime::spawn_blocking(move || f(&lib)).await.map_err(|e| e.to_string())?
  }
  /// What a launch asked for, for the page: {files, missing} (media.rs hand_over) and its options {preview, at, ignored}.
  /// The files may be edited too (edit.rs), a preview's not.
  pub fn opened(lib: &Lib, media: &Media, args: &[String], cwd: &Path) -> Value {
    let (o, named) = super::options(args);
    let (files, missing) = super::launch_files(&named, cwd, o.preview);
    if !o.preview {
      lib.allow(files.iter().map(|p| p.to_string_lossy().into_owned()));
    }
    let subs = if o.preview { vec![] } else { files.iter().flat_map(|f| super::subtitles(f)).collect() };
    let mut r = media.hand_over(files, missing);
    r["subs"] = media.hand_over(subs, vec![])["files"].take();
    r["preview"] = o.preview.into();
    r["at"] = o.at.into();
    r["ignored"] = o.ignored.into();
    r
  }
  /// This launch's files; the page asks once it listens for a second launch's ("opened", src/lib/desktop.js).
  #[tauri::command]
  pub async fn launch(lib: L<'_>, media: State<'_, Arc<Media>>) -> Result<Value, String> {
    let media = media.inner().clone();
    // args_os: args() panics on an argument that is not Unicode, and Linux allows one in a file name
    let args: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    off(&lib, move |l| Ok(opened(l, &media, &args, &std::env::current_dir().unwrap_or_default()))).await
  }
  /// {folders, state, items}
  #[tauri::command]
  pub async fn library_scan(lib: L<'_>) -> Result<Value, String> {
    off(&lib, |l| l.scan()).await
  }
  /// {folders, state}, no scan
  #[tauri::command]
  pub async fn library_index(lib: L<'_>) -> Result<Value, String> {
    off(&lib, |l| Ok(l.index())).await
  }
  /// Files by path, for the library: a card it opens, a video it takes a frame from -> {files, missing} (media.rs). Only the
  /// paths of the last scan's items, and those opened or picked, are handed over; with `subtitles`, as `subs`, also the
  /// subtitle files beside them.
  #[tauri::command]
  pub async fn files(lib: L<'_>, media: State<'_, Arc<Media>>, paths: Vec<String>, subtitles: bool) -> Result<Value, String> {
    let media = media.inner().clone();
    off(&lib, move |l| {
      let (found, missing): (Vec<String>, Vec<String>) = paths.into_iter().partition(|p| l.allowed(p));
      let found: Vec<PathBuf> = found.into_iter().map(PathBuf::from).collect();
      let subs = if subtitles { found.iter().flat_map(|f| super::subtitles(f)).collect() } else { vec![] };
      let mut r = media.hand_over(found, missing);
      r["subs"] = media.hand_over(subs, vec![])["files"].take();
      Ok(r)
    })
    .await
  }
  /// The bytes start..end of a file handed over, as an ArrayBuffer in the page.
  #[tauri::command]
  pub async fn file_read(media: State<'_, Arc<Media>>, id: usize, start: u64, end: u64) -> Result<tauri::ipc::Response, String> {
    let media = media.inner().clone();
    tauri::async_runtime::spawn_blocking(move || media.read(id, start, end)).await.map_err(|e| e.to_string())?.map(tauri::ipc::Response::new)
  }
  #[tauri::command]
  pub async fn file_sha256(media: State<'_, Arc<Media>>, id: usize, start: u64, end: u64) -> Result<String, String> {
    let media = media.inner().clone();
    tauri::async_runtime::spawn_blocking(move || media.sha256(id, start, end)).await.map_err(|e| e.to_string())?
  }
  static PICKING: AtomicBool = AtomicBool::new(false);
  /// The folder picker, modal on the window; the folder picked is added. -> its path, or null when the picker was cancelled
  /// or one is open already. An error says why the folder was not added (it is in the library, or inside or around one).
  #[tauri::command]
  pub async fn library_add(window: tauri::WebviewWindow, lib: L<'_>) -> Result<Option<String>, String> {
    if PICKING.swap(true, Ordering::SeqCst) {
      return Ok(None);
    }
    let r = off(&lib, move |l| {
      let Some(p) = rfd::FileDialog::new().set_title("Add a folder to the library").set_parent(&window).pick_folder() else { return Ok(None) };
      let p = p.to_string_lossy().into_owned();
      l.add_folder(p.clone())?;
      Ok(Some(p))
    })
    .await;
    PICKING.store(false, Ordering::SeqCst);
    r
  }
  #[tauri::command]
  pub async fn library_remove(lib: L<'_>, path: String) -> Result<(), String> {
    off(&lib, move |l| l.set_folders(|f| f.retain(|x| x != &path))).await
  }
  /// The Stash connection kept between launches: {url, apiKey} (stash.rs).
  #[tauri::command]
  pub async fn stash_get(lib: L<'_>) -> Result<Value, String> {
    off(&lib, |l| crate::stash::get(l.dir())).await
  }
  #[tauri::command]
  pub async fn stash_set(lib: L<'_>, url: String, api_key: String) -> Result<(), String> {
    off(&lib, move |l| crate::stash::set(l.dir(), &url, &api_key)).await
  }
  /// The page's own part of the index: the picks and positions.
  #[tauri::command]
  pub async fn library_state(lib: L<'_>, state: Value) -> Result<(), String> {
    off(&lib, move |l| l.set_state(state)).await
  }
  #[tauri::command]
  pub async fn thumb_save(lib: L<'_>, id: String, path: String, facts: Value, jpeg: Vec<u8>) -> Result<(), String> {
    off(&lib, move |l| l.save_thumb(&id, &path, facts, &jpeg)).await
  }
  /// The pack editor's file dialogs (src/Edit.svelte): "video" picks one video to link, anything else beans and
  /// funscripts to add. -> the paths picked, which the page may then read (files) and save from; [] when cancelled.
  #[tauri::command]
  pub async fn edit_pick(window: tauri::WebviewWindow, lib: L<'_>, kind: String) -> Result<Vec<String>, String> {
    if PICKING.swap(true, Ordering::SeqCst) {
      return Ok(vec![]);
    }
    let r = off(&lib, move |l| {
      // the desktop e2e cannot answer a file dialog on its hidden desktop: with a test index (PAWPLAYER_DATA) the picks
      // come from PAWPLAYER_TEST_PICK_VIDEO or PAWPLAYER_TEST_PICK_SCRIPTS, paths split by |
      let test = std::env::var_os("PAWPLAYER_DATA").and(std::env::var(format!("PAWPLAYER_TEST_PICK_{}", kind.to_uppercase())).ok());
      if let Some(t) = test {
        let v: Vec<String> = t.split('|').map(String::from).collect();
        l.allow(v.clone());
        return Ok(v);
      }
      let d = rfd::FileDialog::new().set_parent(&window);
      let picked: Vec<PathBuf> = if kind == "video" {
        d.set_title("Link a video").add_filter("Video", &crate::VIDEO).pick_file().into_iter().collect()
      } else {
        d.set_title("Add beans or funscripts").add_filter("Beans and funscripts", &["bean", "funscript"]).pick_files().unwrap_or_default()
      };
      let v: Vec<String> = picked.iter().map(|p| p.to_string_lossy().into_owned()).collect();
      l.allow(v.clone());
      Ok(v)
    })
    .await;
    PICKING.store(false, Ordering::SeqCst);
    r
  }
  /// The Save as dialog, starting at `path`. Windows' dialog asks before it returns a file that is there, so a path from
  /// it may be replaced. -> the path, or null when cancelled.
  #[tauri::command]
  pub async fn edit_save_as(window: tauri::WebviewWindow, lib: L<'_>, path: String) -> Result<Option<String>, String> {
    if PICKING.swap(true, Ordering::SeqCst) {
      return Ok(None);
    }
    let r = off(&lib, move |l| {
      let p = Path::new(&path);
      let mut d = rfd::FileDialog::new().set_parent(&window).set_title("Save the pack as").add_filter("Paw pack", &["paw"]);
      if let Some(dir) = p.parent() {
        d = d.set_directory(dir);
      }
      if let Some(n) = p.file_name() {
        d = d.set_file_name(n.to_string_lossy());
      }
      let dest = d.save_file().map(|p| p.to_string_lossy().into_owned());
      l.set_save_as(dest.clone());
      Ok(dest)
    })
    .await;
    PICKING.store(false, Ordering::SeqCst);
    r
  }
  static CANCEL: AtomicBool = AtomicBool::new(false);
  /// Saves an edit plan (edit.rs), off the UI thread; "edit-progress" events carry {p: 0..1, step, name}. Every file it reads is one the
  /// page may read; where it writes is decided by edit::dest_rule.
  #[tauri::command]
  pub async fn edit_save(window: tauri::WebviewWindow, lib: L<'_>, plan: crate::edit::Plan) -> Result<Value, String> {
    use tauri::Emitter;
    CANCEL.store(false, Ordering::SeqCst);
    off(&lib, move |l| {
      for p in plan.src.iter().chain(plan.entries.iter().filter_map(|e| e.path.as_ref())) {
        if !l.allowed(p) {
          return Err(format!("{p} was not opened or picked here, so it is not read."));
        }
      }
      let may_replace = crate::edit::dest_rule(&plan, l.take_save_as().as_deref(), &crate::encode::source_of)?;
      let r = crate::edit::save(&plan, may_replace, &CANCEL, &mut |f| {
        let _ = window.emit("edit-progress", f);
      })?;
      l.allow([plan.dest.clone()]);
      // a re-encoded video is in the pack now, so its temp in the encode folder goes
      for p in plan.entries.iter().filter_map(|e| e.path.as_deref()) {
        crate::encode::forget(p);
      }
      Ok(r)
    })
    .await
  }
  #[tauri::command]
  pub fn edit_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
  }
  /// The re-encode's ffmpeg and encoder (encode.rs), the encoder tested once a session: {ffmpeg, encoder, codec}.
  #[tauri::command]
  pub async fn encode_info() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| match crate::encode::info() {
      None => serde_json::json!({ "ffmpeg": false }),
      Some((_, e)) => serde_json::json!({ "ffmpeg": true, "encoder": e, "codec": e.as_deref().map(crate::encode::codec) }),
    })
    .await
    .map_err(|e| e.to_string())
  }
  static ENC_CANCEL: AtomicBool = AtomicBool::new(false);
  /// Re-encodes a webm or mkv into an MP4 in the encode folder: the file at `path`, or with `entry`, that entry of the pack
  /// at `path`, read in place through ffmpeg's subfile protocol. "encode-progress" events carry {p: 0..1, speed}.
  /// -> {path, encoder, codec}; the page may read the MP4 and Save may copy it into a pack.
  #[tauri::command]
  pub async fn encode_start(window: tauri::WebviewWindow, lib: L<'_>, path: String, entry: Option<String>) -> Result<Value, String> {
    use tauri::Emitter;
    ENC_CANCEL.store(false, Ordering::SeqCst);
    off(&lib, move |l| {
      if !l.allowed(&path) {
        return Err(format!("{path} was not opened or picked here, so it is not read."));
      }
      let (exe, enc) = crate::encode::info().ok_or("Re-encoding needs ffmpeg on the PATH.")?;
      let enc = enc.ok_or("ffmpeg has no AV1 or HEVC encoder that works on this PC.")?;
      let input = match &entry {
        Some(n) => {
          let mut f = std::fs::File::open(&path).map_err(|e| format!("The pack could not be opened: {e}"))?;
          let len = f.metadata().map_err(|e| e.to_string())?.len();
          let &(at, size, _) = crate::library::zip_dir(&mut f, len)?.get(n).ok_or(format!("{n} is not in the pack."))?;
          format!("subfile,,start,{at},end,{},,:{path}", at + size)
        }
        None => path.clone(),
      };
      let name = entry.as_deref().unwrap_or_else(|| Path::new(&path).file_name().and_then(|n| n.to_str()).unwrap_or("video"));
      let stem = Path::new(name).file_stem().map_or("video".into(), |s| s.to_string_lossy());
      let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.subsec_nanos());
      let out = crate::encode::folder(l.dir()).join(format!("{stem}.{}-{nonce}.mp4", std::process::id()));
      crate::encode::run(&exe, &enc, &input, &path, &out, &ENC_CANCEL, &mut |p, speed| {
        let _ = window.emit("encode-progress", serde_json::json!({ "p": p, "speed": speed }));
      })?;
      let out = out.to_string_lossy().into_owned();
      l.allow([out.clone()]);
      Ok(serde_json::json!({ "path": out, "encoder": enc, "codec": crate::encode::codec(&enc) }))
    })
    .await
  }
  /// Stops the encode running, if any; ffmpeg is killed and its temp removed.
  #[tauri::command]
  pub fn encode_cancel() {
    ENC_CANCEL.store(true, Ordering::SeqCst);
  }
  /// The editor closed: the encode running stops and every MP4 this session made that is not in a pack yet is removed.
  #[tauri::command]
  pub fn encode_drop() {
    ENC_CANCEL.store(true, Ordering::SeqCst);
    crate::encode::forget_all();
  }
  /// The editor has unsaved changes: closing the window asks the page first ("close-asked") instead of closing.
  pub static UNSAVED: AtomicBool = AtomicBool::new(false);
  /// The page says whether it has unsaved changes; `close` closes the window after (Close without saving).
  #[tauri::command]
  pub fn edit_unsaved(window: tauri::WebviewWindow, unsaved: bool, close: bool) {
    UNSAVED.store(unsaved, Ordering::SeqCst);
    if close {
      let _ = window.close();
    }
  }
  /// TCode devices (tcode.rs, src/lib/tcode.js). Sending is not async, so the lines keep their order; it only queues one.
  #[tauri::command]
  pub async fn tcode_ports() -> Vec<(String, String)> {
    tauri::async_runtime::spawn_blocking(crate::tcode::ports).await.unwrap_or_default()
  }
  #[tauri::command]
  pub async fn tcode_open(app: tauri::AppHandle, via: String, host: String) -> Result<String, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || app.state::<crate::tcode::Tcode>().open(&via, &host)).await.map_err(|e| e.to_string())?
  }
  #[tauri::command]
  pub fn tcode_send(tcode: tauri::State<'_, crate::tcode::Tcode>, line: String) -> Result<(), String> {
    tcode.send(line)
  }
  #[tauri::command]
  pub fn tcode_close(tcode: tauri::State<'_, crate::tcode::Tcode>) {
    tcode.close()
  }
  /// The JPEG's bytes, as an ArrayBuffer in the page.
  #[tauri::command]
  pub async fn thumb(lib: L<'_>, id: String) -> Result<tauri::ipc::Response, String> {
    off(&lib, move |l| l.thumb(&id)).await.map(tauri::ipc::Response::new)
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  #[allow(unused_mut)] // changed on the desktop only
  let mut context = tauri::generate_context!();
  #[cfg(desktop)]
  context.config_mut().app.windows.iter_mut().for_each(|w| w.visible = false); // place.rs shows it, where it was left
  // where the index is, and the old package's folder to take over: PAWPLAYER_DATA points somewhere else, so a test never
  // touches the real one. None: Tauri's folder for the app
  #[cfg(desktop)]
  let (data, old) = match std::env::var_os("PAWPLAYER_DATA").map(PathBuf::from) {
    Some(d) => (Some(d), std::env::var_os("PAWPLAYER_TEST_OLD").map(PathBuf::from)),
    None => home::packaged(&context.config().identifier).map_or((None, None), |(d, old)| {
      std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &d); // before any thread starts
      (Some(d), old)
    }),
  };
  let app = tauri::Builder::default();
  // One PawPlayer per index: a second launch (Open with, a double-click) hands its files to the window that runs and
  // focuses it, so two processes never write one index.json. PAWPLAYER_DATA is another index, so another instance.
  #[cfg(desktop)]
  let app = {
    if let Some(d) = std::env::var_os("PAWPLAYER_DATA") {
      let id = library::thumb_id(&d.to_string_lossy(), 0, 0);
      context.config_mut().identifier.push_str(&format!(".t{id}")); // a letter first: on Linux it is part of a D-Bus name
      let csp = context.config().app.security.csp.as_ref().expect("a CSP").to_string();
      context.config_mut().app.security.csp = Some(tauri::utils::config::Csp::Policy(test_csp(&csp, &std::env::var("PAWPLAYER_DEVICE").unwrap_or_default())));
    }
    // the app's page: the dev server's, or the address Tauri serves it from on this platform
    let page = context.config().build.dev_url.as_ref().filter(|_| tauri::is_dev()).map(|u| u.origin().ascii_serialization());
    let page = page.unwrap_or_else(|| if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }.into());
    let app = app.manage(media::Media::start(page).expect("PawPlayer could not listen on 127.0.0.1, which its videos play over"));
    app.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
      use tauri::{Emitter, Manager};
      let Some(w) = app.get_webview_window("main") else { return };
      let _ = w.unminimize();
      let _ = w.set_focus();
      if args.len() > 1 {
        let app = app.clone();
        // off the UI thread, which this runs on: the files may be on a slow disk
        std::thread::spawn(move || {
          let (lib, media) = (app.state::<std::sync::Arc<library::Lib>>(), app.state::<std::sync::Arc<media::Media>>());
          let _ = app.emit("opened", commands::opened(&lib, &media, &args[1..], Path::new(&cwd)));
        });
      }
    }))
  };
  let app = app.plugin(tauri_plugin_http::init());
  // after the plugin above has ended a second launch, so the old PawPlayer is closed, and before the window and its WebView
  #[cfg(desktop)]
  let app = app.plugin({
    let new = data.clone();
    tauri::plugin::Builder::<tauri::Wry>::new("home").setup(move |_, _| {
      if let (Some(old), Some(new)) = (&old, &new) { home::take_over_or_ask(old, new); }
      Ok(())
    }).build()
  });
  #[cfg(desktop)]
  let app = app
    .setup(move |app| {
      use tauri::Manager;
      let dir = data.map_or_else(|| app.path().app_local_data_dir(), Ok)?;
      encode::clear_stale(&encode::folder(&dir));
      if let Some(w) = app.get_webview_window("main") {
        app.manage(place::Place::restore(&w.as_ref().window(), dir.join("window.json")));
        w.show()?;
        let _ = w.set_focus();
      }
      app.manage(std::sync::Arc::new(library::Lib::new(dir)));
      Ok(())
    })
    .on_window_event(|w, e| {
      place::event(w, e);
      if matches!(e, tauri::WindowEvent::Destroyed) && w.label() == "main" {
        use tauri::Manager;
        w.state::<tcode::Tcode>().close(); // a device must not outlive the window that moves it
      }
      if let tauri::WindowEvent::CloseRequested { api, .. } = e {
        if commands::UNSAVED.load(std::sync::atomic::Ordering::SeqCst) {
          use tauri::Emitter;
          api.prevent_close();
          let _ = w.emit("close-asked", ());
        }
      }
    })
    .manage(paw_buttplug::Buttplug::default())
    .manage(tcode::Tcode::default())
    .invoke_handler(test_devices(tauri::generate_handler![
      commands::launch,
      commands::files,
      commands::file_read,
      commands::file_sha256,
      commands::library_scan,
      commands::library_index,
      commands::library_add,
      commands::library_remove,
      commands::library_state,
      commands::thumb_save,
      commands::thumb,
      commands::stash_get,
      commands::stash_set,
      commands::edit_pick,
      commands::edit_save_as,
      commands::edit_save,
      commands::edit_cancel,
      commands::encode_info,
      commands::encode_start,
      commands::encode_cancel,
      commands::encode_drop,
      commands::edit_unsaved,
      commands::tcode_ports,
      commands::tcode_open,
      commands::tcode_send,
      commands::tcode_close,
      paw_buttplug::commands::bp_start,
      paw_buttplug::commands::bp_shutdown,
      paw_buttplug::commands::bp_scan,
      paw_buttplug::commands::bp_devices,
      paw_buttplug::commands::bp_linear,
      paw_buttplug::commands::bp_beat,
      paw_buttplug::commands::bp_stop_all
    ]));
  app.run(context).expect("PawPlayer could not start");
}

// A test (PAWPLAYER_DATA is set) reaches no real device: the PC it runs on can have one connected. The page may open a
// WebSocket to PAWPLAYER_DEVICE alone, the test's fake, and the built-in Buttplug server, which would look for Bluetooth,
// serial and HID devices, does not start. A try is named in <PAWPLAYER_DATA>.refused, which fails the test (e2e/guard.mjs).
#[cfg(desktop)]
fn test_csp(csp: &str, device: &str) -> String {
  let any = " ws: wss:";
  assert!(csp.contains(any), "the CSP's device part changed: a test could reach a real device");
  let own = device.strip_prefix("ws://127.0.0.1:").and_then(|p| p.parse::<u16>().ok()).filter(|p| *p != 12345);
  csp.replace(any, &own.map_or(String::new(), |p| format!(" ws://127.0.0.1:{p}")))
}
#[cfg(desktop)]
fn test_devices<R: tauri::Runtime>(all: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
  let log = std::env::var("PAWPLAYER_DATA").ok().map(|d| format!("{d}.refused"));
  move |call| {
    if let (Some(log), "bp_start") = (&log, call.message.command()) {
      use std::io::Write;
      let _ = std::fs::OpenOptions::new().create(true).append(true).open(log).and_then(|mut f| writeln!(f, "the app: its built-in device server"));
      call.resolver.reject("The built-in device server does not start in a test.");
      return true;
    }
    all(call)
  }
}

#[cfg(test)]
mod tests {
  #[test]
  fn subtitles_beside_a_video_or_a_pack() {
    let d = std::env::temp_dir().join(format!("pawplayer-subs-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    for n in ["Scene.mp4", "scene.srt", "scene.en.VTT", "scene 2.srt", "scenery.srt", "scene.txt"] {
      std::fs::write(d.join(n), "x").unwrap();
    }
    let found = |n: &str| super::subtitles(&d.join(n)).iter().map(|p| super::name(p)).collect::<Vec<_>>();
    assert_eq!(found("Scene.mp4"), ["scene.en.vtt", "scene.srt"]);
    assert_eq!(found("scene.paw"), ["scene.en.vtt", "scene.srt"]);
    assert!(found("scene.funscript").is_empty());
    std::fs::remove_dir_all(&d).unwrap();
  }

  #[test]
  fn a_test_reaches_its_fake_and_no_other_device() {
    let csp = "connect-src 'self' ipc: ws: wss:; object-src 'none'";
    let only = |d: &str| super::test_csp(csp, d);
    assert_eq!(only("ws://127.0.0.1:50123"), "connect-src 'self' ipc: ws://127.0.0.1:50123; object-src 'none'");
    for d in ["", "ws://127.0.0.1:12345", "ws://192.0.2.2:50123", "ws:", "ws://127.0.0.1:1 wss:"] {
      assert_eq!(only(d), "connect-src 'self' ipc:; object-src 'none'", "{d}");
    }
    let shipped: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    super::test_csp(shipped["app"]["security"]["csp"].as_str().unwrap(), ""); // it has the part that is replaced
  }

  use super::*;
  use std::fs;

  fn folder(tag: &str, names: &[&str]) -> PathBuf {
    let d = std::env::temp_dir().join(format!("pawplayer-test-{}-{tag}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    for n in names {
      fs::write(d.join(n), b"x").unwrap();
    }
    d
  }
  fn here() -> PathBuf {
    std::env::current_dir().unwrap()
  }
  #[test]
  fn a_relative_argument_is_taken_from_the_launchs_folder() {
    let d = folder("relative", &["r.bean", "r.mp4"]);
    let (files, missing) = launch_files(&["r.bean".into()], &d, false);
    assert_eq!(names(&files), ["r.mp4", "r.bean"]);
    assert!(missing.is_empty());
  }
  fn names(files: &[PathBuf]) -> Vec<String> {
    files.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect()
  }

  #[test]
  fn a_script_brings_its_video_and_plays_last() {
    let d = folder("script", &["My.Scene.mp4", "My.Scene.roll.funscript", "My.Scene.bean", "My.Scene.extended.mp4", "other.mp4"]);
    let (files, missing) = launch_files(&[d.join("My.Scene.bean").to_string_lossy().into_owned()], &here(), false);
    assert_eq!(names(&files), ["My.Scene.mp4", "My.Scene.bean"]);
    assert!(missing.is_empty());
    let (files, _) = launch_files(&[d.join("My.Scene.roll.funscript").to_string_lossy().into_owned()], &here(), false);
    assert_eq!(names(&files), ["My.Scene.mp4", "My.Scene.roll.funscript"]);
  }

  #[test]
  fn a_video_brings_its_scripts_not_a_longer_videos() {
    let d = folder("video", &["scene.mp4", "scene.funscript", "scene.roll.funscript", "scene.bean", "scene.cut.mp4", "scene.cut.bean", "scene.mkv.txt"]);
    let (files, _) = launch_files(&[d.join("scene.mp4").to_string_lossy().into_owned()], &here(), false);
    assert_eq!(names(&files), ["scene.funscript", "scene.roll.funscript", "scene.bean", "scene.mp4"]);
  }

  #[test]
  fn a_pack_alone_and_a_missing_file_said() {
    let d = folder("pack", &["a.paw", "a.mp4", "a.bean"]);
    let gone = d.join("gone.bean").to_string_lossy().into_owned();
    let (files, missing) = launch_files(&[d.join("a.paw").to_string_lossy().into_owned(), gone.clone()], &here(), false);
    assert_eq!(names(&files), ["a.paw"]);
    assert_eq!(missing, [gone]);
  }

  #[test]
  fn two_arguments_share_companions_once() {
    let d = folder("twice", &["s.mp4", "s.bean", "s.funscript", "x.y"]);
    let (files, _) = launch_files(&[d.join("s.bean").to_string_lossy().into_owned(), d.join("s.mp4").to_string_lossy().into_owned()], &here(), false);
    assert_eq!(names(&files), ["s.funscript", "s.bean", "s.mp4"]);
  }

  fn words(a: &[&str]) -> Vec<String> {
    a.iter().map(|x| x.to_string()).collect()
  }
  #[test]
  fn options_come_in_any_order_and_an_unknown_one_is_never_a_file() {
    let (o, files) = options(&words(&["a.mp4", "--at=61500", "--loud", "p.bean", "--preview", "--at=soon", "--at=-5"]));
    assert_eq!(o, Options { preview: true, at: Some(61500), ignored: words(&["--loud", "--at=soon", "--at=-5"]) });
    assert_eq!(files, words(&["a.mp4", "p.bean"]));
    assert_eq!(options(&words(&["a.paw"])), (Options::default(), words(&["a.paw"])), "both are optional");
  }
  #[test]
  fn a_preview_opens_only_what_it_names() {
    let d = folder("preview", &["scene.mp4", "scene.bean", "scene.funscript", "try.bean"]);
    let named = words(&["try.bean", "scene.mp4", "gone.bean"]);
    let (files, missing) = launch_files(&named, &d, true);
    assert_eq!(files, vec![d.join("try.bean"), d.join("scene.mp4")], "not the scripts beside the video");
    assert_eq!(missing, words(&["gone.bean"]));
  }
}
