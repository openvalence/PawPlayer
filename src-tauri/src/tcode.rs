//! TCode devices (OSR2, SR6) over a serial port or UDP: the page writes the lines (src/lib/tcode.js), this carries them.
//! One thread writes, so a slow port never holds the window and the lines keep their order. A write that fails ends the
//! connection, and the next line sent says so. The device is told to stop when the main window closes, and when the page
//! goes silent for LATE: it sends an empty line several times a second while it times moves, and from the first one on
//! every line is a sign of life, until a DSTOP. A page that never sent one is not watched.
//! A test (PAWPLAYER_DATA is set) sees no serial port and reaches one address, PAWPLAYER_TCODE on 127.0.0.1.

use std::io::{Read, Write};
use std::net::{ToSocketAddrs, UdpSocket};
use std::sync::mpsc::{sync_channel, Receiver, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const BAUD: u32 = 115_200;
const ASK: &[u8] = b"D0\nD1\nD2\n";
const ASK_FOR: Duration = Duration::from_millis(2500); // an ESP32 starts over when its port is opened
const ASK_EVERY: Duration = Duration::from_millis(700);
/// Lines waiting to be written. A port that falls this far behind (over a second of moves) is not keeping up.
const WAITING: usize = 64;

/// Longer than the page's own limit and its beat together (src/lib/device.js LATE_MS, BEAT_EVERY), so a stop from here always
/// finds the page starting over as well.
const LATE: Duration = Duration::from_millis(1200);
const STOP: &str = "V00000 DSTOP\n";

enum Link {
  Serial(Box<dyn serialport::SerialPort>),
  Udp(UdpSocket),
}
impl Link {
  fn write(&mut self, b: &[u8]) -> std::io::Result<()> {
    match self {
      Link::Serial(p) => p.write_all(b),
      Link::Udp(s) => s.send(b).map(|_| ()),
    }
  }
  fn read(&mut self, b: &mut [u8]) -> usize {
    match self {
      Link::Serial(p) => p.read(b),
      Link::Udp(s) => s.recv(b),
    }
    .unwrap_or(0)
  }
}

struct Open {
  tx: SyncSender<String>,
  writer: std::thread::JoinHandle<()>,
}
#[derive(Default)]
pub struct Tcode(Mutex<Option<Open>>);

/// A test's own fake: Some("") in a test that names none, None outside a test.
fn only() -> Option<String> {
  std::env::var_os("PAWPLAYER_DATA").map(|_| std::env::var("PAWPLAYER_TCODE").unwrap_or_default())
}
fn allowed(only: Option<&str>, via: &str, host: &str) -> bool {
  only.is_none_or(|o| via == "udp" && host == o && o.starts_with("127.0.0.1:"))
}

/// The serial ports there are, USB ones first: [(name, what it says it is)].
pub fn ports() -> Vec<(String, String)> {
  if only().is_some() {
    return vec![];
  }
  let mut l: Vec<_> = serialport::available_ports()
    .unwrap_or_default()
    .into_iter()
    .map(|p| match p.port_type {
      serialport::SerialPortType::UsbPort(u) => (0, p.port_name, u.product.unwrap_or_else(|| "USB".into())),
      serialport::SerialPortType::BluetoothPort => (2, p.port_name, "Bluetooth".into()),
      _ => (1, p.port_name, String::new()),
    })
    .collect();
  l.sort();
  l.into_iter().map(|(_, n, d)| (n, d)).collect()
}

fn connect(via: &str, host: &str) -> Result<Link, String> {
  if via == "udp" {
    let all: Vec<_> = host.to_socket_addrs().map_err(|e| format!("{host} is not an address that can be found ({e}). It is host:port."))?.collect();
    let to = all.iter().find(|a| a.is_ipv4()).or(all.first()).ok_or(format!("{host} was not found."))?;
    let s = UdpSocket::bind(if to.is_ipv4() { "0.0.0.0:0" } else { "[::]:0" }).map_err(|e| e.to_string())?;
    s.connect(to).map_err(|e| e.to_string())?;
    s.set_read_timeout(Some(Duration::from_millis(50))).map_err(|e| e.to_string())?;
    return Ok(Link::Udp(s));
  }
  let mut p = serialport::new(via, BAUD).timeout(Duration::from_millis(50)).open().map_err(|e| format!("{via} could not be opened ({e}). Another program may have it."))?;
  let _ = p.write_data_terminal_ready(true); // an Arduino with its own USB sends nothing without it
  Ok(Link::Serial(p))
}

/// What it answers to D0, D1 and D2, asked again until it lists its axes; "" from a device that says nothing.
fn ask(link: &mut Link, max: Duration) -> Result<String, String> {
  let (t0, mut text, mut asked, mut b) = (Instant::now(), String::new(), None::<Instant>, [0u8; 1024]);
  while t0.elapsed() < max {
    if asked.is_none_or(|a| a.elapsed() >= ASK_EVERY) {
      link.write(ASK).map_err(|e| format!("The device took no command ({e})."))?;
      asked = Some(Instant::now());
      text.clear();
    }
    let n = link.read(&mut b);
    if n == 0 {
      std::thread::sleep(Duration::from_millis(5)); // UDP to a closed port returns at once
      if text.lines().any(|l| l.starts_with("L0")) {
        break;
      }
    }
    text.push_str(&String::from_utf8_lossy(&b[..n]));
  }
  Ok(text)
}

fn write_all(mut link: Link, rx: Receiver<String>) {
  let mut watched = false;
  loop {
    let line = match rx.recv_timeout(if watched { LATE } else { Duration::from_secs(3600) }) {
      Ok(l) if l.is_empty() => {
        watched = true;
        continue;
      }
      Ok(l) => l,
      Err(RecvTimeoutError::Timeout) if watched => STOP.into(),
      Err(RecvTimeoutError::Timeout) => continue,
      Err(RecvTimeoutError::Disconnected) => break,
    };
    watched &= !line.contains("DSTOP");
    if link.write(line.as_bytes()).is_err() {
      return;
    }
  }
  if let Link::Serial(p) = &mut link {
    let _ = p.flush();
  }
}

impl Tcode {
  pub fn open(&self, via: &str, host: &str) -> Result<String, String> {
    if !allowed(only().as_deref(), via, host) {
      if let Ok(data) = std::env::var("PAWPLAYER_DATA") {
        let f = std::fs::OpenOptions::new().create(true).append(true).open(format!("{data}.refused"));
        let _ = f.and_then(|mut f| writeln!(f, "the app: a TCode device on {via} {host}"));
      }
      return Err("A test reaches no real device.".into());
    }
    self.close();
    let mut link = connect(via, host)?;
    let text = ask(&mut link, ASK_FOR)?;
    let (tx, rx) = sync_channel(WAITING);
    let writer = std::thread::spawn(move || write_all(link, rx));
    *self.0.lock().unwrap() = Some(Open { tx, writer });
    Ok(text)
  }
  pub fn send(&self, line: String) -> Result<(), String> {
    match self.0.lock().unwrap().as_ref().ok_or("not connected")?.tx.try_send(line) {
      Ok(()) => Ok(()),
      Err(TrySendError::Full(_)) => Err("it does not keep up".into()),
      Err(TrySendError::Disconnected(_)) => Err("it was unplugged or switched off".into()),
    }
  }
  /// Every axis held where it is, then the connection closed once that is written.
  pub fn close(&self) {
    if let Some(o) = self.0.lock().unwrap().take() {
      let _ = o.tx.send(STOP.into());
      drop(o.tx);
      let _ = o.writer.join();
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_test_reaches_its_own_fake_alone() {
    let o = Some("127.0.0.1:5000");
    assert!(allowed(o, "udp", "127.0.0.1:5000"));
    for (via, host) in [("udp", "127.0.0.1:5001"), ("udp", "tcode.local:8000"), ("COM5", "127.0.0.1:5000"), ("COM5", "")] {
      assert!(!allowed(o, via, host), "{via} {host}");
      assert!(!allowed(Some(""), via, host));
      assert!(allowed(None, via, host));
    }
    assert!(!allowed(Some("192.0.2.2:8000"), "udp", "192.0.2.2:8000"));
  }

  #[test]
  fn a_page_that_goes_silent_is_stopped_once_and_only_once_it_beat() {
    let dev = UdpSocket::bind("127.0.0.1:0").unwrap();
    dev.set_read_timeout(Some(Duration::from_millis(100))).unwrap();
    let link = connect("udp", &dev.local_addr().unwrap().to_string()).unwrap();
    let (tx, rx) = sync_channel(WAITING);
    let writer = std::thread::spawn(move || write_all(link, rx));
    let got = |ms: u64| {
      let (t0, mut l, mut b) = (Instant::now(), vec![], [0u8; 64]);
      while t0.elapsed() < Duration::from_millis(ms) {
        if let Ok(n) = dev.recv(&mut b) {
          l.push(String::from_utf8_lossy(&b[..n]).into_owned());
        }
      }
      l
    };
    tx.send("V05000I20\n".into()).unwrap();
    assert_eq!(got(1600), ["V05000I20\n"], "it never beat");
    for _ in 0..8 {
      tx.send(String::new()).unwrap();
      std::thread::sleep(Duration::from_millis(200));
    }
    tx.send("V06000I20\n".into()).unwrap();
    assert_eq!(got(900), ["V06000I20\n"], "the beats are not sent, and it is not late yet");
    assert_eq!(got(2600), [STOP], "silent: stopped, once");
    tx.send(String::new()).unwrap();
    tx.send(STOP.into()).unwrap();
    assert_eq!(got(1600), [STOP], "a stop ends the watch");
    drop(tx);
    writer.join().unwrap();
  }

  #[test]
  fn lines_arrive_in_order_and_closing_stops_the_device() {
    let dev = UdpSocket::bind("127.0.0.1:0").unwrap();
    dev.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    let mut link = connect("udp", &dev.local_addr().unwrap().to_string()).unwrap();
    let answers = std::thread::spawn(move || {
      let mut b = [0u8; 256];
      let (n, from) = dev.recv_from(&mut b).unwrap();
      assert_eq!(&b[..n], ASK);
      dev.send_to(b"SR6\nTCode v0.3\nL0 0 9999 Up\nR1 0 9999 Roll\n", from).unwrap();
      let mut got = vec![];
      while got.last() != Some(&"V00000 DSTOP\n".to_string()) {
        let n = dev.recv(&mut b).unwrap();
        got.push(String::from_utf8_lossy(&b[..n]).into_owned());
      }
      got
    });
    assert!(ask(&mut link, ASK_FOR).unwrap().contains("R1 0 9999"));
    let (tx, rx) = sync_channel(WAITING);
    let writer = std::thread::spawn(move || write_all(link, rx));
    let t = Tcode(Mutex::new(Some(Open { tx, writer })));
    for i in 0..20 {
      t.send(format!("L0{i:04}I20\n")).unwrap();
    }
    t.close();
    let got = answers.join().unwrap();
    assert_eq!(got.len(), 21);
    assert_eq!((got[0].as_str(), got[19].as_str()), ("L00000I20\n", "L00019I20\n"));
    assert!(t.send("L00000I20\n".into()).is_err(), "closed");
  }
}
