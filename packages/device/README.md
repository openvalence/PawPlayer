# packages/device

Device playback, shared by Pawscript and PawPlayer (`OpenValence/PawPlayer`, which depends on this folder by path):

| File | What it is |
|---|---|
| `profiles.js` | Device profiles (generic, the Handy, Keon, OSR2 / SR6, Nucleus Capstan) and their limits |
| `feed.js` | What a device is sent between points: PCHIP by default, cut into sub-steps at its command interval |
| `scheduler.js` | The script to timed device commands, following the video transport |
| `config.js` | Settings and a profile to the scheduler's config |
| `bridge.js` | The device backend's calls (`tauriBridge`, `noBridge`, `fakeBridge`) and `toSteps` |
| `script.js` | `lowerBound` and `posAt`, the same as Pawscript's `src/lib/core/script.js` |
| `buttplug/` | The embedded Buttplug server, a Rust crate (`paw-buttplug`) that both apps' Tauri crates depend on |

Nothing here imports from outside this folder, so a consumer needs no Pawscript code beyond it. `tauriBridge()` takes
Tauri's `invoke` and `listen` as arguments for that reason. Pawscript's old paths (`src/lib/analyze/profiles.js`,
`src/lib/analyze/device-model.js`, `src/features/playback/{scheduler,config,bridge}.js`) re-export these files, and its
tests in `test/` cover them.

The crate builds for Windows, macOS and Linux. On Android the fork's hid and serial managers do not build, and
btleplug needs a JNI setup and its Java side packed into the APK, so an Android app leaves the crate out of its build
(PawPlayer's phone app reaches devices through Intiface Central instead).

`cargo test` in `buttplug/` runs the server's own tests against the ButtplugIO fork's fake device; the fork is found where
`src-tauri` used to find it, `OpenValence/ButtplugIO` in the folder that holds the repo.
