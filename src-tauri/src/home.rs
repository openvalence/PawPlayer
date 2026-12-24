// home.rs -- the installed app's own data folder, and the one-time copy of what the test-signed package kept.
// Windows shows a packaged app %LOCALAPPDATA% as its own files over everyone's, so the folder of an unpackaged PawPlayer (the
// portable exe, a dev build) shows through where the package has no file. The package therefore uses its folder by its
// real path, for the library and for WebView2, whose Local Storage holds the page's settings.
// A package signed for another publisher is another app to Windows, with a folder of its own. On its first start it takes
// over what the package signed with the test certificate kept (OLD). The old folder is only read.
use std::{fs, io, path::{Path, PathBuf}};

/// The family of the package signed with OpenValence's test certificate.
const OLD: &str = "OpenValence.PawPlayer_tdbgarf26mbq2";
/// WebView2 keeps the page's settings here; the rest of its profile is caches and its own state.
const SETTINGS: &str = "EBWebView/Default/Local Storage";

#[cfg(windows)]
fn family() -> Option<String> {
  use windows_sys::Win32::Storage::Packaging::Appx::GetCurrentPackageFamilyName;
  let mut buf = [0u16; 256]; // PACKAGE_FAMILY_NAME_MAX_LENGTH is 64
  let mut n = buf.len() as u32;
  // SAFETY: n is the buffer's length in; out, the length written with its NUL. Not packaged: APPMODEL_ERROR_NO_PACKAGE.
  let err = unsafe { GetCurrentPackageFamilyName(&mut n, buf.as_mut_ptr()) };
  (err == 0 && n > 1).then(|| String::from_utf16_lossy(&buf[..n as usize - 1]))
}
#[cfg(not(windows))]
fn family() -> Option<String> { None }

/// (this package's data folder, the old package's when this is another one); None when not installed as a package.
pub fn packaged(id: &str) -> Option<(PathBuf, Option<PathBuf>)> {
  Some(folders(&family()?, Path::new(&std::env::var_os("LOCALAPPDATA")?), id))
}
fn folders(family: &str, local: &Path, id: &str) -> (PathBuf, Option<PathBuf>) {
  let of = |f: &str| local.join("Packages").join(f).join("LocalCache").join("Local").join(id);
  (of(family), (family != OLD).then(|| of(OLD)))
}

/// Copies the library, the thumbnails, the window's place, the Stash address and the page's settings from `old` to `new`,
/// when `new` has nothing yet. -> whether it did. The copy is made beside `new` and renamed, so a start that is cut short
/// leaves no half of it.
pub fn take_over(old: &Path, new: &Path) -> io::Result<bool> {
  if !old.is_dir() || fs::read_dir(new).is_ok_and(|mut d| d.next().is_some()) { return Ok(false); }
  let part = new.with_extension("incoming");
  if part.exists() { fs::remove_dir_all(&part)?; }
  fs::create_dir_all(&part)?;
  for e in fs::read_dir(old)? {
    let e = e?;
    if e.file_name() != "EBWebView" { copy(&e.path(), &part.join(e.file_name()))?; }
  }
  if old.join(SETTINGS).is_dir() { copy(&old.join(SETTINGS), &part.join(SETTINGS))?; }
  if new.exists() { fs::remove_dir(new)?; } // empty, or this fails
  fs::rename(&part, new)?;
  Ok(true)
}
fn copy(from: &Path, to: &Path) -> io::Result<()> {
  if !from.is_dir() { return fs::copy(from, to).map(|_| ()); }
  fs::create_dir_all(to)?;
  for e in fs::read_dir(from)? {
    let e = e?;
    if e.file_name() != "LOCK" { copy(&e.path(), &to.join(e.file_name()))?; } // the database's lock: empty, and held while it is open
  }
  Ok(())
}

/// take_over() before the window opens. When it fails the choice is to try again or to start with nothing, since the app
/// makes files of its own as soon as it runs and the copy is not made after that.
pub fn take_over_or_ask(old: &Path, new: &Path) {
  while let Err(e) = take_over(old, new) {
    let again = rfd::MessageDialog::new().set_level(rfd::MessageLevel::Warning).set_title("PawPlayer").set_buttons(rfd::MessageButtons::YesNo)
      .set_description(format!("The library and settings of the old PawPlayer could not be copied: {e}\n\nTry again? No starts with an empty library. The old one keeps its files either way."))
      .show();
    if again != rfd::MessageDialogResult::Yes { return; }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn each_package_has_its_folder_and_only_another_one_takes_the_old_over() {
    let at = |f: &str| Path::new("L").join("Packages").join(f).join("LocalCache").join("Local").join("app");
    assert_eq!(folders("OpenValence.PawPlayer_new", Path::new("L"), "app"), (at("OpenValence.PawPlayer_new"), Some(at(OLD))));
    assert_eq!(folders(OLD, Path::new("L"), "app"), (at(OLD), None));
    assert!(packaged("app").is_none(), "a test run is not packaged");
  }

  #[test]
  fn the_old_data_is_copied_once_and_nothing_newer_is_touched() {
    let d = std::env::temp_dir().join(format!("pawplayer-home-{}", std::process::id()));
    let (old, new) = (d.join("old/org.app.player"), d.join("new/org.app.player"));
    let put = |p: PathBuf, s: &str| { fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, s).unwrap(); };
    let read = |p: PathBuf| fs::read_to_string(p).unwrap();
    assert!(!take_over(&old, &new).unwrap(), "no old package");
    assert!(!new.exists());
    put(old.join("index.json"), "library");
    put(old.join("thumbs/a.jpg"), "frame");
    put(old.join(SETTINGS).join("leveldb/CURRENT"), "settings");
    put(old.join(SETTINGS).join("leveldb/LOCK"), "");
    put(old.join("EBWebView/Default/Cache/x"), "cache");
    put(new.with_extension("incoming").join("index.json"), "half of an earlier try");
    fs::create_dir_all(&new).unwrap();
    assert!(take_over(&old, &new).unwrap(), "an empty folder is no data");
    assert_eq!((read(new.join("index.json")), read(new.join("thumbs/a.jpg")), read(new.join(SETTINGS).join("leveldb/CURRENT"))), ("library".into(), "frame".into(), "settings".into()));
    assert!(!new.join("EBWebView/Default/Cache").exists() && !new.join(SETTINGS).join("leveldb/LOCK").exists());
    assert!(!new.with_extension("incoming").exists());
    put(new.join("index.json"), "newer");
    put(old.join("index.json"), "old again");
    assert!(!take_over(&old, &new).unwrap(), "once");
    assert_eq!((read(new.join("index.json")), read(old.join("index.json"))), ("newer".into(), "old again".into()));
    // a folder with settings alone is in use too
    fs::remove_dir_all(&new).unwrap();
    put(new.join(SETTINGS).join("leveldb/CURRENT"), "mine");
    assert!(!take_over(&old, &new).unwrap());
    assert!(!new.join("index.json").exists());
    fs::remove_dir_all(&d).unwrap();
  }
}
