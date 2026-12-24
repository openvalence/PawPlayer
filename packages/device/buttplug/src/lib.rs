// paw-buttplug (packages/device/buttplug, was Pawscript's src-tauri/src/buttplug.rs) -- the embedded buttplug server for
// device playback (packages/device/bridge.js): toys from the btleplug, serial and hid managers, driven in process. Shared by
// Pawscript and PawPlayer: each app's Tauri crate manages a Buttplug and registers the bp_* commands below. Trimmed from
// Phosphor's src-tauri/src/buttplug.rs (same fork, same calls): no websocket listener, no virtual machine device, no saved
// device config.
//
// Constraints:
// - In process only: nothing listens on a port, so no other app can reach the device through us. Intiface
//   Central and this server cannot both hold one BLE toy: the panel says so when a scan finds nothing.
// - Starts only when the webview asks (bp_start, the Device panel's Connect); never at launch.
// - Every command is async: buttplug spawns on the ambient tokio runtime, and Tauri runs sync commands on the
//   main thread, outside it.
// - Motion goes through `op`, a handshaken server over the device manager, so every command gets upstream's
//   range checks (a position outside the feature's step range is refused there, not clamped).
// - stop_all() is the hard stop: the main window's Destroyed event calls it (hooked at start) as well as the webview.
//   Upstream's StopCmd sends nothing to a position output (the fork's stop list, device_handle.rs, skips them), so a
//   stroker would finish its move: stop_all() first holds each moving stroker where it is now, a position command to
//   the point along the last move we sent it (Move). A move from an unknown start, and one the device refused, has no
//   such point: it gets the target it already has as slowly as the device goes (CREEP_MS), which cannot turn it around
//   or jump; the protocols that work out a speed from the last target come to 0. An output at rest gets nothing: a
//   position command is the one thing that would move it (somebody may have moved it by hand since).
//   Ok means every one of these reached its device.
// - A page that times the moves says it is alive (bp_beat, several times a second). When it goes silent for LATE (it
//   hung, crashed, reloaded, or its timers were slowed) while a move runs, stop_all() runs here (paw-wjpsx). A page that
//   never beats is not watched; the next beat is told of the stop, so the page starts over from an unknown position.
// Events: bp://devices (Device[]), bp://scanning (bool).

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use buttplug_core::message::{
  ButtplugClientMessageV4, ButtplugMessageSpecVersion, ButtplugServerMessageV4, DeviceFeature, DeviceFeatureOutput,
  DeviceListV4, OutputCmdV4, OutputCommand, OutputHwPositionWithDuration, OutputType, RequestDeviceListV0,
  RequestServerInfoV4, StartScanningV0, StopCmdV4, StopScanningV0,
};
use buttplug_server::device::{ServerDeviceManager, ServerDeviceManagerBuilder};
use buttplug_server::message::spec_enums::ButtplugCheckedClientMessageV4;
use buttplug_server::message::{ButtplugClientMessageVariant, ButtplugServerMessageVariant};
use buttplug_server::{ButtplugServer, ButtplugServerBuilder};
use buttplug_server_device_config::load_protocol_configs;
use futures::StreamExt;
use serde::Serialize;
use tauri::async_runtime::{JoinHandle, Mutex};
use tauri::{AppHandle, Emitter, Manager};

const SERVER_NAME: &str = "Pawscript";
/// A hold (StopAll on a moving stroker): a position command to where it is now, over this long (ms).
const HOLD_MS: u32 = 100;
/// A stop for a move whose position is unknown: its own target, over this long (ms; the device's longest when shorter).
const CREEP_MS: u32 = 60_000;
/// A stroker this long past the end of its move is at rest: a command arrives late over Bluetooth.
const AT_REST: Duration = Duration::from_millis(500);
/// No beat from the page for this long while a move runs: the page is late. Longer than the page's own limit and its
/// beat together (playback.svelte.js LATE_MS, BEAT_MS): a stop from here always finds the page starting over as well.
const LATE: Duration = Duration::from_millis(1200);

/// A position actuator: `range` in the steps bp_linear takes, `ms` its duration range.
#[derive(Clone, Serialize)]
pub struct Linear {
  feature: u32,
  range: [i32; 2],
  ms: Option<[i32; 2]>,
}

#[derive(Clone, Serialize)]
pub struct Device {
  index: u32,
  name: String,
  /// Upstream batches a device's commands in this window (ms).
  gap_ms: u32,
  linear: Vec<Linear>,
  /// Every other output type the device has (Vibrate, Rotate, ...): listed, never driven.
  other: Vec<String>,
}

fn linear_of(f: &DeviceFeature) -> Option<Linear> {
  let t = OutputType::HwPositionWithDuration;
  if !f.contains_output(t) {
    return None;
  }
  let r = f.get_output_limits(t)?.step_limit();
  let ms = match f.get_output(t) {
    Some(DeviceFeatureOutput::HwPositionWithDuration(p)) => Some([p.duration().start(), p.duration().end()]),
    _ => None,
  };
  Some(Linear { feature: f.feature_index(), range: [r.start(), r.end()], ms })
}

fn device_list(dl: &DeviceListV4) -> Vec<Device> {
  let mut out: Vec<Device> = dl
    .devices()
    .values()
    .map(|d| {
      let feats = d.device_features().values();
      let linear: Vec<Linear> = feats.clone().filter_map(linear_of).collect();
      let mut other: Vec<String> = Vec::new();
      for f in feats {
        if let Ok(serde_json::Value::Object(m)) = serde_json::to_value(f) {
          if let Some(serde_json::Value::Object(o)) = m.get("Output") {
            other.extend(o.keys().filter(|k| k.as_str() != "HwPositionWithDuration").cloned());
          }
        }
      }
      other.sort();
      other.dedup();
      Device {
        index: d.device_index(),
        name: d.device_display_name().clone().unwrap_or_else(|| d.device_name().clone()),
        gap_ms: d.device_message_timing_gap(),
        linear,
        other,
      }
    })
    .collect();
  out.sort_by_key(|d| d.index);
  out
}

async fn op_call(op: &ButtplugServer, msg: ButtplugClientMessageV4) -> Result<ButtplugServerMessageV4, String> {
  match op.parse_message(ButtplugClientMessageVariant::V4(msg)).await {
    Ok(ButtplugServerMessageVariant::V4(m)) => Ok(m),
    Err(ButtplugServerMessageVariant::V4(ButtplugServerMessageV4::Error(e))) => Err(e.error_message().clone()),
    other => Err(format!("unexpected reply {:?}", other)),
  }
}

/// The handshaken server `op` over a device manager.
async fn serve(dm: Arc<ServerDeviceManager>) -> Result<Arc<ButtplugServer>, String> {
  let op = Arc::new(
    ButtplugServerBuilder::with_shared_device_manager(dm).name(SERVER_NAME).finish().map_err(|e| e.to_string())?,
  );
  let rsi = RequestServerInfoV4::new(SERVER_NAME, ButtplugMessageSpecVersion::Version4, 0);
  op.parse_message(ButtplugClientMessageVariant::V4(ButtplugClientMessageV4::RequestServerInfo(rsi)))
    .await
    .map_err(|e| format!("handshake: {:?}", e))?;
  Ok(op)
}

struct Run {
  dm: Arc<ServerDeviceManager>,
  op: Arc<ButtplugServer>,
  watch: JoinHandle<()>,
}

/// The last position command sent to a (device, feature), in its steps: from where (None = unknown), to where, when, how
/// long. refused: it may or may not have run, so where the device is stays unknown.
#[derive(Clone, Copy)]
struct Move {
  from: Option<f64>,
  to: u32,
  ms: u32,
  at: Instant,
  refused: bool,
}

impl Move {
  fn end(&self) -> Instant {
    self.at + Duration::from_millis(self.ms as u64)
  }
  fn done(&self, now: Instant) -> bool {
    now >= self.end()
  }
  /// Where the device is at `now` along this move; None inside a move from an unknown start, and after a refused one.
  fn pos(&self, now: Instant) -> Option<f64> {
    if self.refused {
      return None;
    }
    if self.done(now) {
      return Some(self.to as f64);
    }
    let f = now.saturating_duration_since(self.at).as_secs_f64() * 1000.0 / self.ms as f64;
    self.from.map(|a| a + (self.to as f64 - a) * f)
  }
}

#[derive(Default)]
pub struct Buttplug {
  run: Mutex<Option<Run>>,
  /// The main window's Destroyed hook is in (once per process).
  hooked: AtomicBool,
  /// The last position command per (device index, feature), for stop_all()'s hold.
  moves: std::sync::Mutex<HashMap<(u32, u32), Move>>,
  /// The page's last sign of life; None: it is not watched (it never beat, or everything was stopped since).
  beat: std::sync::Mutex<Option<Instant>>,
  /// The watch stopped everything, and the page has not been told yet.
  cut: AtomicBool,
}

impl Buttplug {
  async fn start(&self, app: AppHandle) -> Result<(), String> {
    let mut run = self.run.lock().await;
    if run.is_some() {
      return Ok(());
    }
    // Hard stop on close: a moving toy must not outlive the window. Hooked here, not in the app's
    // on_window_event, so this crate stays the only Rust the device bridge touches.
    if !self.hooked.swap(true, Ordering::Relaxed) {
      if let Some(w) = app.get_webview_window("main") {
        let h = app.clone();
        w.on_window_event(move |e| {
          if matches!(e, tauri::WindowEvent::Destroyed) {
            let _ = tauri::async_runtime::block_on(h.state::<Buttplug>().stop_all());
          }
        });
      }
      // the watch over a silent page: a thread of its own, so nothing the page or the runtime does can hold it up
      let h = app.clone();
      std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(100));
        let bp = h.state::<Buttplug>();
        if bp.late() {
          bp.cut.store(true, Ordering::SeqCst);
          let _ = tauri::async_runtime::block_on(bp.stop_all());
        }
      });
    }
    let dcm = load_protocol_configs(&None, &None, false).and_then(|mut b| b.finish()).map_err(|e| e.to_string())?;
    let mut b = ServerDeviceManagerBuilder::new(dcm);
    {
      use buttplug_server_hwmgr_btleplug::BtlePlugCommunicationManagerBuilder;
      use buttplug_server_hwmgr_hid::HidCommunicationManagerBuilder;
      use buttplug_server_hwmgr_serial::SerialPortCommunicationManagerBuilder;
      b.comm_manager(BtlePlugCommunicationManagerBuilder::default());
      b.comm_manager(SerialPortCommunicationManagerBuilder::default());
      b.comm_manager(HidCommunicationManagerBuilder::default());
    }
    let dm = Arc::new(b.finish().map_err(|e| e.to_string())?);
    let op = serve(dm.clone()).await?;
    let events = dm.event_stream();
    let watch = tauri::async_runtime::spawn(async move {
      futures::pin_mut!(events);
      while let Some(ev) = events.next().await {
        match ev {
          ButtplugServerMessageV4::DeviceList(dl) => {
            // a device that left forgets its moves: back (or its index reused), where it is is unknown
            app.state::<Buttplug>().moves.lock().unwrap().retain(|(i, _), _| dl.devices().contains_key(i));
            let _ = app.emit("bp://devices", device_list(&dl));
          }
          ButtplugServerMessageV4::ScanningFinished(_) => {
            let _ = app.emit("bp://scanning", false);
          }
          _ => {}
        }
      }
    });
    *run = Some(Run { dm, op, watch });
    Ok(())
  }

  async fn parts(&self) -> Result<(Arc<ServerDeviceManager>, Arc<ButtplugServer>), String> {
    let run = self.run.lock().await;
    let r = run.as_ref().ok_or("the device server is not running")?;
    Ok((r.dm.clone(), r.op.clone()))
  }

  async fn scan(&self, on: bool) -> Result<(), String> {
    let (dm, _) = self.parts().await?;
    let msg = if on {
      ButtplugCheckedClientMessageV4::StartScanning(StartScanningV0::default())
    } else {
      ButtplugCheckedClientMessageV4::StopScanning(StopScanningV0::default())
    };
    dm.parse_message(msg).await.map(|_| ()).map_err(|e| format!("{:?}", e))
  }

  async fn devices(&self) -> Vec<Device> {
    let Ok((dm, _)) = self.parts().await else { return vec![] };
    let msg = ButtplugCheckedClientMessageV4::RequestDeviceList(RequestDeviceListV0::default());
    match dm.parse_message(msg).await {
      Ok(ButtplugServerMessageV4::DeviceList(dl)) => device_list(&dl),
      _ => vec![],
    }
  }

  async fn linear(&self, index: u32, feature: u32, position: u32, ms: u32) -> Result<(), String> {
    let (_, op) = self.parts().await?;
    let (now, key) = (Instant::now(), (index, feature));
    let was = {
      let mut moves = self.moves.lock().unwrap();
      let from = moves.get(&key).and_then(|m| m.pos(now));
      moves.insert(key, Move { from, to: position, ms: ms.max(1), at: now, refused: false })
    };
    let cmd = OutputCommand::HwPositionWithDuration(OutputHwPositionWithDuration::new(position, ms));
    let r = op_call(&op, ButtplugClientMessageV4::OutputCmd(OutputCmdV4::new(index, feature, cmd))).await.map(|_| ());
    if r.is_err() {
      if let Some(m) = self.moves.lock().unwrap().get_mut(&key) {
        m.refused = true;
        // the move before it may still be running
        let left = was.map_or(0, |w| w.end().saturating_duration_since(m.at).as_millis() as u32);
        m.ms = m.ms.max(left);
      }
    }
    r
  }

  /// The page is alive: from here on it is watched, until the next stop_all(). True: its moves were stopped meanwhile.
  fn alive(&self) -> bool {
    *self.beat.lock().unwrap() = Some(Instant::now());
    self.cut.swap(false, Ordering::SeqCst)
  }

  /// A watched page has gone silent while a move runs.
  fn late(&self) -> bool {
    let now = Instant::now();
    self.beat.lock().unwrap().is_some_and(|b| now.saturating_duration_since(b) > LATE)
      && self.moves.lock().unwrap().values().any(|m| !m.done(now))
  }

  /// Every moving stroker stopped (see the header), then every device's stop set; Ok when the server is not running
  /// (nothing can move), Err when a stop did not reach its device.
  pub async fn stop_all(&self) -> Result<(), String> {
    *self.beat.lock().unwrap() = None;
    let Ok((_, op)) = self.parts().await else { return Ok(()) };
    let now = Instant::now();
    let moving: Vec<((u32, u32), Move)> =
      self.moves.lock().unwrap().iter().filter(|(_, m)| now < m.end() + AT_REST).map(|(&k, &m)| (k, m)).collect();
    let devices = if moving.iter().any(|(_, m)| m.pos(now).is_none()) { self.devices().await } else { vec![] };
    let slowest = |index: u32, feature: u32| {
      let d = devices.iter().find(|d| d.index == index)?;
      Some(d.linear.iter().find(|l| l.feature == feature)?.ms?[1].max(1) as u32)
    };
    // side by side: a device that does not answer never keeps the others waiting
    let stops = moving.into_iter().map(|((index, feature), m)| {
      let (to, ms) = match m.pos(now) {
        Some(p) => (p.round() as u32, HOLD_MS),
        None => (m.to, CREEP_MS.min(slowest(index, feature).unwrap_or(CREEP_MS))),
      };
      self.linear(index, feature, to, ms)
    });
    let failed: Vec<String> = futures::future::join_all(stops).await.into_iter().filter_map(Result::err).collect();
    let r = op_call(&op, ButtplugClientMessageV4::StopCmd(StopCmdV4::default())).await.map(|_| ());
    if failed.is_empty() {
      r
    } else {
      Err(failed.join("; "))
    }
  }

  async fn shutdown(&self) {
    let _ = self.stop_all().await;
    let Some(run) = self.run.lock().await.take() else { return };
    self.moves.lock().unwrap().clear();
    run.watch.abort();
    let _ = run.op.shutdown().await;
  }
}

/// The bp_* commands. Each app registers them from here (`paw_buttplug::commands::bp_start`, ...): Tauri cannot export a
/// `pub` command from a crate root, whose wrapper macro would then be defined twice.
pub mod commands {
  use super::Buttplug;
  use super::Device;
  use tauri::{AppHandle, State};

  #[tauri::command]
  pub async fn bp_start(app: AppHandle, bp: State<'_, Buttplug>) -> Result<(), String> {
    bp.start(app).await
  }

  #[tauri::command]
  pub async fn bp_shutdown(bp: State<'_, Buttplug>) -> Result<(), String> {
    bp.shutdown().await;
    Ok(())
  }

  #[tauri::command]
  pub async fn bp_scan(bp: State<'_, Buttplug>, on: bool) -> Result<(), String> {
    bp.scan(on).await
  }

  #[tauri::command]
  pub async fn bp_devices(bp: State<'_, Buttplug>) -> Result<Vec<Device>, String> {
    Ok(bp.devices().await)
  }

  #[tauri::command]
  pub async fn bp_linear(bp: State<'_, Buttplug>, index: u32, feature: u32, position: u32, ms: u32) -> Result<(), String> {
    bp.linear(index, feature, position, ms).await
  }

  /// The page's sign of life while it times the moves (see the header); true: it was late and everything was stopped.
  #[tauri::command]
  pub fn bp_beat(bp: State<'_, Buttplug>) -> bool {
    bp.alive()
  }

  #[tauri::command]
  pub async fn bp_stop_all(bp: State<'_, Buttplug>) -> Result<(), String> {
    bp.stop_all().await
  }
}

// The fork's own fake BLE device (its buttplug_tests/tests/util), included by path as Cargo.toml's path deps are.
#[cfg(test)]
#[allow(dead_code, unused_imports)]
#[path = "../../../../../OpenValence/ButtplugIO/crates/buttplug_tests/tests/util/test_device_manager/mod.rs"]
mod test_device_manager;

#[cfg(test)]
mod tests {
  use super::test_device_manager::{TestDeviceChannelHost, TestDeviceCommunicationManagerBuilder, TestDeviceIdentifier};
  use super::*;
  use buttplug_server::device::hardware::HardwareCommand;
  use std::time::Duration;

  /// A Fleshy Thrust Sync ("BT05"): a stroker with one position output (HwPositionWithDuration) and nothing else. It
  /// writes [position 0..180, duration ms u16 BE]. Returns the server, the device's channel and its one Linear.
  async fn stroker() -> (Buttplug, TestDeviceChannelHost, Linear) {
    let mut tb = TestDeviceCommunicationManagerBuilder::default();
    let ch = tb.add_test_device(&TestDeviceIdentifier::new("BT05", None));
    let dcm = load_protocol_configs(&None, &None, false).unwrap().finish().unwrap();
    let mut b = ServerDeviceManagerBuilder::new(dcm);
    b.comm_manager(tb);
    let dm = Arc::new(b.finish().unwrap());
    let op = serve(dm.clone()).await.unwrap();
    let bp = Buttplug::default();
    *bp.run.lock().await = Some(Run { dm, op, watch: tauri::async_runtime::spawn(async {}) });
    bp.scan(true).await.unwrap();
    for _ in 0..200 {
      if let Some(d) = bp.devices().await.into_iter().next() {
        assert_eq!(d.name, "Fleshy Thrust Sync");
        assert!(d.other.is_empty(), "position output only: {:?}", d.other);
        return (bp, ch, d.linear[0].clone());
      }
      tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the fake stroker never showed up");
  }

  /// The next write to the device within `ms`, else None.
  async fn write(ch: &mut TestDeviceChannelHost, ms: u64) -> Option<Vec<u8>> {
    let end = tokio::time::Instant::now() + Duration::from_millis(ms);
    loop {
      match tokio::time::timeout_at(end, ch.receiver.recv()).await {
        Ok(Some(HardwareCommand::Write(w))) => return Some(w.data().to_vec()),
        Ok(Some(_)) => continue,
        _ => return None,
      }
    }
  }

  #[test]
  fn upstream_stop_sends_nothing_to_a_stroker() {
    tauri::async_runtime::block_on(async {
      let (bp, mut ch, lin) = stroker().await;
      bp.linear(0, lin.feature, lin.range[1] as u32, 1000).await.unwrap();
      assert_eq!(write(&mut ch, 500).await, Some(vec![180, 3, 232]), "the move goes out");
      let (_, op) = bp.parts().await.unwrap();
      op_call(&op, ButtplugClientMessageV4::StopCmd(StopCmdV4::default())).await.unwrap();
      assert_eq!(write(&mut ch, 300).await, None, "the fork's stop list skips position outputs");
    });
  }

  #[test]
  fn stop_all_holds_a_moving_stroker_where_it_is() {
    tauri::async_runtime::block_on(async {
      let (bp, mut ch, lin) = stroker().await;
      bp.linear(0, lin.feature, 0, 100).await.unwrap();
      assert_eq!(write(&mut ch, 500).await, Some(vec![0, 0, 100]));
      tokio::time::sleep(Duration::from_millis(150)).await;   // at 0: the position is known
      bp.linear(0, lin.feature, 180, 1000).await.unwrap();
      assert_eq!(write(&mut ch, 500).await, Some(vec![180, 3, 232]));
      tokio::time::sleep(Duration::from_millis(300)).await;
      bp.stop_all().await.unwrap();
      let w = write(&mut ch, 500).await.expect("StopAll sends a stroker a hold");
      assert!((40..=110).contains(&w[0]), "held about 30% along the move (54 of 180): {w:?}");
      assert_eq!(u16::from_be_bytes([w[1], w[2]]) as u32, HOLD_MS);
      assert_eq!(write(&mut ch, 300).await, None, "nothing after the hold");
    });
  }

  /// paw-wjpsx: was skipped, while the app said "Device stopped".
  #[test]
  fn stop_all_slows_a_move_from_an_unknown_start_to_a_crawl() {
    tauri::async_runtime::block_on(async {
      let (bp, mut ch, lin) = stroker().await;
      bp.linear(0, lin.feature, 180, 1000).await.unwrap();
      assert!(write(&mut ch, 500).await.is_some());
      tokio::time::sleep(Duration::from_millis(200)).await;
      bp.stop_all().await.unwrap();
      let w = write(&mut ch, 500).await.expect("a stop goes out");
      assert_eq!(w[0], 180, "the target it already has: it never turns around");
      let ms = u16::from_be_bytes([w[1], w[2]]) as u32;
      assert_eq!(ms, CREEP_MS.min(lin.ms.unwrap()[1] as u32), "as slowly as it goes");
    });
  }

  #[test]
  fn stop_all_sends_nothing_to_a_stroker_at_rest() {
    tauri::async_runtime::block_on(async {
      let (bp, mut ch, lin) = stroker().await;
      bp.linear(0, lin.feature, 90, 50).await.unwrap();
      assert!(write(&mut ch, 500).await.is_some());
      tokio::time::sleep(Duration::from_millis(50) + AT_REST).await;
      bp.stop_all().await.unwrap();
      assert_eq!(write(&mut ch, 300).await, None, "a position command would only move it");
    });
  }

  #[test]
  fn a_stop_that_does_not_reach_the_device_is_an_error() {
    tauri::async_runtime::block_on(async {
      let (bp, _ch, lin) = stroker().await;
      let gone = Move { from: Some(0.0), to: 180, ms: 1000, at: Instant::now(), refused: false };
      bp.moves.lock().unwrap().insert((7, lin.feature), gone);
      assert!(bp.stop_all().await.is_err(), "device 7 is not there: its stop was not sent");
    });
  }

  #[test]
  fn a_refused_command_keeps_the_move_before_it_in_the_books() {
    tauri::async_runtime::block_on(async {
      let (bp, _ch, lin) = stroker().await;
      bp.linear(0, lin.feature, 0, 5000).await.unwrap();
      assert!(bp.linear(0, lin.feature, 9999, 100).await.is_err(), "out of the device's range");
      let m = bp.moves.lock().unwrap()[&(0, lin.feature)];
      assert!(m.refused && m.pos(Instant::now()).is_none(), "where it is: unknown");
      assert!(m.ms > 4000, "the first move still runs: {}", m.ms);
    });
  }

  #[test]
  fn a_silent_page_is_late_only_while_something_moves_and_only_once_it_beat() {
    tauri::async_runtime::block_on(async {
      let (bp, _ch, lin) = stroker().await;
      bp.linear(0, lin.feature, 180, 5000).await.unwrap();
      let past = LATE + Duration::from_millis(50);
      tokio::time::sleep(past).await;
      assert!(!bp.late(), "a page that never beat (PawPlayer) is not watched");
      bp.alive();
      assert!(!bp.late());
      tokio::time::sleep(past).await;
      assert!(bp.late(), "silent, and the stroker moves");
      bp.stop_all().await.unwrap();
      assert!(!bp.late(), "stopped: not stopped over and over");
      bp.moves.lock().unwrap().clear();
      bp.alive();
      tokio::time::sleep(past).await;
      assert!(!bp.late(), "nothing moves");
    });
  }
}
