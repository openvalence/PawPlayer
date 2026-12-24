// encode.rs -- the pack editor's re-encode (src/Edit.svelte): a webm or mkv made into an MP4, so the page can read its
// frame rate and frame count from the moov box (src/lib/mp4.js) and match a bean against it. ffmpeg comes from the PATH,
// the way Pawscript finds it; PawPlayer ships none. The encoder is the first of ORDER that takes a 1 frame test encode,
// picked once a session: AV1 first, since WebView2 always decodes it, then HEVC on hardware, then software AV1.
//
// The MP4 is written into the encode folder (`folder`), never beside the source, and goes into a pack only through
// Save (edit.rs). A cancel kills ffmpeg and removes the temp; a failure gives ffmpeg's last error line.
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

/// The encoders tried, in order: AV1 on NVIDIA, AMD and Intel hardware, HEVC on the same, then SVT-AV1 in software.
pub const ORDER: [&str; 7] = ["av1_nvenc", "av1_amf", "av1_qsv", "hevc_nvenc", "hevc_amf", "hevc_qsv", "libsvtav1"];

/// Where the OS would find `program` on the PATH (Pawscript's src-tauri/src/ffmpeg.rs `which`).
pub fn which(program: &str) -> Option<PathBuf> {
  let exts: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat", ""] } else { &[""] };
  let path = std::env::var_os("PATH")?;
  // an app started from the macOS Finder gets a PATH without Homebrew's folders
  let brew: &[&str] = if cfg!(target_os = "macos") { &["/opt/homebrew/bin", "/usr/local/bin"] } else { &[] };
  std::env::split_paths(&path).chain(brew.iter().map(PathBuf::from)).find_map(|dir| exts.iter().map(|e| dir.join(format!("{program}{e}"))).find(|c| c.is_file()))
}

/// ffmpeg at below normal priority, so an encode never takes the PC from a game or the player, and with no console window.
#[cfg(windows)]
fn command(exe: &Path) -> Command {
  use std::os::windows::process::CommandExt;
  let mut c = Command::new(exe);
  c.creation_flags(0x0800_0000 | 0x0000_4000).stdin(Stdio::null()); // CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS
  c
}
/// The same through `nice`, which becomes ffmpeg (exec), so a kill still reaches it.
#[cfg(not(windows))]
fn command(exe: &Path) -> Command {
  let mut c = Command::new("nice");
  c.args(["-n", "10"]).arg(exe).stdin(Stdio::null());
  c
}

/// The encoder `forced` names (PAWPLAYER_ENCODER), else the first in ORDER that `works`.
pub fn pick(forced: Option<String>, works: impl Fn(&str) -> bool) -> Option<String> {
  if let Some(f) = forced.filter(|f| !f.is_empty()) {
    return Some(f);
  }
  ORDER.iter().find(|e| works(e)).map(|e| e.to_string())
}

fn hardware(enc: &str) -> bool {
  enc != "libsvtav1"
}
pub fn codec(enc: &str) -> &'static str {
  if enc.starts_with("hevc") { "HEVC" } else { "AV1" }
}

/// One black frame through `enc`: an encoder ffmpeg was built with can still fail here, with no such GPU or driver.
fn works(exe: &Path, enc: &str) -> bool {
  let pf = if hardware(enc) { "nv12" } else { "yuv420p" };
  command(exe)
    .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=256x144:r=30", "-frames:v", "1", "-c:v", enc, "-pix_fmt", pf, "-f", "null", "-"])
    .stdout(Stdio::null())
    .stderr(Stdio::null())
    .status()
    .is_ok_and(|s| s.success())
}

static ENCODER: OnceLock<Option<String>> = OnceLock::new();
/// -> (ffmpeg, the encoder picked), the pick made once a session. None for the encoder when none works.
pub fn info() -> Option<(PathBuf, Option<String>)> {
  let exe = which("ffmpeg")?;
  let enc = ENCODER.get_or_init(|| pick(std::env::var("PAWPLAYER_ENCODER").ok(), |e| works(&exe, e)));
  Some((exe, enc.clone()))
}

/// What the encode needs to know of the source, from `ffmpeg -i`'s stream lines (no ffprobe).
#[derive(Debug, PartialEq)]
pub struct Source {
  pub seconds: f64,
  pub ten_bit: bool,
  pub audio: Option<String>,
}
pub fn parse_source(text: &str) -> Source {
  let seconds = text.split("Duration: ").nth(1).and_then(|s| {
    let t: Vec<f64> = s.split(',').next()?.trim().split(':').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    (t.len() == 3).then(|| t[0] * 3600.0 + t[1] * 60.0 + t[2])
  });
  let line = |k: &str| text.lines().find_map(|l| l.split_once(k).map(|(_, r)| r.to_string()));
  // yuv420p10le, p010le, yuv444p12le: more than 8 bits a sample
  let ten_bit = line("Video: ").is_some_and(|l| l.split([',', '(', ' ']).any(|w| w.contains("p10") || w.contains("p12") || w.starts_with("p010")));
  let audio = line("Audio: ").and_then(|l| l.split([' ', ',']).next().map(str::to_lowercase)).filter(|s| !s.is_empty());
  Source { seconds: seconds.unwrap_or(0.0), ten_bit, audio }
}

/// ffmpeg's arguments for one encode: the first video and audio stream, no metadata or chapters, every frame's time
/// kept (passthrough), the size kept, and faststart so the moov is at the front. Audio is copied when MP4 can carry it
/// for Chromium (opus, aac, mp3), else AAC at 192 kb/s. Quality aims at visually lossless, for a copy he keeps.
pub fn args(enc: &str, input: &str, out: &Path, s: &Source) -> Vec<String> {
  let pf = match (hardware(enc), s.ten_bit) {
    (true, false) => "nv12",
    (true, true) => "p010le",
    (false, false) => "yuv420p",
    (false, true) => "yuv420p10le",
  };
  let quality: &[&str] = match enc {
    "av1_nvenc" | "hevc_nvenc" => &["-preset", "p6", "-rc", "vbr", "-cq", "24", "-b:v", "0"],
    // AMF's AV1 QP is 0-255 (4x the 0-63 AV1 range), its HEVC QP 0-51
    "av1_amf" => &["-quality", "quality", "-rc", "cqp", "-qp_i", "96", "-qp_p", "100"],
    "hevc_amf" => &["-quality", "quality", "-rc", "cqp", "-qp_i", "24", "-qp_p", "25"],
    "av1_qsv" | "hevc_qsv" => &["-preset", "slower", "-global_quality", "24"],
    _ => &["-crf", "28", "-preset", "8"],
  };
  let mut a: Vec<String> = ["-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1", "-fps_mode", "passthrough", "-c:v", enc]
    .iter()
    .map(|x| x.to_string())
    .collect();
  a.extend(quality.iter().map(|x| x.to_string()));
  a.extend(["-pix_fmt".into(), pf.into()]);
  if enc.starts_with("hevc") {
    a.extend(["-tag:v".into(), "hvc1".into()]);
  }
  match s.audio.as_deref() {
    Some("opus" | "aac" | "mp3") => a.extend(["-c:a".into(), "copy".into()]),
    _ => a.extend(["-c:a", "aac", "-b:a", "192k"].map(String::from)),
  }
  a.extend(["-movflags".into(), "+faststart".into(), out.to_string_lossy().into_owned()]);
  a
}

/// The time encoded so far, in µs, from a `-progress` line (out_time_us, or out_time_ms, which is µs too).
pub fn progress_us(line: &str) -> Option<u64> {
  line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms=")).and_then(|v| v.trim().parse().ok())
}

/// The encodes made this session: the MP4 -> the file it was made from (edit.rs dest_rule puts Make a pack beside that).
static ENCODES: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
pub fn source_of(out: &str) -> Option<String> {
  ENCODES.lock().ok()?.as_ref()?.get(out).cloned()
}
/// The MP4 removed once Save has copied it into the pack, or when the editor closes.
pub fn forget(out: &str) {
  if let Ok(mut m) = ENCODES.lock() {
    if m.as_mut().and_then(|m| m.remove(out)).is_some() {
      let _ = fs::remove_file(out);
    }
  }
}
pub fn forget_all() {
  let all: Vec<String> = ENCODES.lock().map(|m| m.as_ref().map(|m| m.keys().cloned().collect()).unwrap_or_default()).unwrap_or_default();
  for p in all {
    forget(&p);
  }
}

/// Where the MP4s go: on Windows %USERPROFILE%\PawPlayer\encodes, its PawPlayer folder hidden; elsewhere `encodes` in the
/// data folder. Not under AppData on Windows, since an MSIX's writes there land in the package's own copy of it, and
/// whether ffmpeg, another program, sees that copy has not been tested.
/// PAWPLAYER_ENCODES overrides it, for the tests; a test index (PAWPLAYER_DATA) with no override keeps its MP4s in its
/// own data folder.
pub fn folder(data: &Path) -> PathBuf {
  if let Some(d) = std::env::var_os("PAWPLAYER_ENCODES") {
    return d.into();
  }
  match std::env::var_os("USERPROFILE").filter(|_| cfg!(windows)) {
    Some(home) if std::env::var_os("PAWPLAYER_DATA").is_none() => Path::new(&home).join("PawPlayer").join("encodes"),
    _ => data.join("encodes"),
  }
}

/// The folder an encode folder sits in, hidden when it is directly in the user profile, so the profile shows no new folder.
#[cfg(windows)]
fn hide_in_profile(enc: &Path) {
  use std::os::windows::ffi::OsStrExt;
  use windows_sys::Win32::Storage::FileSystem::{GetFileAttributesW, SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN, INVALID_FILE_ATTRIBUTES};
  let (Some(top), Some(home)) = (enc.parent(), std::env::var_os("USERPROFILE")) else { return };
  if top.parent() != Some(Path::new(&home)) {
    return;
  }
  let w: Vec<u16> = top.as_os_str().encode_wide().chain([0]).collect();
  unsafe {
    let a = GetFileAttributesW(w.as_ptr());
    if a != INVALID_FILE_ATTRIBUTES && a & FILE_ATTRIBUTE_HIDDEN == 0 {
      SetFileAttributesW(w.as_ptr(), a | FILE_ATTRIBUTE_HIDDEN);
    }
  }
}

/// Our MP4s over a day old, left by a session that crashed or was killed, removed at start.
pub fn clear_stale(dir: &Path) {
  let day = std::time::Duration::from_secs(86_400);
  for e in fs::read_dir(dir).into_iter().flatten().flatten() {
    let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > day);
    if old && e.file_name().to_string_lossy().ends_with(".mp4") {
      let _ = fs::remove_file(e.path());
    }
  }
}

/// The last line of ffmpeg's stderr that says something; SVT-AV1 prints its settings there even at -loglevel error.
fn last_line(err: &str) -> Option<&str> {
  err.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("Svt[info]")).last()
}

/// Encodes `input` (a path, or an ffmpeg subfile URL for a pack's entry) into `out` with `enc`. `source` is the file the
/// MP4 stands for. progress gets (0..1, speed as a multiple of real time). A cancel or a failure removes `out`.
pub fn run(exe: &Path, enc: &str, input: &str, source: &str, out: &Path, cancel: &AtomicBool, progress: &mut dyn FnMut(f64, f64)) -> Result<(), String> {
  let probe = command(exe).args(["-hide_banner", "-nostdin", "-i", input]).stdout(Stdio::null()).output().map_err(|e| format!("ffmpeg could not be started: {e}"))?;
  let src = parse_source(&String::from_utf8_lossy(&probe.stderr));
  if let Some(d) = out.parent() {
    fs::create_dir_all(d).map_err(|e| format!("{} could not be made: {e}", d.display()))?;
    #[cfg(windows)]
    hide_in_profile(d);
  }
  let mut child = command(exe).args(args(enc, input, out, &src)).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("ffmpeg could not be started: {e}"))?;
  let mut err_pipe = child.stderr.take().ok_or("no stderr")?;
  let err = std::thread::spawn(move || {
    let mut s = String::new();
    let _ = err_pipe.read_to_string(&mut s);
    s
  });
  let mut speed = 0.0;
  let mut cancelled = false;
  for line in BufReader::new(child.stdout.take().ok_or("no stdout")?).lines().map_while(Result::ok) {
    if cancel.load(Ordering::SeqCst) {
      cancelled = true;
      let _ = child.kill();
      break;
    }
    if let Some(v) = line.strip_prefix("speed=") {
      speed = v.trim().trim_end_matches('x').parse().unwrap_or(speed);
    } else if let Some(us) = progress_us(&line) {
      if src.seconds > 0.0 {
        progress((us as f64 / 1e6 / src.seconds).clamp(0.0, 1.0), speed);
      }
    }
  }
  let status = child.wait().map_err(|e| e.to_string())?;
  let err = err.join().unwrap_or_default();
  if cancelled || cancel.load(Ordering::SeqCst) {
    let _ = fs::remove_file(out);
    return Err("Cancelled.".into());
  }
  if !status.success() {
    let _ = fs::remove_file(out);
    return Err(last_line(&err).map_or_else(|| format!("ffmpeg ended with {status}."), String::from));
  }
  ENCODES.lock().map_err(|e| e.to_string())?.get_or_insert_with(HashMap::new).insert(out.to_string_lossy().into_owned(), source.to_string());
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_first_encoder_that_works_is_picked_in_order() {
    assert_eq!(pick(None, |e| e == "hevc_amf" || e == "libsvtav1").as_deref(), Some("hevc_amf"));
    assert_eq!(pick(None, |e| e == "av1_qsv" || e == "hevc_nvenc").as_deref(), Some("av1_qsv"));
    assert_eq!(pick(None, |e| e == "libsvtav1").as_deref(), Some("libsvtav1"));
    assert_eq!(pick(None, |_| false), None);
    // PAWPLAYER_ENCODER skips the test encodes: the tests use it so his GPU is never touched
    assert_eq!(pick(Some("libsvtav1".into()), |_| panic!("no test encode")).as_deref(), Some("libsvtav1"));
    let tried = std::cell::RefCell::new(vec![]);
    pick(None, |e| { tried.borrow_mut().push(e.to_string()); false });
    assert_eq!(*tried.borrow(), ORDER);
  }

  #[test]
  fn the_source_is_read_from_ffmpegs_stream_lines() {
    let vp9 = "  Duration: 00:01:02.50, start: 0.000000, bitrate: 206 kb/s\n  Stream #0:0: Video: vp9 (Profile 2), yuv420p10le(tv, bt2020nc), 1920x1080, 30 fps\n  Stream #0:1: Audio: opus, 48000 Hz, stereo, fltp";
    assert_eq!(parse_source(vp9), Source { seconds: 62.5, ten_bit: true, audio: Some("opus".into()) });
    let mkv = "  Duration: 01:00:00.00, start: 0\n  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1280x720\n  Stream #0:1(eng): Audio: vorbis, 44100 Hz";
    assert_eq!(parse_source(mkv), Source { seconds: 3600.0, ten_bit: false, audio: Some("vorbis".into()) });
    assert_eq!(parse_source("  Duration: N/A\n  Stream #0:0: Video: av1, yuv420p, 640x360"), Source { seconds: 0.0, ten_bit: false, audio: None });
  }

  #[test]
  fn arguments_per_encoder() {
    let s = |ten_bit, audio: &str| Source { seconds: 1.0, ten_bit, audio: Some(audio.into()) };
    let out = Path::new("o.mp4");
    let a = args("av1_nvenc", "in.webm", out, &s(false, "opus")).join(" ");
    assert!(a.contains("-i in.webm -map 0:v:0 -map 0:a:0? -map_metadata -1 -map_chapters -1 -fps_mode passthrough -c:v av1_nvenc -preset p6 -rc vbr -cq 24 -b:v 0 -pix_fmt nv12 -c:a copy -movflags +faststart o.mp4"), "{a}");
    let h = args("hevc_nvenc", "in.mkv", out, &s(true, "vorbis")).join(" ");
    assert!(h.contains("-pix_fmt p010le -tag:v hvc1 -c:a aac -b:a 192k"), "{h}");
    let sw = args("libsvtav1", "in.mkv", out, &s(true, "aac")).join(" ");
    assert!(sw.contains("-c:v libsvtav1 -crf 28 -preset 8 -pix_fmt yuv420p10le -c:a copy"), "{sw}");
    assert!(!sw.contains("hvc1"));
    assert!(args("av1_amf", "i", out, &s(false, "mp3")).join(" ").contains("-rc cqp -qp_i 96 -qp_p 100 -pix_fmt nv12 -c:a copy"));
    assert!(args("hevc_qsv", "i", out, &s(false, "flac")).join(" ").contains("-preset slower -global_quality 24 -pix_fmt nv12 -tag:v hvc1 -c:a aac"));
    assert!(args("av1_nvenc", "i", out, &Source { seconds: 1.0, ten_bit: false, audio: None }).join(" ").contains("-c:a aac"), "no audio: -map 0:a:0? maps none");
    assert!(args("av1_nvenc", "i", out, &s(false, "opus")).windows(2).any(|w| w == ["-progress", "pipe:1"]));
  }

  #[test]
  fn progress_lines() {
    assert_eq!(progress_us("out_time_us=2966667"), Some(2_966_667));
    assert_eq!(progress_us("out_time_ms=1000000"), Some(1_000_000));
    assert_eq!(progress_us("out_time_us=N/A"), None);
    assert_eq!(progress_us("out_time=00:00:02.966667"), None);
    assert_eq!(last_line("Svt[info]: a\n[libsvtav1 @ 0] Error x\nSvt[info]: b\n\n"), Some("[libsvtav1 @ 0] Error x"));
  }

  /// A 3 s VP9 webm with opus audio, like the e2e fixtures. Software SVT-AV1 only: a test never touches his GPU.
  fn webm(d: &Path) -> (PathBuf, PathBuf) {
    let exe = which("ffmpeg").expect("the tests need ffmpeg on the PATH");
    let p = d.join("clip.webm");
    let ok = Command::new(&exe)
      .args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30", "-f", "lavfi", "-i", "sine=f=440:r=48000", "-t", "3", "-c:v", "libvpx-vp9", "-b:v", "150k", "-c:a", "libopus", "-shortest"])
      .arg(&p)
      .status()
      .unwrap()
      .success();
    assert!(ok);
    (exe, p)
  }
  fn dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("pawplayer-encode-{}-{tag}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
  }

  #[test]
  fn a_webm_becomes_an_av1_mp4_and_forget_removes_it() {
    let d = dir("real");
    let (exe, src) = webm(&d);
    let out = d.join("encodes").join("clip.1-1.mp4");
    let mut seen = vec![];
    let t = std::time::Instant::now();
    run(&exe, "libsvtav1", &src.to_string_lossy(), &src.to_string_lossy(), &out, &AtomicBool::new(false), &mut |p, _| seen.push(p)).unwrap();
    eprintln!("3 s 320x180 webm encoded with libsvtav1 in {:?}", t.elapsed());
    let b = fs::read(&out).unwrap();
    assert_eq!(&b[4..8], b"ftyp");
    assert!(b.windows(4).any(|w| w == b"av01") && b.windows(4).any(|w| w == b"Opus"), "AV1 video, the opus copied");
    let moov = b.windows(4).position(|w| w == b"moov").unwrap();
    assert!(moov < b.windows(4).position(|w| w == b"mdat").unwrap(), "faststart: the moov is before the media");
    assert!(seen.last().is_some_and(|&p| p > 0.9), "{seen:?}");
    let o = out.to_string_lossy();
    assert_eq!(source_of(&o).as_deref(), Some(&*src.to_string_lossy()));
    forget(&o);
    assert!(!out.exists() && source_of(&o).is_none() && src.exists(), "the MP4 is removed, the webm left as it was");
  }

  #[test]
  fn a_cancel_kills_ffmpeg_and_removes_the_temp() {
    let d = dir("cancel");
    let (exe, src) = webm(&d);
    let out = d.join("clip.2-2.mp4");
    let cancel = AtomicBool::new(false);
    // cancelled at the first progress line, while ffmpeg is still writing
    let r = run(&exe, "libsvtav1", &src.to_string_lossy(), "x", &out, &cancel, &mut |_, _| cancel.store(true, Ordering::SeqCst));
    assert_eq!(r, Err("Cancelled.".into()));
    assert!(!out.exists() && source_of(&out.to_string_lossy()).is_none());
    // a failure says ffmpeg's last line and leaves no file
    let bad = run(&exe, "no_such_encoder", &src.to_string_lossy(), "x", &out, &AtomicBool::new(false), &mut |_, _| {});
    assert!(bad.as_ref().is_err_and(|e| e.contains("Encoder not found")), "{bad:?}");
    assert!(!out.exists() && src.exists());
  }

  #[test]
  fn only_day_old_mp4s_are_cleared() {
    let d = dir("stale");
    fs::write(d.join("new.mp4"), b"x").unwrap();
    fs::write(d.join("old.mp4"), b"x").unwrap();
    fs::write(d.join("old.txt"), b"x").unwrap();
    let old = std::time::SystemTime::now() - std::time::Duration::from_secs(2 * 86_400);
    for n in ["old.mp4", "old.txt"] {
      fs::File::options().write(true).open(d.join(n)).unwrap().set_modified(old).unwrap();
    }
    clear_stale(&d);
    let mut left: Vec<String> = fs::read_dir(&d).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into()).collect();
    left.sort();
    assert_eq!(left, ["new.mp4", "old.txt"]);
  }

  #[test]
  fn the_encode_folder_is_in_the_profile_on_windows() {
    let data = Path::new("D:/data");
    match (std::env::var_os("PAWPLAYER_ENCODES"), std::env::var_os("PAWPLAYER_DATA"), std::env::var_os("USERPROFILE").filter(|_| cfg!(windows))) {
      (Some(e), _, _) => assert_eq!(folder(data), PathBuf::from(e)),
      (None, None, Some(h)) => assert_eq!(folder(data), Path::new(&h).join("PawPlayer").join("encodes")),
      _ => assert_eq!(folder(data), data.join("encodes")),
    }
  }
}
