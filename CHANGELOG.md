# Changelog

## Unreleased

- **Search.** Type anywhere in the library. tag:, artist:, character:, axis:, stars:, list:, is: and kind: become filters.
- **Big picture.** The library opens on the video to go on with. Its strip shows the frame there and plays from it.
- **Lists** have an order, a cover and a length, play in order or shuffled, and can be renamed.
- **Groups** by artist, tag, folder, rating, length or month, and a **list layout** with sortable columns.
- **Statistics** of the time played, kept on this PC, which can be cleared or turned off, and **Problems**, with what to do about each.
- **Mini player.** The video plays on in a corner over the library and Stash (S).
- **Picture.** Zoom, turn, mirror and crop, with black borders found by Detect, kept with the video.
- **Subtitles** have a size, a place, colors and a timing. Those stored in an MP4 are read.
- **Chapters** on the timeline and in Details, a timeline that zooms with the wheel, a sleep timer, and a sheet of the keys (?).
- **Settings** has a search, a preview, gamepad buttons that can be changed, and a file to back it up with.
- **Touch.** Double-tap a side to seek, drag for the volume and the speed, pinch to zoom.
- **Pack editor.** A picture and one timeline, with undo and a list of what Save changes.
- **Swap video** plays old and new in step, says whether they are the same, and moves the scripts by an offset that can be nudged or dragged.
- **Tags** complete from the library, paste as a list and reorder.
- **Stash** checks a connection step by step, sorts, filters and loads as it is scrolled.
- **Device panel** rebuilt: range, intensity, playback and Stop stay in place, the rest is in tabs. A new device gets three first steps and
  starts gently.
- **Intensity**, 0 to 150%, around a center that can be moved, on Shift+Up and Down and the right stick. It never passes the range or the
  speed limit. Range and intensity can be kept for one video.
- **Soft start.** After a start, a seek, a resume and a new script the motion grows in over 0 to 8 s. It is 2 s until changed.
- **Strokes over the speed limit** get shorter around their middle, or fewer, where they were cut off at one end.
- **Vibrators** through Intiface Central, a beat to set the device offset by, reconnecting by itself, and a session log.
- **The device stops when PawPlayer hangs or the video stalls**, and goes on slowly. A vibration through Intiface Central or a TCode
  WebSocket cannot be stopped while the app itself hangs.
- **Esc always stops a device that plays**, whatever else it closes. Shift+Esc works while Settings waits for a key.
- **Android release key.** The APK is signed with a release key in place of the building PC's debug key. A phone with an earlier APK
  needs that one removed first.
- **Signed.** The MSIX and pawplayer.exe are signed with OpenValence's Artifact Signing certificate, so the package installs on
  any PC. It installs beside a package signed with the test certificate, and its first start copies that one's library and
  settings. README, Coming from a test package, has the steps.
- **An installed PawPlayer has its own library.** It no longer sees files of a portable or dev copy on the same PC.
- **Stash** lists its scenes as pictures, with the connection beside them.
- **Look.** Settings has eight themes, two colors of one's own, four backgrounds, four sets of speed colors, the size of the dither's
  cells and of the interface, and animations on or off.
- **The bar** holds the buttons picked in Settings: seek, volume, loop, moments, subtitles, copy frame, keep on top, speed, script,
  motion.
- **A menu on the picture**, with each command's key. The wheel changes the volume, seeks or changes the speed.
- **Glow.** The picture's colors fill the black beside it, as cells.
- **Details** shows a script's strokes, speeds and length, the moments, and the next items in the list.
- **Keys**: X goes to the next fast part, C copies the frame, T keeps the window on top, 0 to 9 jump by tenths, ? lists the keys.
- **Motion** has the lane's height, the position tube, and a timing for the script that is kept with the video.
- **Device**: presets, Go to top, middle or bottom, Stretch for narrow scripts, half the strokes, and strokes in quiet parts.
- **Home.** Customize picks the rows above the library and their order, for the wall and the shelves each: Continue, New,
  Favourites, Watched lately, Not played, Fastest, Longest, Top rated, a saved view or a list, and the big picture.
- **Saved views.** Save view keeps a search with its filters, sort and layout as a tab.
- **Ratings and lists.** 1 to 5 rate a card and 0 clears it, L adds it to a list. Both are filters.
- **Selection.** Ctrl+click, Shift+click and Ctrl+A select cards, and a bar plays, marks, rates or lists them together.
- **Undo.** Every change to an item says what it was and can be undone (Ctrl+Z).
- **Info.** I on a card opens what is known of the item, with its moments and every script's speeds.
- **Sort.** By rating, times played or at random, and any order reversed.
- **Frames on hover.** The card of a local video shows the frame at the pointer's place along it.
- **Hide controls after.** Settings has the time until the player's controls hide: 1, 2.5, 5 or 10 s, or never.
- **Watched.** A video played to its end gets a tick. A card's menu or W changes it, Remove from Continue is in the same menu, and
  Filter lists what is not played yet, part way or watched.
- **Resizing.** The library keeps the row at the top when the window changes, Shelves no longer runs off the side, and the
  buttons wrap in groups. The window opens where it was closed.
- **Windows taller than the video.** The picture moves up so the motion ahead and the controls lie under it. What covers none of
  the picture no longer hides.
- **Motion ahead.** The strokes about to play slide in over the timeline, and stay on screen when the controls hide (G). A drag
  moves through them, the wheel shows more or fewer seconds. It replaces the position column.
- **Timeline.** What is still to come is bright and what has played is dim. It was the other way round.
- **Moments.** H marks a moment in a video and J goes to the next one.
- **Stroke length keys.** - and = shorten and lengthen the device's strokes while it plays.
- **Readouts.** A key that changes a value says the new one over the video for a second.
- **Scripts in another folder** than the video are found when both folders are in the library.
- **OSR2 and SR6.** TCode devices connect over a serial port, UDP or a WebSocket, and every axis plays. An axis the script has
  nothing for can follow the stroke or drift.
- **Multi-axis scripts.** `scene.funscript` and the axis files beside it, such as `scene.twist.funscript`, play as one script.
- **Motion.** A button beside Options has the curve between points (PCHIP, Makima, linear or step), drawn as it is picked, with or
  without a device, and when the motion ahead shows.
- **Valence hub.** The stroke plays on a Valence hub.
- **Quiet parts.** A button, K, or a setting skips to 2 s before the next move.
- **After a pause** the stroke can go to the top, the middle or the bottom.
- **Device panel.** It draws the next 4 seconds the device will be sent, with the range as two lines dragged over them, and
  counts the strokes the speed limit shortens. It opens beside the video, so the header stays in reach.
- **Details.** Each script is listed with its speeds over the video. The metadata starts closed, one line for each file.
- **Header.** The title fills with the script's speed colors as the video plays. While a device plays, the Device button is
  filled as far as the position sent.
- **Buttons, switches and lists** are redrawn across the app.
- **Range and Invert** changed while a device plays no longer send it to the new place at the top speed you allow. It eases over, as after a seek.
- **Licenses.** The Windows package and the APK hold the license of PawPlayer and of everything compiled into them.
- **Android.** Each release has a higher version number, so it installs over the last one.
- **Android 17.** The app asks for the Nearby devices permission, which it needs to reach Stash and devices on the LAN.
- **One timeline.** Half of it is the strokes around the playhead, the rest is the film before and after them. Motion, Motion in the timeline
  turns it off, and the strokes have their own lane again.
- **Two taps** no longer bring up the controls. In the middle of the picture they play and pause.
- **The motion ahead on a phone** is there on its side too, and a navigation bar no longer pushes it onto the timeline.
- **Full screen on Android** hides the system's bars and turns a wide video sideways. Before, it did nothing and stopped the device.

## 0.2.0

The first package since 0.1.10. That one had no library, no pack editor and no device playback.

- **Library.** PawPlayer opens on the videos, packs and scripts of the folders added to it, and on a Stash server's scenes.
  A wall or shelves, search, filters, favourites and shuffle. Each item opens where it was left.
- **Player.** The video fills the window and the controls hide while it plays. One timeline shows how fast the script moves and
  previews the frame under the pointer. When a video ends it stops, repeats, or the next one plays.
- **Options and Settings.** An A-B loop, audio tracks, subtitle files, fit or fill, and brightness, contrast and saturation for
  each video. Settings changes the keys, the seek step, what a card shows, and turns the dither off.
- **Device playback.** Through the built-in Buttplug server or Intiface Central. The first move is slow, the range and the speed
  limit are kept for each device, and Shift+Esc, Pause or a gamepad's trigger stops everything.
- **Pack editor.** Edits a .paw's title, tags and scripts, links another video to it, and re-encodes a webm or mkv to MP4.
- **Preview from Pawscript.** `pawplayer --preview --at=<ms> <video> <bean>` plays a script that is not published yet, and
  keeps nothing of it.
- **Files.** PawPlayer reads local files itself and serves the video to its own window, so WebView2's rules about which folders a
  page may read, such as `%LOCALAPPDATA%`, do not apply.
