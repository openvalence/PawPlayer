# Platforms

PawPlayer runs on Windows and Android. The desktop code is written for Linux and macOS as well, but it has never been
compiled or started on either. Everything in the Linux and macOS columns below is what the code is written to do.

- **Windows**: the unit tests, the browser tests and the tests in the real window run there.
- **Android**: a separate build from the same source, described in the README. Its app has no folder scan and no editor.
- **Linux, macOS**: never run.

## Features

| Feature | Windows | Android | Linux (never run) | macOS (never run) |
|---|---|---|---|---|
| Files to the page | Server on 127.0.0.1 and byte range commands (`media.rs`) | System file picker | The same as Windows | The same; WKWebView may need a transport security exception for `http://127.0.0.1` |
| Video decoder | WebView2 | Android WebView | WebKitGTK through GStreamer; the codecs are system packages | WebKit; AV1 only where the hardware decodes it |
| Library folder scan | Works | Not there: an app gets no folder without its own permission | The same code; upper and lower case names are two files | The same code as Linux |
| File name that is not Unicode | Its card shows an error | Not applicable | Its card shows an error | The file system refuses most such names |
| Folder and file dialogs | Works | System file picker | XDG desktop portal (`rfd`) | `rfd` needs the main thread; the commands call it from another, so check this first |
| Open with, double click | Works; the MSIX registers .paw and .bean | Not there | A path on the command line; no package registers the types yet | Not there: macOS sends an event (`RunEvent::Opened`) that nothing handles yet |
| `--preview` and `--at` (README, Preview from Pawscript) | Works; the MSIX adds `pawplayer.exe` to the PATH | Not there | The same code; the package's .desktop entry comes with the Linux build | The same code |
| Second launch goes to the open window | Works | Not applicable | Through the D-Bus session bus | Through a socket in the temp folder |
| Dropped files | Works, without a path | Not there | HTML5 drop in WebKitGTK, to check | HTML5 drop in WebKit, to check |
| Pack editor, Save | Works | Not there | `renameat2` with NOREPLACE; a hard link where the file system has none | `renameatx_np` with EXCL; the same fallback |
| Permissions of a replaced pack | Those its folder gives | Not applicable | Copied from the old pack | Copied from the old pack |
| Re-encode | ffmpeg from the PATH, below normal priority | Not there | ffmpeg from the PATH, through `nice -n 10` | The same, and Homebrew's two folders are searched |
| Encoders on the graphics card | NVENC, AMF, QSV | Not there | NVENC, QSV and AMF where ffmpeg has them; VAAPI is not in the list | None; VideoToolbox is not in the list, so it encodes in software |
| Stash API key | Credential Manager | localStorage | `stash.key` in the data folder, mode 0600, unencrypted | The same as Linux |
| Data folder | `%LOCALAPPDATA%\org.openvalence.pawplayer`; the installed package's own folder (README, Data folders) | App storage | `~/.local/share/org.openvalence.pawplayer` | `~/Library/Application Support/org.openvalence.pawplayer` |
| Encode folder | `%USERPROFILE%\PawPlayer\encodes`, hidden | Not there | `encodes` in the data folder | `encodes` in the data folder |
| Built in device server | Bluetooth, serial, HID | Not there; Intiface Central | The same crates; needs the rules below | The same crates; Bluetooth needs a usage text in `Info.plist` |
| Intiface Central | Works | Works | The same code | The same code |
| TCode device | Serial, UDP, WebSocket | WebSocket | The same code; the serial port needs the `dialout` or `uucp` group | The same code |
| Installer | MSIX, and a portable exe, both signed with Azure Artifact Signing (README, Signing) | APK, signed with the release key (README) | Not there; the plan is .deb, .rpm and AppImage | Not there; the plan is a signed .dmg |
| Tests in the real window | Works (hidden desktop, CDP) | Not there | Not there: WebKitGTK has no CDP; the plan is `tauri-driver` under Xvfb | Not there |

The Stash key is a file on Linux and macOS because the Secret Service needs a running keyring daemon, which a desktop
without GNOME or KDE may lack, and the `keyring` crate would be a new dependency. Any program the user runs can read
either one. The Stash panel says where the key is kept.

## The media server

The desktop app plays videos from its own HTTP server, because WebKitGTK plays media over http, https and blob only
([tauri#3725](https://github.com/tauri-apps/tauri/issues/3725), WebKit bug 146351). It listens on 127.0.0.1 on a free
port. A request is answered only when all of these hold:

- The path has the token of this launch, 128 random bits.
- The Host header is the server's own address, so a page behind a rebound DNS name is refused.
- The Origin header is absent or is the app's page.
- The method is GET or HEAD.
- The file's id was handed out by Rust, and the file still has the size and modified time it had then.

Other programs of the same user can already read the user's files, so the server is not a barrier against them.

Chromium has a permission for requests from a page to the local network. Microsoft's
[WebView2 release notes](https://learn.microsoft.com/en-us/microsoft-edge/webview2/release-notes) say those checks are
off in WebView2. If a later runtime turns them on, library videos stop playing and this is the first thing to check.

## Linux

### Build packages

The Tauri packages are from [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/). The D-Bus and udev
packages are for the device crates (`btleplug`, `hidapi`, `serialport`). None of these lists has been tried.

- **Debian, Ubuntu**: `libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev
  libayatana-appindicator3-dev librsvg2-dev`, then `libdbus-1-dev libudev-dev pkg-config`
- **Fedora**: `webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel`
  and the group `c-development`, then `dbus-devel systemd-devel`
- **Arch**: `webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg xdotool`,
  then `dbus systemd-libs`

Node and Rust are needed as on Windows. `npm run build:app` stops after the exe, because the MSIX step is for Windows.

### Codecs

WebKitGTK decodes with the GStreamer plugins that are installed. Without one for a video's codec the video does not play,
and the status line says a plugin may be missing.

- **Debian, Ubuntu**: `gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav`
- **Fedora**: `gstreamer1-plugins-base gstreamer1-plugins-good gstreamer1-plugins-bad-free gstreamer1-plugin-libav`
- **Arch**: `gst-plugins-base gst-plugins-good gst-plugins-bad gst-libav`

WebKit turned off libav's AAC decoder
([change](https://mail-archive.com/webkit-changes@lists.webkit.org/msg213310.html)), so sound in an MP4 may need the FDK
AAC plugin as well.

### Devices

- **Bluetooth**: BlueZ running, reached over the D-Bus system bus. No udev rule is needed for it.
- **Serial**: the user in the group that owns the port, `dialout` on Debian and Fedora, `uucp` on Arch.
- **HID**: a udev rule that gives the logged in user the device, in a file that sorts before `73-seat-late.rules`:

```
# /etc/udev/rules.d/70-pawplayer.rules, with the device's own ids from lsusb
KERNEL=="hidraw*", ATTRS{idVendor}=="xxxx", ATTRS{idProduct}=="xxxx", TAG+="uaccess"
```

### Check first on a real Linux run

1. `cargo test --lib` compiles and passes. The Unix parts of `edit.rs`, `encode.rs` and `stash.rs` have never been compiled.
2. A pack plays from the library. This proves the server, the page's address `tauri://localhost` as the Origin, and CORS.
3. A card gets its frame. The frame is read back from a canvas, which fails when the CORS header is not accepted.
4. Seeking in a 10 minute video, since GStreamer asks for ranges its own way.
5. Save over a pack that was just playing, and Make a pack beside an existing file.
6. A second launch with a file, with the window open.
7. Add folder, Save as, and whether the portal's dialog asks before it replaces a file and adds `.paw`.
8. A drop on the window, full screen, and the playhead against `requestVideoFrameCallback`.
9. The mode of `stash.key` is 0600.
10. Cancel during an encode ends ffmpeg.

## macOS

A build needs Xcode's command line tools, Node and Rust. Before a release it also needs:

- An `Info.plist` with a Bluetooth usage text and, if WKWebView refuses `http://127.0.0.1`, a transport security exception
  for local addresses.
- `RunEvent::Opened` handled, so a file opened in Finder reaches the page.
- The file dialogs called on the main thread.
- VideoToolbox in the encoder list.
- A signing certificate and notarization.

Two parts are known to be weaker there. A folder typed in two spellings counts as two, although most macOS volumes ignore
case. The second launch check has not been tried with the test index.

## Known limits on every platform

- The single instance plugin reads the second launch's arguments itself. On Linux a file name there that is not Unicode
  may end that second launch.
- A linked file or folder inside a library folder is not followed.
