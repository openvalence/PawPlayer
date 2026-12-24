// stash.rs -- the Stash connection kept between launches: the address in stash.json in the app's local data folder (where
// the library's index is), and the API key apart from it. On Windows the key is in Credential Manager (generic credential
// `PawPlayer/Stash`), never in a file. On Linux and macOS it is in stash.key beside stash.json, a file only the user can
// read. The Secret Service was the other choice there. It needs a keyring daemon, which a desktop without GNOME or KDE may
// lack, and a new dependency, while any program the user runs can ask it for the key just as well. The Stash panel says
// where the key is. A test instance (PAWPLAYER_DATA set) keeps the key in memory, so no test reads or writes the owner's
// key.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn memory() -> bool {
  cfg!(test) || std::env::var_os("PAWPLAYER_DATA").is_some()
}
static KEY: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

fn key_read(dir: &Path) -> Result<Option<String>, String> {
  if memory() {
    return Ok(KEY.lock().unwrap_or_else(|e| e.into_inner()).clone());
  }
  cred::read(dir)
}
fn key_write(dir: &Path, k: &str) -> Result<(), String> {
  if memory() {
    *KEY.lock().unwrap_or_else(|e| e.into_inner()) = (!k.is_empty()).then(|| k.to_string());
    return Ok(());
  }
  if k.is_empty() { cred::delete(dir) } else { cred::write(dir, k) }
}

fn file(dir: &Path) -> PathBuf {
  dir.join("stash.json")
}

/// {url, apiKey}: empty strings when none was kept.
pub fn get(dir: &Path) -> Result<Value, String> {
  let url = std::fs::read(file(dir)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|v| v["url"].as_str().map(String::from)).unwrap_or_default();
  Ok(json!({ "url": url, "apiKey": key_read(dir)?.unwrap_or_default() }))
}

/// Keeps both; an empty key removes the kept one. The address goes to a temp file first, then over stash.json.
pub fn set(dir: &Path, url: &str, api_key: &str) -> Result<(), String> {
  std::fs::create_dir_all(dir).map_err(|e| format!("The Stash address could not be saved: {e}"))?;
  let tmp = dir.join("stash.json.tmp");
  std::fs::write(&tmp, serde_json::to_vec(&json!({ "url": url.trim() })).unwrap()).and_then(|_| std::fs::rename(&tmp, file(dir))).map_err(|e| format!("The Stash address could not be saved: {e}"))?;
  key_write(dir, api_key.trim())
}

#[cfg(windows)]
mod cred {
  use std::path::Path;
  use windows_sys::Win32::Security::Credentials::{CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC};
  const TARGET: &str = "PawPlayer/Stash";
  const ERROR_NOT_FOUND: i32 = 1168;

  fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
  }
  fn failed(what: &str) -> String {
    format!("Credential Manager could not {what} the Stash API key: {}", std::io::Error::last_os_error())
  }
  fn not_found() -> bool {
    std::io::Error::last_os_error().raw_os_error() == Some(ERROR_NOT_FOUND)
  }
  pub fn write(_: &Path, secret: &str) -> Result<(), String> {
    let (mut t, mut blob) = (wide(TARGET), secret.as_bytes().to_vec());
    let c = CREDENTIALW { Type: CRED_TYPE_GENERIC, TargetName: t.as_mut_ptr(), CredentialBlobSize: blob.len() as u32, CredentialBlob: blob.as_mut_ptr(), Persist: CRED_PERSIST_LOCAL_MACHINE, ..Default::default() };
    // SAFETY: c and the buffers it points into live until the call returns.
    if unsafe { CredWriteW(&c, 0) } == 0 {
      return Err(failed("save"));
    }
    Ok(())
  }
  pub fn read(_: &Path) -> Result<Option<String>, String> {
    let t = wide(TARGET);
    let mut p: *mut CREDENTIALW = std::ptr::null_mut();
    // SAFETY: on success p points at a CREDENTIALW the system allocated, freed with CredFree below.
    if unsafe { CredReadW(t.as_ptr(), CRED_TYPE_GENERIC, 0, &mut p) } == 0 {
      return if not_found() { Ok(None) } else { Err(failed("read")) };
    }
    let bytes = unsafe {
      let c = &*p;
      let b = if c.CredentialBlob.is_null() { Vec::new() } else { std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec() };
      CredFree(p as *const _);
      b
    };
    String::from_utf8(bytes).map(Some).map_err(|_| "The Stash API key in Credential Manager is not text: set it again".into())
  }
  pub fn delete(_: &Path) -> Result<(), String> {
    let t = wide(TARGET);
    // SAFETY: t is a NUL-terminated UTF-16 string.
    if unsafe { CredDeleteW(t.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 && !not_found() {
      return Err(failed("remove"));
    }
    Ok(())
  }
}
#[cfg(not(windows))]
use key_file as cred;
/// The key in a file only the user can read, for Linux and macOS (on Windows built for the tests alone).
#[cfg(any(not(windows), test))]
mod key_file {
  use std::io::{ErrorKind, Write};
  use std::path::{Path, PathBuf};

  fn file(dir: &Path) -> PathBuf {
    dir.join("stash.key")
  }
  pub fn write(dir: &Path, secret: &str) -> Result<(), String> {
    let tmp = dir.join("stash.key.tmp");
    let _ = std::fs::remove_file(&tmp); // one left by a crash may have other rights
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600); // from the start, so it is never readable by others
    let put = || o.open(&tmp).and_then(|mut f| f.write_all(secret.as_bytes()).and_then(|_| f.sync_all())).and_then(|_| std::fs::rename(&tmp, file(dir)));
    put().map_err(|e| format!("The Stash API key could not be saved: {e}"))
  }
  pub fn read(dir: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(file(dir)) {
      Ok(k) => Ok(Some(k)),
      Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
      Err(e) => Err(format!("The Stash API key could not be read: {e}")),
    }
  }
  pub fn delete(dir: &Path) -> Result<(), String> {
    match std::fs::remove_file(file(dir)) {
      Err(e) if e.kind() != ErrorKind::NotFound => Err(format!("The Stash API key could not be removed: {e}")),
      _ => Ok(()),
    }
  }
}

#[cfg(test)]
mod tests {
  #[test]
  fn a_key_file_is_the_users_alone() {
    use super::key_file::{delete, read, write};
    let d = std::env::temp_dir().join(format!("pawplayer-key-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    assert_eq!(read(&d), Ok(None));
    delete(&d).unwrap();
    write(&d, "k1").unwrap();
    write(&d, "k2").unwrap();
    assert_eq!(read(&d), Ok(Some("k2".into())));
    assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1, "no temp file left");
    #[cfg(unix)]
    assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(d.join("stash.key")).unwrap().permissions()) & 0o777, 0o600);
    delete(&d).unwrap();
    assert_eq!(read(&d), Ok(None));
    let _ = std::fs::remove_dir_all(&d);
  }
  #[test]
  fn the_address_and_key_survive_and_an_empty_key_clears() {
    let d = std::env::temp_dir().join(format!("pawplayer-stash-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(super::get(&d).unwrap(), serde_json::json!({ "url": "", "apiKey": "" }));
    super::set(&d, " http://stash.test:9999 ", " k1 ").unwrap();
    assert_eq!(super::get(&d).unwrap(), serde_json::json!({ "url": "http://stash.test:9999", "apiKey": "k1" }));
    assert!(!std::fs::read_to_string(d.join("stash.json")).unwrap().contains("k1"), "the key never goes in the file");
    super::set(&d, "http://stash.test:9999", "").unwrap();
    assert_eq!(super::get(&d).unwrap()["apiKey"], "");
    let _ = std::fs::remove_dir_all(&d);
  }
}
