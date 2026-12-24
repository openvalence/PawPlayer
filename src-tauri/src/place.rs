// place.rs -- the window opens where it was left: its place, size and whether it was maximised, in window.json beside the
// library's index. Read once at the start and written once, when the window closes. Pixels are the screen's own.
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Mutex};
use tauri::{Manager, PhysicalPosition, PhysicalSize, Window, WindowEvent};

#[derive(Clone, Copy, Default, Debug, PartialEq, Serialize, Deserialize)]
struct Spot { x: i32, y: i32, w: u32, h: u32, max: bool }

pub struct Place { file: PathBuf, spot: Mutex<Spot> }

/// Enough of the title bar is on a screen (x, y, width, height) to take hold of: 80 px along, its top 20 px down.
fn reachable(s: &Spot, screens: &[(i32, i32, u32, u32)]) -> bool {
  let (left, right, top) = (s.x as i64, s.x as i64 + s.w as i64, s.y as i64);
  s.w > 0 && s.h > 0 && screens.iter().any(|&(x, y, w, h)| {
    let (x, y, r, b) = (x as i64, y as i64, x as i64 + w as i64, y as i64 + h as i64);
    right.min(r) - left.max(x) >= 80 && top >= y - 10 && top + 20 <= b
  })
}

impl Place {
  /// Puts the window, still hidden, where the file says. No file, a broken one, or a screen that is gone: where it is.
  pub fn restore(w: &Window, file: PathBuf) -> Self {
    let kept = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Spot>(&b).ok());
    let screens: Vec<_> = w.available_monitors().unwrap_or_default().iter().map(|m| (m.position().x, m.position().y, m.size().width, m.size().height)).collect();
    if let Some(s) = kept.filter(|s| reachable(s, &screens)) {
      // the place first: another screen can have another scale, which changes the size
      let _ = w.set_position(PhysicalPosition::new(s.x, s.y));
      let _ = w.set_size(PhysicalSize::new(s.w, s.h));
      if s.max { let _ = w.maximize(); }
      return Self { file, spot: Mutex::new(s) };
    }
    Self { file, spot: Mutex::new(now(w).unwrap_or_default()) }
  }
}

fn now(w: &Window) -> Option<Spot> {
  let (p, s) = (w.outer_position().ok()?, w.inner_size().ok()?);
  Some(Spot { x: p.x, y: p.y, w: s.width, h: s.height, max: false })
}

/// Follows the window. Maximised, full screen and minimised keep the place it goes back to.
pub fn event(w: &Window, e: &WindowEvent) {
  let Some(p) = w.try_state::<Place>() else { return };
  let mut spot = p.spot.lock().unwrap_or_else(|e| e.into_inner());
  match e {
    WindowEvent::Resized(s) if s.width > 0 && s.height > 0 && !w.is_fullscreen().unwrap_or(false) && !w.is_minimized().unwrap_or(false) => {
      spot.max = w.is_maximized().unwrap_or(false);
      if !spot.max { if let Some(n) = now(w) { *spot = n; } }
    }
    // maximising and full screen move it too, before they are reported: those change the size as well
    WindowEvent::Moved(_) => if let Some(n) = now(w) {
      if (n.w, n.h) == (spot.w, spot.h) && !w.is_maximized().unwrap_or(false) { *spot = n; }
    },
    WindowEvent::Destroyed => { let _ = std::fs::write(&p.file, serde_json::to_vec(&*spot).unwrap_or_default()); }
    _ => {}
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn a_window_comes_back_only_where_it_can_be_reached() {
    let at = |x, y| Spot { x, y, w: 1280, h: 860, max: false };
    let two = [(0, 0, 2560, 1440), (-1920, 200, 1920, 1080)];
    assert!(reachable(&at(100, 100), &two));
    assert!(reachable(&at(-7, 0), &two), "snapped to the left edge");
    assert!(reachable(&at(-1900, 300), &two), "on the second screen");
    assert!(!reachable(&at(-1900, 300), &two[..1]), "the second screen is gone");
    assert!(!reachable(&at(100, 1435), &two), "the title bar is under the bottom edge");
    assert!(!reachable(&at(2500, 100), &two), "a sliver");
    assert!(!reachable(&Spot::default(), &two));
  }
}
