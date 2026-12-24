// The desktop exe; the app itself is the library (src/lib.rs), which is also the Android app's.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
  pawplayer_lib::run()
}
