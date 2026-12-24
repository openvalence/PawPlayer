// media.rs -- local files for the page, the one way on every desktop platform. A file the shell hands over gets an opaque
// id here, and the page (src/lib/file.js) reaches it by that id alone:
//  - A <video> loads it over HTTP from a small server on 127.0.0.1, at /<token>/<id>/<start>-<end>. The range in the path
//    is the whole file, or the video's entry inside a pack, so nothing is unpacked. HTTP because WebKitGTK plays media over
//    http, https and blob only, never from a custom scheme (WebKit bug 146351, tauri#3725).
//  - The page's own reads (the ZIP directory, beans, MP4 headers) are commands that return the bytes of a range, because
//    WebKitGTK may block a fetch from the app's page to loopback as mixed content.
//
// Any program on the PC, and any web page, can reach a port on 127.0.0.1. So a request is answered only when its path
// holds this launch's 128 bit token, its Host is the server's own address (a DNS rebinding page sends its own name), and
// its Origin, if it has one, is the app's page. It takes GET and HEAD, reads files that were handed over and are still the
// size and modified time they had then, and has no other route.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use crate::library::{lock, rd};

const HEAD_MAX: u64 = 16 << 10; // a request's line and headers
const CONNECTIONS_MAX: usize = 64; // a WebView opens 6 to one server
const IDLE: Duration = Duration::from_secs(60); // a kept connection with no request
const CHUNK: usize = 256 << 10;
const READ_MAX: u64 = 256 << 20; // the most one read hands the page
/// The types a URL may ask for (?type=), load.js's MIME. Anything else is served as bytes.
const TYPES: [&str; 4] = ["video/mp4", "video/quicktime", "video/webm", "video/x-matroska"];

/// A file handed over, as it was then.
#[derive(Clone, PartialEq)]
struct Known {
  path: PathBuf,
  len: u64,
  mtime: Option<SystemTime>,
}
impl Known {
  fn of(path: &Path) -> Option<Known> {
    let m = std::fs::metadata(path).ok().filter(|m| m.is_file())?;
    Some(Known { path: path.into(), len: m.len(), mtime: m.modified().ok() })
  }
  /// The file open for reading, or why not: gone, not readable, or not the file that was handed over any more.
  fn open(&self) -> Result<File, String> {
    let p = self.path.display();
    let f = File::open(&self.path).map_err(|e| format!("{p} could not be read: {e}"))?;
    let m = f.metadata().map_err(|e| format!("{p} could not be read: {e}"))?;
    if m.len() != self.len || m.modified().ok() != self.mtime {
      return Err(format!("{p} changed since it was opened. Open it again."));
    }
    Ok(f)
  }
}

pub struct Media {
  /// "127.0.0.1:<port>", the only Host answered
  host: String,
  token: String,
  /// the app's page, the only Origin answered and the only one that may read a frame off the video
  origin: String,
  /// an id is an index here
  files: Mutex<Vec<Known>>,
}

impl Media {
  /// The server, listening on a free port of 127.0.0.1 until the process ends.
  pub fn start(origin: String) -> io::Result<Arc<Media>> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let mut secret = [0u8; 16];
    getrandom::fill(&mut secret).map_err(|e| io::Error::other(e.to_string()))?;
    let me = Arc::new(Media { host: listener.local_addr()?.to_string(), token: crate::edit::hex(&secret), origin, files: Mutex::default() });
    let m = me.clone();
    std::thread::Builder::new().name("media".into()).spawn(move || {
      let slots = Arc::new(()); // one more count per open connection
      for s in listener.incoming() {
        let Ok(s) = s else {
          std::thread::sleep(Duration::from_millis(50)); // out of handles, say: not a busy loop
          continue;
        };
        if Arc::strong_count(&slots) > CONNECTIONS_MAX {
          continue;
        }
        let (m, slot) = (m.clone(), slots.clone());
        let _ = std::thread::Builder::new().name("media connection".into()).spawn(move || {
          let _slot = slot;
          let _ = m.serve(s); // an error is the page letting go of the connection
        });
      }
    })?;
    Ok(me)
  }

  /// Files handed to the page: {files: [{id, name, size, url, path}], missing}. One that is not there joins `missing`.
  pub fn hand_over(&self, paths: Vec<PathBuf>, mut missing: Vec<String>) -> Value {
    let mut files = vec![];
    for p in paths {
      let Some(k) = Known::of(&p) else {
        missing.push(p.to_string_lossy().into_owned());
        continue;
      };
      let size = k.len;
      let mut all = lock(&self.files);
      // ponytail: a linear search, one compare per file handed over this launch; a map if a library makes it slow
      let id = all.iter().position(|x| *x == k).unwrap_or_else(|| {
        all.push(k);
        all.len() - 1
      });
      let name = p.file_name().unwrap_or_default().to_string_lossy();
      files.push(json!({ "id": id, "name": name, "size": size, "url": format!("http://{}/{}/{id}", self.host, self.token), "path": p.to_string_lossy() }));
    }
    json!({ "files": files, "missing": missing })
  }

  /// A handed over file, open, once start..end is inside it.
  fn part(&self, id: usize, start: u64, end: u64) -> Result<File, String> {
    let k = lock(&self.files).get(id).cloned().ok_or("That file was not opened here.")?;
    if start > end || end > k.len {
      return Err(format!("{} has no bytes {start} to {end}.", k.path.display()));
    }
    k.open()
  }
  /// The bytes start..end of a file, for the page's own reads.
  pub fn read(&self, id: usize, start: u64, end: u64) -> Result<Vec<u8>, String> {
    let mut f = self.part(id, start, end)?;
    if end - start > READ_MAX {
      return Err(format!("{} bytes is more than one read takes.", end - start));
    }
    rd(&mut f, start, (end - start) as usize)
  }
  /// The SHA-256 of start..end as hex, taken here so a video's bytes never cross to the page for it.
  pub fn sha256(&self, id: usize, start: u64, end: u64) -> Result<String, String> {
    let mut f = self.part(id, start, end)?;
    f.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    let (mut f, mut sha, mut buf, mut n) = (f.take(end - start), Sha256::new(), vec![0; 1 << 20], 0);
    loop {
      match f.read(&mut buf).map_err(|e| e.to_string())? {
        0 if n == end - start => return Ok(crate::edit::hex(&sha.finalize())),
        0 => return Err("the file is cut short".into()),
        k => {
          sha.update(&buf[..k]);
          n += k as u64;
        }
      }
    }
  }

  // ---- HTTP ----

  /// One connection: its requests, one after the other, until it closes, idles or is refused.
  fn serve(&self, mut w: TcpStream) -> io::Result<()> {
    w.set_nodelay(true)?;
    w.set_read_timeout(Some(IDLE))?; // no write timeout: a paused video leaves its response unread for as long as it is paused
    let mut r = BufReader::new(w.try_clone()?);
    loop {
      let mut head = String::new();
      let mut lines = r.by_ref().take(HEAD_MAX);
      while !head.ends_with("\r\n\r\n") {
        if lines.read_line(&mut head)? == 0 {
          return Ok(()); // closed, or a head over HEAD_MAX
        }
      }
      if !self.answer(&head, &mut w)? {
        return Ok(());
      }
    }
  }

  /// Answers one request. -> whether the connection takes another.
  fn answer(&self, head: &str, w: &mut impl Write) -> io::Result<bool> {
    let mut lines = head.split("\r\n");
    let mut line = lines.next().unwrap_or("").split(' ');
    let (method, target, version) = (line.next().unwrap_or(""), line.next().unwrap_or(""), line.next().unwrap_or(""));
    let headers: Vec<(&str, &str)> = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k, v.trim())).collect();
    let all = |name: &str| headers.iter().filter(|h| h.0.eq_ignore_ascii_case(name)).map(|h| h.1).collect::<Vec<_>>();
    let mut deny = |status: &str| write!(w, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").map(|_| false);
    if all("host") != [self.host.as_str()] || all("origin").iter().any(|o| *o != self.origin) {
      return deny("403 Forbidden");
    }
    if method != "GET" && method != "HEAD" {
      return deny("405 Method Not Allowed\r\nAllow: GET, HEAD");
    }
    if !all("transfer-encoding").is_empty() || all("content-length").iter().any(|n| *n != "0") {
      return deny("400 Bad Request"); // a body would be read as the next request
    }
    let Some((id, start, end, kind)) = self.route(target) else { return deny("404 Not Found") };
    let mut f = match self.part(id, start, end) {
      Ok(f) => f,
      // handed over, and gone or changed since; else an id or a range there never was
      Err(_) if lock(&self.files).get(id).is_some_and(|k| start <= end && end <= k.len) => return deny("410 Gone"),
      Err(_) => return deny("404 Not Found"),
    };
    let len = end - start;
    let (status, a, b) = match range(all("range").first().copied(), len) {
      None => ("200 OK".to_string(), 0, len),
      Some(None) => return deny(&format!("416 Range Not Satisfiable\r\nContent-Range: bytes */{len}")),
      Some(Some((a, b))) => (format!("206 Partial Content\r\nContent-Range: bytes {a}-{}/{len}", b - 1), a, b),
    };
    let keep = version == "HTTP/1.1" && !all("connection").iter().any(|c| c.eq_ignore_ascii_case("close"));
    // no-store: a WebView would copy a multi-gigabyte video into its disk cache
    write!(
      w,
      "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nAccess-Control-Allow-Origin: {}\r\nConnection: {}\r\n\r\n",
      b - a,
      self.origin,
      if keep { "keep-alive" } else { "close" }
    )?;
    if method == "HEAD" {
      return Ok(keep);
    }
    f.seek(SeekFrom::Start(start + a))?;
    let sent = io::copy(&mut BufReader::with_capacity(CHUNK, f.take(b - a)), w)?;
    Ok(keep && sent == b - a) // a file cut short meanwhile: the response cannot be finished, so the connection ends
  }

  /// "/<token>/<id>/<start>-<end>", with an optional "?type=" -> (id, start, end, content type).
  fn route<'a>(&self, target: &'a str) -> Option<(usize, u64, u64, &'a str)> {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let mut parts = path.strip_prefix('/')?.split('/');
    let (token, id, span) = (parts.next()?, parts.next()?, parts.next()?);
    // compared whole, so the time it takes says nothing about how much of a guess is right
    let same = token.len() == self.token.len() && token.bytes().zip(self.token.bytes()).fold(0, |d, (a, b)| d | (a ^ b)) == 0;
    let (start, end) = span.split_once('-')?;
    if !same || parts.next().is_some() {
      return None;
    }
    let kind = query.strip_prefix("type=").filter(|t| TYPES.contains(t)).unwrap_or("application/octet-stream");
    Some((id.parse().ok()?, start.parse().ok()?, end.parse().ok()?, kind))
  }
}

/// A Range header against len bytes. None: send all of it (no header, one that is not valid, or several ranges at once,
/// which RFC 9110 lets a server ignore). Some(None): none of it is there (416). Else first..last+1.
fn range(header: Option<&str>, len: u64) -> Option<Option<(u64, u64)>> {
  let (a, b) = header?.strip_prefix("bytes=")?.split_once('-')?;
  // digits only; a number over 64 bits is past any end
  let num = |s: &str| (!s.is_empty() && s.bytes().all(|c| c.is_ascii_digit())).then(|| s.parse().unwrap_or(u64::MAX));
  let (from, to) = if a.is_empty() {
    (len.saturating_sub(num(b)?), len) // the last b bytes
  } else {
    let from = num(a)?;
    let last = if b.is_empty() { u64::MAX } else { num(b)? };
    if last < from {
      return None;
    }
    (from, last.saturating_add(1).min(len))
  };
  Some((from < to).then_some((from, to)))
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::fs;

  const APP: &str = "http://tauri.localhost";

  fn dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("pawplayer-media-{}-{tag}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
  }
  /// 1 MB of bytes that differ, so a wrong offset shows.
  fn bytes() -> Vec<u8> {
    (0..1_000_000u32).map(|i| (i * 7 % 251) as u8).collect()
  }
  /// The server with one file handed over -> (server, the file, the path of its URL).
  fn one(tag: &str) -> (Arc<Media>, PathBuf, String) {
    let p = dir(tag).join("clip.mp4");
    fs::write(&p, bytes()).unwrap();
    let m = Media::start(APP.into()).unwrap();
    let r = m.hand_over(vec![p.clone()], vec![]);
    let url = r["files"][0]["url"].as_str().unwrap().strip_prefix(&format!("http://{}", m.host)).unwrap().to_string();
    (m, p, url)
  }
  struct Reply {
    status: u16,
    head: String,
    body: Vec<u8>,
  }
  impl Reply {
    fn header(&self, name: &str) -> Option<&str> {
      self.head.lines().find_map(|l| l.split_once(": ").filter(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v))
    }
  }
  /// One response off a connection that stays open.
  fn reply(r: &mut BufReader<TcpStream>, body: bool) -> Reply {
    let mut head = String::new();
    while !head.ends_with("\r\n\r\n") {
      assert!(r.read_line(&mut head).unwrap() > 0, "the connection closed inside a head: {head:?}");
    }
    let mut out = Reply { status: head[9..12].parse().unwrap(), head, body: vec![] };
    let n = if body { out.header("Content-Length").unwrap().parse().unwrap() } else { 0 };
    out.body = vec![0; n];
    r.read_exact(&mut out.body).unwrap();
    out
  }
  fn connect(m: &Media) -> BufReader<TcpStream> {
    let s = TcpStream::connect(&m.host).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    BufReader::new(s)
  }
  fn send(c: &mut BufReader<TcpStream>, m: &Media, method: &str, path: &str, headers: &str) {
    write!(c.get_mut(), "{method} {path} HTTP/1.1\r\nHost: {}\r\n{headers}\r\n", m.host).unwrap();
  }
  fn ask(m: &Media, method: &str, path: &str, headers: &str) -> Reply {
    let mut c = connect(m);
    send(&mut c, m, method, path, headers);
    reply(&mut c, method != "HEAD")
  }
  fn raw(m: &Media, request: &str) -> Reply {
    let mut c = connect(m);
    c.get_mut().write_all(request.as_bytes()).unwrap();
    reply(&mut c, true)
  }

  #[test]
  fn range_headers() {
    let r = |h: &str| range(Some(h), 100);
    assert_eq!(range(None, 100), None);
    assert_eq!(r("bytes=0-"), Some(Some((0, 100))));
    assert_eq!(r("bytes=10-19"), Some(Some((10, 20))));
    assert_eq!(r("bytes=90-500"), Some(Some((90, 100))), "an end past the file is the file's end");
    assert_eq!(r("bytes=99-99999999999999999999999999"), Some(Some((99, 100))));
    assert_eq!(r("bytes=-5"), Some(Some((95, 100))));
    assert_eq!(r("bytes=-500"), Some(Some((0, 100))));
    for none in ["bytes=100-", "bytes=100-200", "bytes=-0"] {
      assert_eq!(r(none), Some(None), "{none}");
    }
    for ignored in ["bytes=5-4", "bytes=a-b", "bytes=-", "bytes=0-1,4-5", "items=0-5", "bytes=+1-5", ""] {
      assert_eq!(r(ignored), None, "{ignored}");
    }
    assert_eq!(range(Some("bytes=0-"), 0), Some(None));
  }

  #[test]
  fn ranges_over_one_connection_and_head() {
    let (m, _, url) = one("ranges");
    let all = bytes();
    let path = format!("{url}/0-1000000?type=video/mp4");
    let mut c = connect(&m);
    for (h, status, want, said) in [
      ("", 200, &all[..], None),
      ("Range: bytes=0-\r\n", 206, &all[..], Some("bytes 0-999999/1000000")),
      ("Range: bytes=500000-\r\n", 206, &all[500_000..], Some("bytes 500000-999999/1000000")),
      ("Range: bytes=7-7\r\n", 206, &all[7..8], Some("bytes 7-7/1000000")),
      ("range: bytes=-3\r\n", 206, &all[999_997..], Some("bytes 999997-999999/1000000")),
      ("Range: bytes=0-1,5-6\r\n", 200, &all[..], None),
    ] {
      send(&mut c, &m, "GET", &path, h);
      let r = reply(&mut c, true);
      assert_eq!((r.status, r.header("Content-Range")), (status, said), "{h}");
      assert!(r.body == want, "{h}: the bytes");
      assert_eq!((r.header("Content-Type"), r.header("Accept-Ranges"), r.header("Cache-Control")), (Some("video/mp4"), Some("bytes"), Some("no-store")));
      assert_eq!(r.header("Access-Control-Allow-Origin"), Some(APP));
    }
    // HEAD: the same head and no body, so the next request on the connection reads right
    send(&mut c, &m, "HEAD", &path, "Range: bytes=10-19\r\n");
    let r = reply(&mut c, false);
    assert_eq!((r.status, r.header("Content-Length"), r.header("Content-Range")), (206, Some("10"), Some("bytes 10-19/1000000")));
    send(&mut c, &m, "GET", &path, "Range: bytes=10-19\r\n");
    assert_eq!(reply(&mut c, true).body, &all[10..20]);
    let r = ask(&m, "GET", &path, "Range: bytes=1000000-\r\n");
    assert_eq!((r.status, r.header("Content-Range")), (416, Some("bytes */1000000")));
  }

  #[test]
  fn many_ranges_at_once() {
    let (m, _, url) = one("many");
    let all = bytes();
    std::thread::scope(|s| {
      for i in 0..24usize {
        let (m, url, all) = (&m, &url, &all);
        s.spawn(move || {
          for k in 0..20 {
            let a = (i * 37_021 + k * 4_999) % 900_000;
            let r = ask(m, "GET", &format!("{url}/0-1000000"), &format!("Range: bytes={a}-{}\r\n", a + 65_535));
            assert!(r.status == 206 && r.body == all[a..a + 65_536]);
          }
        });
      }
    });
  }

  #[test]
  fn an_unread_response_holds_up_no_other() {
    // a paused video: its response is left unread, while another connection is answered
    let p = dir("unread").join("big.mp4");
    fs::write(&p, vec![7u8; 32 << 20]).unwrap();
    let m = Media::start(APP.into()).unwrap();
    let r = m.hand_over(vec![p], vec![]);
    let url = r["files"][0]["url"].as_str().unwrap().rsplit_once(&m.host).unwrap().1.to_string();
    let mut held = connect(&m);
    send(&mut held, &m, "GET", &format!("{url}/0-{}", 32 << 20), "");
    let mut first = [0; 12];
    held.read_exact(&mut first).unwrap();
    assert_eq!(ask(&m, "GET", &format!("{url}/0-{}", 32 << 20), "Range: bytes=5-6\r\n").body, [7, 7]);
  }

  #[test]
  fn only_the_right_token_host_origin_and_method() {
    let (m, _, url) = one("refused");
    let (path, host) = (format!("{url}/0-1000000"), m.host.clone());
    assert_eq!(ask(&m, "GET", &path, "").status, 200);
    assert_eq!(ask(&m, "GET", &path, &format!("Origin: {APP}\r\n")).status, 200);
    // the token: another, none, a part of it, one too long
    let t = &m.token;
    assert_eq!(t.len(), 32, "128 bits as hex");
    let id = url.rsplit('/').next().unwrap();
    let other: String = t.chars().map(|c| if c == '0' { '1' } else { '0' }).collect();
    for bad in [format!("/{other}/{id}/0-9"), format!("/{id}/0-9"), format!("//{id}/0-9"), format!("/{}/{id}/0-9", &t[..31]), format!("/{t}0/{id}/0-9"), "/".into(), "".into(), "*".into(), "/favicon.ico".into(), format!("/{t}"), format!("/{t}/"), format!("/{t}/{id}"), format!("/{t}/{id}/0-9/x"), format!("/{t}/../{id}/0-9"), format!("http://{host}{path}")] {
      let r = ask(&m, "GET", &bad, "");
      assert_eq!((r.status, r.body.len()), (404, 0), "{bad}");
    }
    // an id never handed over, a path in place of an id, and a range outside the file
    for bad in [format!("/{t}/99/0-9"), format!("/{t}/-1/0-9"), format!("/{t}/C:%5CWindows%5Cwin.ini/0-9"), format!("/{t}/{id}/0-1000001"), format!("/{t}/{id}/9-3"), format!("/{t}/{id}/a-b")] {
      assert_eq!(ask(&m, "GET", &bad, "").status, 404, "{bad}");
    }
    // the Host: a DNS rebinding page's own name, localhost, another port, none, two
    for h in ["Host: evil.example\r\n".to_string(), "Host: localhost\r\n".into(), format!("Host: evil.example:{}\r\n", host.rsplit(':').next().unwrap()), "Host: 127.0.0.1:1\r\n".into(), String::new(), format!("Host: {host}\r\nHost: evil.example\r\n")] {
      let r = raw(&m, &format!("GET {path} HTTP/1.1\r\n{h}\r\n"));
      assert_eq!((r.status, r.body.len()), (403, 0), "{h:?}");
    }
    for o in ["https://evil.example", "null", "http://tauri.localhost.evil.example", &format!("http://{host}")] {
      let r = ask(&m, "GET", &path, &format!("Origin: {o}\r\n"));
      assert_eq!((r.status, r.header("Access-Control-Allow-Origin")), (403, None), "{o}");
    }
    for method in ["POST", "PUT", "DELETE", "OPTIONS", "CONNECT", "get"] {
      assert_eq!(ask(&m, method, &path, "").status, 405, "{method}");
    }
    assert_eq!(ask(&m, "GET", &path, "Content-Length: 5\r\n").status, 400);
    assert_eq!(ask(&m, "GET", &path, "Transfer-Encoding: chunked\r\n").status, 400);
    // a type the page has no use for is served as bytes, never as a page
    for (q, want) in [("?type=video/webm", "video/webm"), ("?type=text/html", "application/octet-stream"), ("", "application/octet-stream")] {
      let r = ask(&m, "GET", &format!("{path}{q}"), "Range: bytes=0-0\r\n");
      assert_eq!((r.header("Content-Type"), r.header("X-Content-Type-Options")), (Some(want), Some("nosniff")));
    }
    // a head with no end is dropped, not collected
    let mut c = connect(&m);
    let _ = c.get_mut().write_all(&vec![b'a'; HEAD_MAX as usize + 1]);
    assert_eq!(c.read(&mut [0; 1]).unwrap_or(0), 0);
    // it listens on 127.0.0.1 alone, and two launches share no token
    assert!(m.host.starts_with("127.0.0.1:"));
    assert_ne!(Media::start(APP.into()).unwrap().token, m.token);
  }

  #[test]
  fn a_packs_video_is_a_part_of_the_pack() {
    let pack = Path::new(env!("CARGO_MANIFEST_DIR")).join("../e2e/.out/clip.paw");
    let video = fs::read(pack.with_file_name("clip.mp4")).expect("run npm test first, it builds the fixture");
    let (at, size, _) = crate::library::zip_dir(&mut File::open(&pack).unwrap(), fs::metadata(&pack).unwrap().len()).unwrap()["clip.mp4"];
    let m = Media::start(APP.into()).unwrap();
    let r = m.hand_over(vec![pack], vec![]);
    let url = format!("{}/{at}-{}?type=video/mp4", r["files"][0]["url"].as_str().unwrap().rsplit_once(&m.host).unwrap().1, at + size);
    let whole = ask(&m, "GET", &url, "");
    assert!(whole.status == 200 && whole.body == video);
    let tail = ask(&m, "GET", &url, "Range: bytes=-100\r\n");
    assert_eq!(tail.header("Content-Range"), Some(&*format!("bytes {}-{}/{size}", size - 100, size - 1)), "the range counts from the entry");
    assert!(tail.body == video[video.len() - 100..]);
    // the page's own reads of the same part
    assert!(m.read(0, at, at + 16).unwrap() == video[..16]);
    assert_eq!(m.sha256(0, at, at + size).unwrap(), crate::edit::hex(&Sha256::digest(&video)));
  }

  #[test]
  fn a_file_that_changed_or_vanished() {
    let (m, p, url) = one("changed");
    let path = format!("{url}/0-1000000");
    assert_eq!(ask(&m, "GET", &path, "").status, 200);
    let r = m.hand_over(vec![p.clone(), p.with_file_name("gone.mp4"), p.parent().unwrap().into()], vec!["first".into()]);
    assert_eq!(r["files"][0]["id"], 0, "the same file keeps its id");
    assert_eq!(r["files"].as_array().unwrap().len(), 1, "a folder and a missing file are not handed over");
    assert_eq!(r["missing"].as_array().unwrap().len(), 3);
    // the same size, another time: the offsets the page has may be wrong now
    File::options().write(true).open(&p).unwrap().set_modified(SystemTime::now() + Duration::from_secs(5)).unwrap();
    assert_eq!(ask(&m, "GET", &path, "").status, 410);
    assert!(m.read(0, 0, 4).unwrap_err().contains("changed since it was opened"));
    let again = m.hand_over(vec![p.clone()], vec![]);
    assert_eq!(again["files"][0]["id"], 1, "opened again it gets a new id");
    assert_eq!(m.read(1, 0, 4).unwrap(), &bytes()[..4]);
    fs::remove_file(&p).unwrap();
    let new = path.replacen("/0/", "/1/", 1);
    assert_eq!((ask(&m, "GET", &new, "").status, ask(&m, "HEAD", &new, "").status), (410, 410));
    assert!(m.read(1, 0, 4).unwrap_err().contains("could not be read"));
    assert!(m.sha256(1, 0, 4).is_err());
    assert!(m.read(7, 0, 1).is_err() && m.read(1, 0, 1_000_001).is_err());
  }

  #[test]
  fn a_file_being_served_can_be_replaced() {
    // Save renames a new pack over the old one while a video may still read it
    let p = dir("replace").join("a.paw");
    fs::write(&p, vec![1u8; 32 << 20]).unwrap();
    let m = Media::start(APP.into()).unwrap();
    let r = m.hand_over(vec![p.clone()], vec![]);
    let url = r["files"][0]["url"].as_str().unwrap().rsplit_once(&m.host).unwrap().1.to_string();
    let mut c = connect(&m);
    send(&mut c, &m, "GET", &format!("{url}/0-{}", 32 << 20), "");
    c.read_exact(&mut [0; 12]).unwrap();
    let new = p.with_file_name("a.tmp");
    fs::write(&new, b"new").unwrap();
    fs::rename(&new, &p).unwrap();
    assert_eq!(fs::read(&p).unwrap(), b"new");
  }
}
