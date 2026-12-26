# PawPlayer

> PawPlayer is an early version. **[Download it](https://github.com/openvalence/PawPlayer/releases/latest)** for Windows 10 and 11, or as an APK for
> 64-bit Android phones. Device playback has only been tested with simulated devices, so keep a hand on Shift+Esc, which stops it.
> For help, ideas and bugs, come to the [Discord](https://discord.gg/ETq8u4Wm5k) or open an issue. For adults only (18+).

PawPlayer plays a .paw pack, a .bean or a plain .funscript next to its video and previews the motion. It reads the
formats with the reference library from Paw (`packages/paw`) and shows what the files say about themselves. It plays the script
on a stroker too, with Pawscript's own device code (see [Device playback](#device-playback)).

## What it opens

- A **.paw** pack: its video plays, and its beans and funscripts are in the Script list.
- A **.bean**, then its video. The player says plainly if the bean's fingerprint does not match the video, and why.
- A **.funscript** with a video.
- A scene from a **Stash** server, with Open from Stash (below).

Drop the files on the window, or use Open files. Several files can go in at once. A pack replaces what is open; any other
file is added to it. The desktop app also opens a file from Explorer (see [Desktop app](#desktop-app)). A file opened
any of these ways, or a scene from Open from Stash, goes straight to the player.

## The library

PawPlayer opens on the library. In the desktop app it lists the folders added with Add folder, and their
subfolders, plus the Stash set up in Open from Stash. On Android and in a browser it lists only Stash, because a page
has no folder to scan and Android gives an app none without its own folder permission.

An item is one of these:

- a **.paw** pack;
- a **video** with the beans and funscripts that share its name, the way a launch argument brings them (`clip.mp4` with
  `clip.bean` and `clip.roll.funscript`);
- **beans and funscripts with no video**, grouped by name without the axis (`alone.funscript` and
  `alone.roll.funscript`). These play the strip with no picture;
- a **Stash scene** tagged Paw.

Scripts can be kept in another folder than their videos when both folders are in the library. A bean goes with the one video that has
the exact size of the file it was made for. Any other script goes with the one video whose name starts its own, as beside it; the
name has to have 4 letters or more, and a script stays by itself when two videos have that name.

A video with no script is not listed; Problems names it. PawPlayer writes into the folders only when Save is pressed in the editor ([Editing
a pack](#editing-a-pack)). The new pack is written beside the old one and renamed over it.

A folder inside one already added, or one that holds one already added, is not added, so no file is listed twice.
Remove the one in the library first to swap them. A folder that cannot be read at a scan (a drive that is off, a share
that is down) keeps its items as they were last scanned, marked offline, until it can be read again.

The page has three layouts, picked at the top right: a wall of pictures, shelves with the title under each picture, and a list with
one line for each item. The wall and the shelves have a card size beside them. A card has
a frame from the video, the title, the length, the speed strip of the picked script and how far the item was played. The
artist, the number of beans and funscripts, the axes and up to 3 tags show while the card is pointed at. Settings picks which
of them show. A Stash card has Stash's screenshot, and its strip and axes once its scripts were read. The list has a column for the
name, artist, tags, motion, length, speed, rating, plays, and the dates played and added, as many as the window has room for. A
press on a column's heading sorts by it, and a second one reverses the order. The grid draws only the
rows on screen, so a large library scrolls without building every card.

A card opens its item on the script picked last and resumes where it stopped, unless that was in the last 5% of it (5 s at
most), which starts over. Esc in the player goes back to the library.

While the pointer rests on the card of a local video, the card shows the frame at the pointer's place along it. The frame is the
keyframe nearest that place, because any other one makes the decoder start at the keyframe before it. An MP4 says where its
keyframes are. A webm or mkv does not, and shows one of 24 frames spread evenly. New frames for other cards wait meanwhile. A Stash
card plays its preview clip. Preview on hover in Settings turns both off.

### The big picture

The top of the home is the item to go on with: the one played last that was left part way, else the newest. It has the picture, what is
left of it, the script it plays with, and the script's speeds as a strip. Pointing at the strip shows the frame there, and a press
plays from there. The marks over the strip are the item's moments. An item with no picture has its speeds across the whole top.

### Rows above the grid

Customize, at the end of the rows, changes them in place: each row moves up or down with its arrows or by its grip, or is
removed, and Add a row has the rest. Done or Esc ends it, and Reset puts back the first rows. Each layout has its
own rows. A row with nothing in it does not show.

| Row | What is in it |
|---|---|
| Continue | Items left part way, the one played last first |
| New | Items not played yet, the newest first |
| Favourites | Favourites, the newest first |
| Watched lately | The items played last |
| Not played | A random pick, another one at each launch |
| Fastest, Longest | By average speed, by length |
| Top rated | Rated items, the highest rating first |
| A view or a list | What it shows, in its order |

Big picture turns the picture at the top on or off. A row has 12 items at most, and a press on the name of a row
that is a filter shows all of them.

### Search, filters and saved views

Typing anywhere in the library starts a search, and so does /. The letters that are keys there (D for Device, and L and I while a card
has the focus) do not. Search matches every word anywhere in the title, the file names, the bean labels and authors, the tags, the
artist, the characters and the folder. What matched is marked in the titles. When a tag, an artist, a character or a list has the word in
its name, it is offered beside the number of items found.

A filter can be typed too. A word and a colon offer their names with the number of items each one leaves; Enter or Tab takes the marked
one, and it becomes a chip in the search field. Backspace in the empty field removes the last chip.

| Word | What it narrows to |
|---|---|
| tag: | Items with the tag. More than one tag can be on, and an item has to have all of them |
| artist:, character: | Items by that artist, or with that character |
| axis: | Items with a script on that axis |
| stars: | Items rated that or more |
| list: | A list |
| is: | Favourite, not played yet, part way or watched |
| kind: | Packs, videos with scripts, scripts with no video, or Stash scenes |

Filter, at the end of the field, has the same filters to choose from. Names ignore case.

The items sort by date added, name, artist, length, last played, times played, rating, average speed, or at random. The arrow beside it
reverses the order. Items with no value to sort by come last either way. A random order stays until it is drawn again.

Groups part the grid by artist, tag, folder, rating, length or the month added. The heading of a group stays at the top while its cards
scroll by, and a press on it lists the other groups to go to. An item with three tags is in three groups.

Save view, beside the number of items found, keeps the search, the filters, the sort, the groups, the card size and the layout under a
name. Views are tabs under the search, and Home is the library with nothing narrowed. A dot on a tab says that something was
changed since. Update view keeps the change, and Edit view renames or deletes it.

### Ratings, lists and the selection

| Key | On the focused card, or on the selection |
|---|---|
| 1 to 5, 0 | Rate, or clear the rating |
| L | Add to a list or remove from one |
| I | Info, open or closed |
| Ctrl+click, Ctrl+Enter | Select one more, or one less |
| Shift+click, Shift+arrows | Select up to there |
| Ctrl+A, Esc | Select all, select none |
| Ctrl+Z | Undo |
| Alt+arrows | In a list, move the card |

While something is selected, a press on a card adds it or takes it out, and a bar at the bottom plays the selection in order,
marks it, rates it or adds it to a list. Every change to an item can be undone, from the message that names it or with Ctrl+Z,
up to 50 changes back until PawPlayer closes.

Lists shows every list with its cover, its number of items and its length. An open list plays from its first item or shuffled. Its cards are
dragged into the order they play in. What is added goes to the end. Edit list renames it or deletes it; the items stay in the library. A
list with nothing in it is kept. Whether the next item follows by itself is At the end, in the player's Options.

Info opens at the right, beside the cards in a window 1100 px wide or more and over them in a narrower one: the picture, the rating, lists, artist, characters and tags, the length, when the item
was played and how often, its moments, and every script with its speeds over the video, its average and its peak in % of the
stroke a second. A press on a name shows only the items with it, on a moment plays from there, and on a script makes it the one
that plays. The arrows go on to the next card. The resolution comes with the frame, so it is
known for a pack or a loose video once its card was on screen.

Tags, the artist and the characters are a pack's own, from its paw.json (manifest 2.1). A Stash scene's are mapped onto
the same fields: its tags are the tags, its studio is the artist and its performers are the characters. So one filter
covers both, and none of it needs Stash. A Stash card leaves out the Paw tag, since every Stash scene in the library has
it.

An item is watched once it has played to its last 5 seconds, or its last 5% if that is shorter. Its card then shows a tick.
Filter lists what is not played yet, part way or watched.

A right-click on a card opens a menu with what applies to that item, or to the selection when the card is in it: play, Info, the
rating, watched, favourites, lists, Edit pack or Make a pack (desktop), and Edit tags for a Stash scene. Mark as not watched and
Remove from Continue also forget the position. None of this is written to Stash. A right-click beside the cards has Customize,
Select all and Undo. The browser's own menu is only kept in text fields, for cut, copy and paste.

### Statistics and Problems

Statistics has the time played this week and since counting began, as columns for the last 26 weeks, the items played longest and most
often, the fastest and longest ones, and how many were not played yet. The time is counted while a video runs, from the first one played
with this version on, and the page has that date. It is the time that passed, also at another speed. A preview from Pawscript does
not count. Times played are counted since version 0.3.

The time played is kept on this PC only. Clear the time played, on the page, forgets it, and Count the time played in Settings turns the
counting off.

Problems lists what is wrong and what to do about it: folders that cannot be read, damaged files, beans made for another video, scripts
with no video, the same video more than once, and videos with no script. The number on its tab counts the first three. Two videos
are the same when the files have the same size and length. A pack whose video is in Stash too is not a problem.

### The scan and the index

The scan runs in Rust, off the UI thread (`src-tauri/src/library.rs`), at launch, when the window gets focus back and
when the library comes back on screen. It reads a pack's ZIP directory, its manifest and its bean and funscript entries
by offset, never the video. From a bean it reads the label, author, fingerprint and channels, and from a funscript its
points. Each file's result is cached by path, size and modified time. The size and time come from the folder listing,
so a rescan of an unchanged folder opens no file. A scan that takes long says how many files were found and read. A damaged pack or bean is that item's error, never the scan's. A bean's strip is its first document's stroke channel before its
layers, since the evaluated motion needs paw.js; the player shows the evaluated one.

A frame is taken from 10% into the video by a hidden `<video>` element of the page, drawn 640 px wide and kept as a JPEG,
so the player and the library need no ffmpeg, and none ships with PawPlayer. Only the pack editor's re-encode uses one,
from the PATH (below). A pack's video is a slice of the .paw, read the way the player reads it. Frames are
taken one at a time, the cards on screen first, and only while the library is on screen. The picture's width and height, and a loose video's length and
frame rate, come with its frame, and from then on its card can match its bean. A video WebView2 cannot decode gets no
frame. A frame an earlier version kept at 320 px is taken again once.

The index is `index.json` and a `thumbs` folder in `%LOCALAPPDATA%\org.openvalence.pawplayer`, beside the WebView2 data.
It is a cache, so deleting it costs a rescan. The only things in it a rescan cannot rebuild are the folder list and, per
item, the script picked last, the position, when and how often it was played, whether it is watched or a favourite, its rating,
its lists and its moments. On Android and in a browser those are in localStorage under `pawplayer.library`. The rows, the saved
views, the lists' order and the layout are in localStorage under `pawplayer.view`, and the time played under `pawplayer.watched`. The pick the player kept before the library
(`pawplayer.picks`) is taken in once.
The position is kept on a pause, every 10 s of playing and when the player is left.

One PawPlayer runs at a time. Opening a file while it runs (Open with, a double-click) hands the file to the window that
is open and brings it to the front, so two of them never write one index.

## The screen

The video fills the window and the controls lie over it. While it plays they hide 2.5 s after the last movement or key;
Hide controls after in Settings makes that 1, 5 or 10 s, or never.

In a window taller than the picture, the picture moves up so the motion ahead and the controls get the black under it. Controls
or a title that cover none of the picture stay on screen. Full screen hides them too.

- **The motion ahead** is half of the timeline's width, 8 seconds of strokes around the playhead. The dot is the script's position now,
  from the deepest at the bottom to the most out at the top, and the strokes to come slide toward it. The line's color is the speed and
  each turn is a white block. While a device plays the script, it shows the motion the device is sent, and a dashed line
  shows the script where the speed limit shortens it. A drag moves through the video, a click goes to that moment, and the
  wheel shows 3 to 30 seconds. It stays when the controls hide; G, or Motion ahead under Motion, hides it with them.
  Motion in the timeline, under Motion, turned off gives it a lane of its own over the timeline.
- **The timeline** is the whole file. What comes before and after those 8 seconds has the other half of the width, at one scale, so the
  strokes go from its left end to its right one as the video plays. A video of 16 seconds or less is all strokes. Its height and its color are the script's speed. What is still to come is bright and what has
  played is dim. Hovering it shows the frame there, a press seeks and a drag keeps seeking. With the motion in its own lane the wheel zooms the
  timeline around the pointer, down to 10 seconds. That part moves on with the playhead, and a click on the thin line under it shows the whole film again.
- **Chapters** are the bean's sections, named under the timeline and listed in Details. A click on one seeks to its start. Page Down goes
  to the next. Page Up goes to the start of this one, or to the one before within 1.5 s of the start.
- **The title** fills with the same speed colors as far as the video has played.
- **Script** picks which of the open beans and funscripts plays. The pick is kept for each item in the library's index, keyed by
  the pack, the video's name and size, or for scripts with no video the first script's name. A bean or funscript opened as
  a file plays first, whatever the pick.
- **Options** has three parts: Playback, Picture and Tracks (below).
- **A right-click on the picture** opens a menu of what can be done there, each with its key. The wheel over it changes the volume, or
  what Settings says. A click on the time shows what is left. A right-click on a slider puts it back.
- **Details** (I) opens a panel beside the video. It lists the scripts with their authors, axes, speeds over the video and match
  (exact by SHA-256, coarse by length and frame rate, matched by shots, or no match). Under them are each document's presets and
  controls, the position and the speed at the playhead, the chapters, the moments, what plays next and the metadata. A change to a
  control re-evaluates the motion at once. The tick under a slider is the preset's own value. A drag on the panel's edge sets its
  width, 320 to 760 px, and a double-click on the edge puts it back.
- **The mini player** (S) keeps the video playing in a corner of the library or of the Stash list. A click on it goes back to the
  player. A drag moves it to another corner and the wheel resizes it. Settings can make Esc and the back button open it.

A card's picture grows into the player and stays until the video shows its first frame. On the way back the last frame shrinks into
the card.

With a finger, a tap shows and hides the controls. Two taps leave them as they are: near a side they seek, and each tap after them seeks
again, and in the middle they play and pause. A drag up or down
sets the volume on the right half and the speed on the left. Two fingers zoom the picture. A finger that drags the timeline and moves
more than 80 px above it seeks at a quarter of the speed, and above 200 px at a twentieth.

A bean with shots that matches neither by SHA-256 nor by length and frame rate gets the video's own shots measured once. It then
plays through the mapping found: every time in its documents becomes bean time × scale + offset.

The sound is muted the first time, and after that it is as it was last set.

### Motion

The Motion button beside Options has how the script moves. It needs no device.

- **Between points**: the curve from one point of the script to the next, for every device. PCHIP eases in and out of every
  stroke and never passes a point. Makima is rounder and can pass one a little. Linear moves at a constant speed. Step waits at
  each point, then moves to the next as fast as the speed limit lets it and arrives on time. Each choice is drawn on its button, and the motion ahead is drawn along it.
  A Capstan or a Valence hub plans its own motion and gets the points alone, so the choice is off while one is picked.
- **Motion ahead**: always, with the controls, or off. Motion in the timeline puts it there or in a lane of its own. Its length, its height, and the cells under the line can be changed.
- **Position tube**: the stroke as a tube over the picture, filled as far as the device is, or the script with none. A drag moves
  it and the wheel resizes it.
- **Script timing** moves the script in this video by 10 ms steps, up to 2 s either way, and is kept with the item. The device's own
  offset is separate and adds to it.
- **Motion length**: 3 to 30 seconds.

### Options

**Playback**

- **Speed**: 0.25x to 2x.
- **At the end**: Stop, Next or Repeat.
- **Sleep timer**: pauses the video and turns device playback off after 15, 30 or 60 minutes, or when this video ends. It is not kept
  between launches.
- **A-B loop**: L sets A at the playhead, L again sets B, and the video plays between them until a third L clears it. A seek
  past B plays on from there. A and B are at least 200 ms apart, and another video clears them.
- **Moments**: H marks the moment at the playhead with a heart on the timeline, and H again within 1 s of it removes the mark. J
  goes to the next one, and from the last to the first. They are kept with the item in the library's index.

**Picture**. All of it but Fit and Fill is kept with the item.

- **Size**: Fit shows the whole picture; Fill fills the window and cuts off what does not fit.
- **Crop** cuts off black borders that are part of the video. Detect measures them in five frames of a local video. The list has the
  common shapes, for a video that cannot be read.
- **Turn**: a quarter to either side (R), and a mirror.
- **Zoom**: 100 to 800%. Ctrl and the wheel zoom at the pointer, a drag moves the picture and a double-click resets it.
- **Brightness, contrast and saturation**: 50 to 150%.

**Tracks**

- **Audio** lists the video's audio tracks when it has more than one. It is there in the Windows app only, because Chromium
  keeps the list behind a switch that the app sets and a browser does not.
- **Subtitles** come from a .srt or .vtt file, or from inside an MP4 (tx3g). The desktop app finds the files beside the video or the
  pack whose names start with its name, such as `scene.srt` or `scene.en.srt`. Others can be opened or dropped on the window. V turns
  them off and on.
- **Timing** moves the subtitles by 100 ms steps ({ and }), up to 60 s either way. It is kept with the item.
- **Text, Place, Color** and **Behind it** set how the subtitles look in every video. They stay clear of the controls and of the motion
  ahead.

### Settings

Settings (Ctrl+,) is one page in six parts. A change acts at once and is kept in the page's local storage (`src/lib/prefs.js`). A
part that differs from the defaults has a Reset. The search finds a setting or a command by its name, and a command by its key.

- **Look** (`src/lib/look.js`): a theme or two colors of one's own, the background, the colors a speed is drawn in, the size of the
  dither's cells or none, the size of the interface, and animations on or off. Classic speed colors are the ones other funscript
  tools share: blue, green, gold, red, then purple at 540% of the stroke a second. With the dither off, strips, sliders and meters
  show the same values as flat fills. The small player at the top is drawn with the choices.
- **Player**: what happens at the end, when the controls hide, the seek step, whether quiet parts are skipped, whether Details
  opens with the player, what the wheel does over the video, what Esc does with it, the glow, and which buttons the bar holds.
- **Library**: what opens first and what a card shows.
- **Keys**: a click on a key and then another key changes it. If another command had that key, that command is left with none, and
  Settings says which. Esc, Shift+Esc and Pause cannot be changed.
- **Gamepad**: the command of each button in the player. B, the triggers and Back are fixed. With a gamepad connected, a press lights up
  its button's row.
- **Backup** saves every setting as a file and loads one. The file has nothing of the library, the devices or Stash.

**Glow** draws the picture's own colors as cells in the black beside it. It reads the film at 24 x 14 px, eight times a second while it
plays, and is off in full screen.

The playhead, the marker, the graph and the device read one clock (`src/lib/clock.js`). The
video's requestVideoFrameCallback reports the media time of each frame as it is shown. Between frames the clock adds
the wall time since that frame, times the playback rate, for at most one frame interval. Paused or seeking it is the
video's currentTime, which is the exact spot a seek or a frame step went to. A frame more than 250 ms old means the
video stalled or the window is hidden and draws no frames, so the clock reads currentTime then too. While the video
plays the clock never goes back, since a device that reads it would move back too. A frame shown late, a rate change
or the first frame after play can each report an earlier time than the clock already gave, so the clock holds its time
until the frames pass it. Only a seek, a pause or a new video lets it go back.

| Key | |
|---|---|
| Space | Play or pause |
| Left, Right | Seek 5 s, or the step picked in Settings |
| Shift+Left, Shift+Right | Seek 1 s |
| , and . | One frame back or forward, while paused |
| < and > | Slower, faster |
| L | A-B loop: set A, set B, clear |
| Page Down, Page Up | Next chapter; the start of this one, or the one before |
| V | Subtitles off or on |
| { and } | Subtitles 100 ms earlier or later |
| Ctrl+=, Ctrl+-, Ctrl+0 | Zoom the picture in, out, reset |
| R | Turn the picture a quarter |
| Up, Down | Volume, in steps of 0.05 |
| M | Mute |
| F | Full screen: the player and Details. In the desktop app the window goes full screen too |
| S | Mini player, and back |
| Esc | One step back: closes what is open, leaves full screen, then goes to the library. It also stops a device that plays |
| B | Next script |
| K | Skip a quiet part |
| H | Mark this moment, or remove the mark |
| J | Next marked moment |
| G | Motion ahead: always, or with the controls |
| W | Watched, or not watched |
| X | Next fast part: a start among the fastest tenth of the script |
| C | Copy this frame to the clipboard, from a local video |
| T | Keep the window on top (desktop) |
| 0 to 9 | That many tenths into the video |
| ? | Every key, with what the pointer and a gamepad do |
| I | Details |
| N, P | Next and previous item, in the library's list as it was when the item was opened |
| D | Device panel |
| - and = | Shorter or longer strokes on the device: each end of its range moves 5% |
| Shift+Up, Shift+Down | More or less intensity on the device |
| [ and ] | Device offset 10 ms earlier or later |
| Shift+Esc, Pause | Stop all: pause the video, stop every device and turn device playback off. Works from anywhere |
| / | In the library, its search; in the player, Open from Stash in its search field |
| Ctrl+O | Open files |
| Ctrl+, | Settings |

Apart from Shift+Esc and Pause, no key works while the Stash list or Settings is open or a text field has focus. A list keeps the arrows, Space and letters, a slider
the arrows and Space, and a checkbox Space. On the video these keys win over its own controls. Held down, only the
seeks, frame steps, volume and stroke length repeat. Space and the arrows do nothing with no video open, so a stacked page still
scrolls with them. A frame step takes the frame rate from the MP4 index or the pack's manifest; for a webm or mkv
video, which a page cannot read it from, it steps 1/30 s. On Stash's live transcode a frame step only moves inside what
the video can seek, and it never asks Stash for a new transcode, which would start on a keyframe.

Under the title, each problem with what plays gets its own line: a file that could not be read, a bean that does not match
the video. A video that cannot be decoded is said in the middle of the player, with a button that opens the pack editor or
goes back to the library. An item that does not open is said over the library, and a device that dropped out is said
anywhere, with a button that opens the device panel.

**At the end** is what happens when a video ends: Stop, Next (the next item in the library's list, said for 5 s first; Esc
stays) or Repeat. The choice is kept. Shuffle in the library makes the list a random order of the items shown.

A **gamepad** works while the window has the focus: A plays and pauses, the directions seek and set the volume, the
bumpers are previous and next, X is the next script, Y Details, Start full screen and B back. Either trigger, or
Back, is stop all. In the library the directions pick a card and A plays it. Settings can give the other buttons another command. The keyboard's media keys work too, also
from another window. The system's media panel shows "PawPlayer" and never the title.

## Open from Stash

Open from Stash lists the scenes of a [Stash](https://github.com/stashapp/stash) server (written against v0.32.1) and
plays one with its beans.

- **The connection** is the whole screen until there is one, and later the button with the server's address opens it. It
  takes the address and, for a Stash with a password, the API key from Settings > Security in Stash. A page's address
  copied from a browser is cut to the server. Connect goes through four steps and says at each one what works or what is
  wrong: whether Stash answers there, whether it takes the key, how many scenes are tagged Paw, and whether the Paw plugin
  answers. The key is sent only once the address has answered as Stash. An address with no port is tried at 9999 too.
  A connection is kept only when it works. In a browser and on Android it is in localStorage under `pawplayer.stash`, in
  plain text; [Stash in the app](#stash-in-the-app) has where the desktop app keeps it. The key is never shown.
- **The list**: the scenes tagged Paw, or All scenes. Stash itself searches titles and paths, sorts (title, date added,
  release date, length, rating, last played, times played, random) and filters: by a tag, a studio or a performer, completed
  from the names Stash has, by scenes with a funscript in Stash, and by scenes not played there. Which scenes and the sort
  are kept in localStorage under `pawplayer.stashView`. The next 25 scenes are asked for when the end is less than a screen away.
- **A picture** has the title, the studio, the length of the scene's first file and how many beans the Paw plugin has for it.
  Resting the pointer on it plays Stash's preview clip, muted. The counts come from one plugin run at a time. If a run
  fails, its scenes show ? and the warning gives the plugin's error. Another list or closing the panel stops a run still
  going, and Stash kills the plugin when its request goes. Closing only hides the panel, so it opens again at the same place
  with the same search and filters.
- **Keys**: the arrows go from picture to picture, Enter plays one, Down goes from the search into the list, and Esc closes
  what is open, then the panel.
- **A scene**: its stream (`/scene/{id}/stream`, the file as it is) plays. If the browser cannot decode it (an mkv,
  HEVC or wmv file, say), Stash's MP4 transcode (`/scene/{id}/stream.mp4`) plays instead, and if that fails too the
  status line says so. The Paw plugin's beans go in the Script list the same way a dropped .bean does, so presets,
  controls, sections and the metadata all work. Several beans are all in the Script list.
- **Length and seeking**: the strip, the sections and the playhead use the length Stash reports for the file, never
  the video element's. The transcode is a fragmented MP4 that ffmpeg is still writing, with no length and no byte
  ranges, so the element only knows the length of the fragments that have arrived. A click on the strip during the
  transcode asks Stash for a new one from that time (`/stream.mp4?start=` in seconds, which Stash passes to ffmpeg as
  `-ss`), and the playhead adds that start to the video's own time. The video's own seek bar only reaches what has
  arrived, so seek with the strip. When the file is H.264 in a container the browser cannot open (an avi, ts or flv,
  say), Stash copies the video stream instead of re-encoding it. A copied stream can only start on a keyframe, and its
  clock still starts at 0, so after a strip seek the script and playhead can be off from the picture by up to one
  keyframe interval, earlier or later. A re-encoded transcode (HEVC or wmv, say) starts at the exact time.
- **The match**: Stash keeps no SHA-256 of a file, so a bean is matched against the file's length and frame rate as
  Stash reports them (and its size, when the bean has one), which gives a coarse match at best. Stash rounds the frame
  rate to two decimals, so 23.98 is read as 24000/1001 (and 47.95, 29.97, 59.94, 119.88 and 239.76 likewise).
- **No bean**: if the plugin is not installed, has no bean for the scene or has none that is valid, the status line
  says so, and the scene's funscript from Stash (`/scene/{id}/funscript`) plays instead when Stash has one.

The plugin is asked with `runPluginOperation(plugin_id: "paw", args)`. With `{mode: "bean", scene_id}` it answers
`{scene_id, files: [{name, kind, size, doc}]}`, where `files` is empty for a scene with no bean. With
`{mode: "has", scene_ids: [...]}` it answers `{id: count}`, the number of beans for each scene. The key goes in the
`ApiKey` header on GraphQL requests and as `?apikey=` on the stream URL, because a `<video>` cannot send a header. Stash
answers CORS for any origin, so the player can be served from another host, but a player served over HTTPS cannot load
a Stash on plain HTTP.

## Editing a pack

The editor changes a pack's title, its video, and its beans and funscripts, or makes a new pack from a video with the
beans and funscripts beside it. It is in the desktop app only, since Android gives an app no folder to write
to. Right-click a card for Edit pack or Make a pack, or use the button over the scripts in Details for what is
playing. The player closes what is open first, so the pack is not held open while Save replaces it. A file dropped on
the window has no path the page can see, so it cannot be edited; open it from the library or from Explorer instead.

The screen is the pack's picture with its details beside it, and a timeline under them: the video as a strip of film, and
each script with its speeds where it plays. A press on the timeline goes to that moment. The script pressed last has its
motion drawn over the picture.

Every edit can be undone and redone (Ctrl+Z, Ctrl+Y) until the editor closes; typing in one field, or nudging the offset, is
one step. The line at the bottom lists what Save would change. With unsaved changes, leaving the editor asks first: Esc
or the back arrow, a file opened from Explorer, and closing the window. The prompt lists the changes and has Stay, Leave
without saving, and Save, then leave. Esc dismisses it. The editor takes Space, the arrows and the frame step keys for the
picture, `[` and `]` for the offset, and Ctrl+S; the player's and library's other keys do nothing there, except Shift+Esc
and Pause, which stop the device.

- **Title** is written into the manifest (paw.json) as `title`: 1 to 128 characters with no `://` in it, so no link.
  A title is a manifest 2.1 key, so a 2.0 pack that gets one is saved as 2.1. It never goes in a bean, and a
  funscript's metadata title is never read as the pack's. The library card, the window title and the status line show
  it; a pack with no title shows its video's name.
- **Artist, tags and characters** are written into paw.json beside the title, never into a bean (manifest 2.1). The
  artist is who made the video (an animator or a studio), with the same rules as the title. Tags and characters are
  added with Enter or a comma, and completed from the names the library and the pack's Stash scene use. A list
  pasted is split at commas, semicolons, tabs and lines. They are reordered by dragging. From the empty field, Left goes to
  them: Delete removes one, and Alt+Left and Alt+Right move it. Each is 1 to 64
  characters with no `://`, at most 64 of each, and one already there ignoring case is refused with the reason. Make a
  pack gets them too.
- **Beans and funscripts** are added with Add files or dropped on the editor. A bean paw.js refuses is not added, and the
  reason is shown. A file with the name of one already in the pack replaces it, and Replace puts any file of the same kind
  in the place of one, under its name. A file name is edited in place, and its extension stays. The grip orders the beans
  among themselves and the funscripts among themselves, by a drag or Up and Down. A player opens a pack on its first
  bean, so Play first moves one to the top. A bean's label and author (64 characters each) are written
  again with writeBean. A signed bean is not edited, since any change breaks its signature. A .paw needs at least one
  bean and one funscript, so Save is refused without them. Make a bean from them makes one bean with a channel
  per axis, for a video that only has funscripts.
- **Swap video** puts another file in place of the pack's video (below). A video dropped on the window has no path, so it
  is picked with this button. The entry keeps the pack's stem with the new
  file's extension, so the beans and funscripts still share its name. Each bean shows its match against the new video
  the way the player does (exact, coarse or no match, with the reason).
- **Re-encode to MP4** is offered when the video Save would put in the pack is a webm or mkv (below).
- The project and the tracker runs are copied as they are.

### Writing tags back to Stash

Stash is an integration here and never required, so a write to it is opt-in per save and shown before it happens. A pack
is linked to a Stash scene when the scene's file is the same size as the pack's video, byte for byte, and as long to
within 1 s. If more than one scene fits, there is no link. With a link, the editor has Also update Stash, unticked unless
Write tag edits back to Stash by default is on in the Stash panel's connection (off to start with, kept in localStorage).

The write sends only the edits made in the editor since it was opened, applied to the scene's current values. It never
sends the difference between the pack and Stash. A tag or character added here is added to the scene unless it has it
already, and one removed here is removed if the scene has it. The studio is sent only if the artist was changed here,
and an artist cleared here clears it. So a pack with no artist never touches the studio, and a pack missing some of the
scene's tags or performers never removes them. With it ticked, the editor lists exactly those changes before Save. A
pack's write never removes the Paw tag, since that tag is what lists the scene in the library. Names are
looked up in Stash ignoring case. A tag, studio or performer that Stash does not have is left out of the write unless
Create them in Stash is on, and the list of what would be made is shown beside it. The pack
is saved first. A Stash failure does not undo the pack save, and the line beside Save gives both results.

A Stash scene with no pack is edited from its card's menu with Edit tags. The editor then has only the tags, studio and
performers, starting from the scene's own, and Save sends the edits to Stash with no file written. Anything left out
because Stash lacks it stays an edit, so turning Create them in Stash on and saving again sends it.

The GraphQL calls, all through the same client and stored key as the rest of Stash:

1. `findScene(id)` for the scene's tags, studio and performers with their ids, when the editor opens and again after a
   write.
2. One query for the names of every tag, studio and performer, to complete from, when the editor opens.
3. One query with an aliased `findTags`, `findStudios` and `findPerformers` per name being added (name `EQUALS`), while
   the list of changes is shown and again right before the write.
4. Only if Create them in Stash is on, `tagCreate`, `studioCreate` and `performerCreate` with `{name}`, one per missing name.
5. One `sceneUpdate` with `id` and only the fields that change out of `tag_ids`, `studio_id` and `performer_ids`.
   `sceneUpdate` changes only the fields it is given, so no other field of the scene is sent or touched. Nothing is sent
   when nothing changes.

### Moving the scripts onto a new video

A new copy of a video may have an intro cut or added, a trimmed tail, black bars or another frame rate. Swap video
shows the old and the new one at the same moment and says what the new one is, for example "The same video, 5.5 s cut from the
start", with how sure that is and by how many cuts and shots:

- **Wipe**, **Side by side** and **Difference** compare the pictures. The difference is black where they are the same.
  Both play together, at 0.25x too; the new one keeps the time and the old one is sped up or slowed by at most half to follow it.
- **The two films** lie over each other in the timeline with their shots joined. A line is a cut that is in both, straight up
  when the offset is right and leaning when it is not. A cut only one of them has is a short yellow stub, and a shot with another
  picture is red. What falls outside the new video is dimmed, in the scripts too.
- **The offset** is set by the buttons (100 ms, 10 ms, a frame), by `[` and `]`, typed, or by dragging the old film, which
  catches at the offset found. It can be changed while both play.
- **Move the scripts** or **Leave them** is what Save does with the scripts, and **Keep old video** takes the swap back.

Swapping one in finds where the old video's time lands in it with the perceptual layer of spec/bean.md: each video is described by its
shots (`fingerprint.shots`), and paw.js `matchBean` gives the mapping, new time = old time × scale + offset, with its
confidence. The shots are measured in the page through hidden video elements, with no ffmpeg (`src/lib/align.js`):

1. The video is sampled 128 px wide every 250 ms, or every 1/120 of its length when that is longer, so finding its cuts
   costs at most 120 frame grabs.
2. Two samples in a row whose dct64 hashes are 22 or more bits apart have a cut between them. It is found to the frame
   by bisection, about 4 more grabs at 250 ms. A cut only counts when it is a hard cut: the last frame step holds 60% of
   the change and is twice the steps either side of it. Fast motion and fades fail that, and their times, good only to
   the sample, made the line fit find a 0.1% speed difference in copies that have none.
3. Each shot's frames at 25, 50 and 75% are hashed (paw.js `frameHash`, which crops each frame to its active picture,
   so letterbox and pillarbox bars are trimmed).

The old video's side comes from a bean's stored shots when it has them, so no old video is needed then. Without them
the old video is measured the same way, from the moment Swap video is pressed, and once for all the videos tried. The confidence is matchBean's: cuts matched, how much the best line beats the
next one, how close the hashes are, and the share of the cuts that should match that do. Move the scripts is picked by
itself when the match is "perceptual" (0.5 or more) and 80% or more of the old shots look the same where the mapping
puts them. matchBean counts cuts only, so two different videos behind a shared 3-shot bumper score 0.71 there; their
shots after the bumper do not look the same, and the editor says so instead of picking it. A clip with no cuts gives no offset.

With Move the scripts, Save maps every time of every bean and funscript to old × scale + offset, rounded half to
even, drops the points that fall outside the new video (the editor counts them before saving) and gives each bean the
new video's fingerprint, its shots included. Where the motion crosses the new start or end, a point is added there with
its position interpolated, so the motion up to the edge is kept. A funscript's embedded axes, its metadata's chapters and
bookmarks move with it, and `metadata.duration` becomes the new length in the unit it had. The bean's SHA-256 is taken
in Rust while the video is copied, so the video is read once.

Save also writes the video's shots into a bean made from the funscripts, and in Make a pack into an unsigned bean with
none that matches the video exactly or by length and frame rate. If the comparison has not measured them, Save does
first. A video WebView2 cannot decode is saved without them, and Save says so.

On the test videos, from a 28 s source of 8 test patterns: a copy with the first 5.5 s cut lands at -5505 ms with
confidence 1; one letterboxed with 2.2 s cut at -2202 ms, 1; one with a 4 s tail at 0 ms, 0.91; one slowed by 1% at
scale 1.009509 and -4 ms, 1 (the slowed encode's frames quantize its cuts by up to half a frame); an unrelated video
gives no match and 0; two different videos behind one 4.5 s bumper of 3 shots land at 0 ms with 0.71, but only half of
the old shots look the same, so Leave them stays picked.

### Re-encoding a webm or mkv

A page can't read a webm's or mkv's frame rate or frame count (`src/lib/mp4.js` reads them from an MP4 or MOV index), so
a bean can't be matched against one and the scripts can't be moved onto it by a fingerprint. When the video Save would
put in the pack is a webm or mkv, the editor offers Re-encode to MP4, naming the encoder in its tooltip. This covers a pack
whose own video is a webm or mkv, Make a pack from a loose one, and Swap video with one. The player never re-encodes
anything; a loose webm opened there plays as it is.

The re-encode runs ffmpeg from the PATH (`src-tauri/src/encode.rs`), found the way Pawscript finds it. Without ffmpeg
the editor says "Re-encoding needs ffmpeg on the PATH", and the video stays as it is, with no match and the offset set
by hand. The encoder is the first of these that takes a 1 frame test encode, tested once a session:

1. AV1 on the graphics card: `av1_nvenc`, `av1_amf`, `av1_qsv`. AV1 comes first because WebView2 always decodes it.
2. HEVC on the graphics card: `hevc_nvenc`, `hevc_amf`, `hevc_qsv`, tagged `hvc1`. WebView2 decodes HEVC only with a
   hardware decoder or the HEVC extension, so it is second.
3. SVT-AV1 in software: `libsvtav1`, on the CPU.

`PAWPLAYER_ENCODER` names one and skips the test encodes; the tests set it to `libsvtav1`. The quality aims at visually
lossless for a copy that is kept: NVENC at `-preset p6 -rc vbr -cq 24 -b:v 0`, AMF at constant QP (24 for HEVC, 96 of
255 for AV1), QSV at `-preset slower -global_quality 24`, and SVT-AV1 at `-crf 28 -preset 8`. The frame size and every
frame's time are kept (`-fps_mode passthrough`), so the frame rate is the source's. The pixel format is 4:2:0, 8 bit,
or 10 bit (P010) for a 10 bit source. Opus, AAC and MP3 audio is copied (Chromium plays Opus in an MP4); anything else
becomes AAC at 192 kb/s. Only the first video and audio stream go in, with no metadata or chapters, and
`-movflags +faststart` puts the index at the front. A pack's own video is read in place, through ffmpeg's `subfile`
protocol on the entry's byte range, so it is never extracted first.

ffmpeg runs with no console window at below normal priority. The progress bar is ffmpeg's `out_time` over the source's
length, with the speed and the time left. In software, libsvtav1 encodes a 3 s 320x180 test clip in about 0.25 s, and a
1080p test pattern at 5.7x real time on the development PC; real footage is slower than a test pattern. Cancel kills ffmpeg and deletes the temp. If
the encode fails, the editor shows ffmpeg's last error line and keeps the old video.

The MP4 is written into `%USERPROFILE%\PawPlayer\encodes`, never beside the source, and the source file is never
changed. The `PawPlayer` folder is made hidden. The MP4 is not in the app's data folder, because an MSIX's writes under
AppData land in the package's own copy of it, and whether ffmpeg sees that copy has not been tested. `PAWPLAYER_ENCODES` puts the encode folder
somewhere else; with a test index (`PAWPLAYER_DATA`) and no `PAWPLAYER_ENCODES` it is `encodes` in the test's data
folder. In the pack it is named `<pack stem>.mp4`. It goes into the pack only on Save, through the same writer as any
other file. The MP4 is deleted after the save, or when the editor closes without one, and one over a day old (from a
session that crashed) is deleted at the next start. A Make a pack with a re-encoded video still writes
`<video stem>.paw` beside the webm or mkv, since Save's destination rule counts the MP4 as the file it was made from.

After the encode, the MP4's facts come from the same MP4 reader as any other, so no ffprobe is needed. A linked webm's
MP4 is compared with the pack's old video like any new video. An MP4 made from the pack's own video, or from Make a
pack's, has the same frames at the same times, so Move the scripts is picked at offset 0 and scale 1. The shot
comparison still runs and shows what it found, and each bean is given the MP4's fingerprint on Save.

### Save

Nothing is written until Save. Save writes the new pack to a temp file beside the old one in one streaming pass of
STORED ZIP64 entries, each entry's CRC-32 and SHA-256 taken while it is copied (`src-tauri/src/edit.rs`). Entries kept
from the pack are copied raw and checked against the pack's own SHA-256 on the way, so a damaged pack is never copied
into a new one. The new file is read back (the manifest, every entry's size, and the SHA-256 of every new or changed
entry up to 256 MiB) and only then renamed over the old one, which replaces it in one step. The bar says which file is copied
or checked, how far it is and how long it still takes. If anything fails, or Cancel
is pressed, the temp file is removed and the old pack is as it was. There is no backup copy, since one doubles the
space a 4 GB pack takes. If the rename fails because the pack is open in another program, Save says so and nothing
changed. The manifest keeps its `created` time and its 2.x version, because the library keeps each pack's position and
pick under `created`.

spec/paw.md asks a writer to keep a drive or UNC path, a user folder (`Users\<name>`, `/home/<name>`) and the
computer's name out of a pack. Save reads every bean and funscript, wherever it comes from, and checks every string in
it; a `users/` inside a web address is not a folder. In a funscript's `metadata`, such a string is removed and the save
says so. Anywhere else the save is refused, naming the entry and the field.

Save writes only to a `.paw`, and only to one of three places, checked in Rust because the page is not trusted with
paths: the pack being edited, once it reads as a pack; the name the last Save as dialog returned, used once; or for
Make a pack, `<video stem>.paw` beside the video (beside the webm or mkv for a re-encoded one). Save reads only files
the page may read: those of the last library scan, those opened or picked, and the MP4s re-encoded this session. Make a pack never replaces a file: the new pack is moved into place
with no replace, so a file that appears there during the save stays, and Save says so. Save as picks another name, and
Windows' dialog asks before it replaces one. Temp files a crashed save left in the folder are removed by the next save
there once they are a day old. The library rescans when it comes back on screen, so the card
shows the change.

## Device playback

PawPlayer plays the picked script on a stroker: the Handy, the Keon or any other device Buttplug drives with a position axis
(LinearCmd), a vibrator through Intiface Central, an OSR2, SR6 or other TCode device with all its axes, or a Valence hub. The code that does it is Pawscript's, from its `packages/device` folder,
so a script plays on a device the same way in both apps:

- `feed.js` cuts each stretch between two points into sub-steps along the PCHIP curve, one per command interval of the
  device (its profile's minimum interval, else 50 ms, plus a 5 ms tick, times the rate over 1x). A TCode device gets one
  every 25 ms. The other curves are PawPlayer's own (`src/lib/interp.js`).
- `scheduler.js` sends each sub-step as one move, early by the lead: the profile's latency less the offset. A play or a
  seek brings the device to the script's position at 40% of the stroke a second at most, in 300 ms or longer, and a pause stops it within 200 ms. From an unknown
  position the first move takes at least 1 s, so a device left at the far end never jumps. PawPlayer runs it with
  `playback.scrub` off, so nothing is sent while the video is paused: a seek, a frame step or an item opened while paused
  moves nothing until play.
- `profiles.js` has the profiles: Generic stroker (conservative and fast), The Handy, Kiiroo Keon, OSR2 / SR6 and the
  Nucleus Capstan. A profile sets the speed limit, the time between commands and the latency. Moves over the limit are
  pulled in and keep their timing; the Capstan's own planner takes the points as they are.
- `bridge.js` has the calls to a device server, and `toSteps`, which clamps every position to the device's step range.

While Play on is ticked, the device reads the player's one clock every 5 ms: the last frame's media time plus the wall
time since that frame, times the rate. The timer is a worker's (`src/lib/tick.worker.js`): a hidden page gets no
animation frames, and Chromium slows a hidden page's own timers to once a second but not a worker's. (A minimized
PawPlayer window on Windows still reported itself visible in the desktop e2e, so a hidden page was not tested.) With
Play off the timer stops, or runs every 100 ms while Intiface Central is connected, for its pings. Every move is worked
out from that clock, so an error cannot build up over a long video. What is left is the device's latency, which the
profile estimates and the offset trims.

Play, pause, seek and rate reach the device through what the clock reads at each tick. A new source is handled apart,
because a `<video>` that changes its src keeps reporting the old one's frames for a moment while its time resets and it
pauses, and a stop worked out from those readings would head for the new spot. A new source is a new video or pack,
another Stash scene, or a new Stash transcode after a strip seek on one. On one, the device stops along the script that
was playing, at the time it would have reached, and waits until the video has been seen paused. The next play is the
usual slow move from where it is. B, or a control changed while playing, is a new script on the same video: the device
goes to it the same way, instead of at the speed the next point would need.

D or the Device button opens the panel, in the same column as Details; opening Details again takes it back. Not connected,
it has the ways to reach a device, the one used last on top. The picked one shows what it needs:

- **Built in**: the Buttplug server inside PawPlayer, which finds Bluetooth, serial and HID devices and listens on no port. Android
  and a browser do not have it.
- **Intiface Central**: the address of its server, `ws://127.0.0.1:12345` until it is changed. On the phone that is Intiface
  Central running on the phone itself; any PC running Intiface works too, at its LAN address and port.
- **OSR2 / SR6 (TCode)**: its serial port, or Wi-Fi over UDP or a WebSocket with the device's address. Android and a browser
  have the WebSocket alone.
- **Valence hub**: the hub's address.

**Connect** starts the server or connects, and scans. What went wrong is said above it: nothing answers at the address, another
program does, or Intiface closed the connection at once. **Connect by itself** connects at the start and tries again after a
connection was lost or did not start, 3 to 60 s apart and eight times at most. Playback stays off when it comes back.

Connected, it lists the devices when there are several; one with no output PawPlayer can drive is listed and cannot be picked.
The device used last is picked again when it shows up, and the scan then ends. A device that has never been played on has three
steps: a test, how much it moves, and playback. It starts on Gentle (25 to 75% of the stroke, at most 150% a second, a soft start of 4 s)
until As scripted or another setting is picked; one that only vibrates starts at an intensity of 50%. All settings opens the rest.

The top of the panel stays in place while it plays:

- **Range**: the moves the device will be sent, one second back and four ahead, after every setting. Where the speed limit
  changes a stroke, the script's own is drawn in amber. The two lines over it are the part of the device's stroke the script uses,
  at least 5% apart, dragged or moved with the arrow keys. The dotted line, dragged by its grip at the left edge, is the center.
- **This video** keeps the range and the intensity for this video alone; **All** goes back to the device's own.
- **Intensity**: the size of every move around the center, 0 to 150%, also on Shift+Up, Shift+Down and a gamepad's right stick.
  Over 100% small strokes get larger, and neither the range nor the speed limit is passed. It scales every axis, and a
  vibration from 0. A new intensity is taken up while the motion goes on: 100% more takes 1.5 s, 100% less half a second.
  The next launch starts at 100% at most.
- **Play on device**: sends it the script while the video plays. While it is on, the switch and the Device button are filled as
  far as the position sent. **Stop** beside it is stop all.

Under it are tabs. **Feel** has:

- **Presets**: the range, the speed limit, the soft start and the strokes under a name.
- **Soft start**, 0 to 8 s, 2 s at first: the time the motion takes to grow from a tenth to all of it after a start, a seek, a resume
  or another script, on top of the slow first move. It begins with the first motion, so a quiet part does not use it up. An A-B loop
  that goes round is not a seek.
- **Speed limit**: the fastest it moves, in % of its stroke per second, from 40 up to the profile's own limit. **Strokes over it**
  get shorter around their own middle, or become fewer (one of every three or five, as deep as the limit allows), or are cut off
  where the limit stops them. The panel counts how many strokes of this script that is.
- **Strokes**: Stretch, half of the strokes, and what happens in quiet parts.

**Axes**, on a device with more than the stroke: surge, sway, twist, roll, pitch and vibration. Each plays its own channel of the
script. With none it stays still, follows the stroke, or drifts slowly around its middle. Its amount is how much of its travel
is used, around the middle, and at 0 it goes to its middle and stays. Rev reverses it. A vibration follows the speed or the height
of the stroke, and is off when the video pauses, where the script holds still and after its end.

**Timing** has the **Offset** (-500 to 500 ms, negative is earlier; [ and ] step it 10 ms) and the **beat**: with playback off, the device
taps once a second and the panel flashes when the tap should arrive, so the offset is set by eye. The tap goes through the same
timing as a script. It ends after 90 s at most.

**Setup** has:

- **Test**: three slow moves around the middle of the range, 5 s in all, or two short pulses at 30% from a device that only
  vibrates. Only with playback off.
- **Go to**: one slow move to the top, the middle or the bottom of the range, while the video is not playing.
- **After a pause**: 3 s after a pause the stroke moves slowly to the top, the middle or the bottom, or stays, which is the
  choice at first.
- **Reverse the direction**, and the **Profile**, picked by the device's name the first time.
- **Pause when the window loses focus**, which acts only while playback is on, and Connect by itself. Both start off and are for
  every device.
- The **log** of this session: what was connected, found, refused and lost, and how many moves were sent and how fast they were
  answered.

The other settings are kept for each device by its name. A change of one while it plays reaches the device as such a slow move, ten a second
at most. Everything is kept in localStorage under `pawplayer.device`, with the bridge and the address.

Apart from the script's own strokes, no move is faster than the whole stroke in 300 ms, whatever is changed while it plays, also on
a hub that limits what it is sent by itself. `test/device.test.mjs` holds that with random changes in simulated time. All of this was tested against simulated
devices only.

The Device button names the device and says whether it is on. While it is on, a Stop button is beside it.

Nothing moves until a device is connected, picked and playback is turned on, and neither connected nor on is kept between
launches. A device that disappears or refuses a move turns playback off, and the panel and the status line say which
device and what to check. The position is then unknown, so the next start is a slow first move. Intiface Central
stopping or the network dropping turns it off the same way. Stop all (Shift+Esc or Pause, from anywhere) pauses the
video, sends a stop move and then stops every device. Buttplug's own stop does nothing to a stroker, so stop all first
holds each moving stroker where it is, with a 100 ms move to the point along its last move; both bridges do this.
**A page that hangs.** A tick that comes more than 900 ms after the one before stops the device (the bridge's stop all). Nothing is sent
until the ticks have been on time for 900 ms, and then it goes on as after a start: from an unknown position, slowly, with the soft
start. The test and the beat end. A video whose clock stands still for 900 ms while it plays counts as a pause. While the page
does nothing at all, only the other side can stop the device:

| Through | The page hangs | The page crashes |
| --- | --- | --- |
| Built in | the server stops everything 1.2 s after the page's last sign of life, sent every 200 ms, when a stroker still moves | the same |
| TCode, serial or UDP | `src-tauri/src/tcode.rs` sends V0 0 and DSTOP 1.2 s after the last sign of life | the same |
| TCode, WebSocket | a stroke ends its last move; **a vibration goes on** until the page is back or closed | the socket closes, and nothing in TCode says that this stops a vibration |
| Intiface Central | a stroke ends its last move; **a vibration goes on**, unless the server has a ping time: then it stops everything after it | the socket closes and the server stops every device |
| Valence hub | the hub ends the last move at rest and frees the source after its deadman, 600 ms at first | the same |

Buttplug's protocol gives a client no way out of that: the ping time is the server's to set and is 0 at first, and a vibration
command has no duration. The panel says so where the vibration is set.

Closing the window stops the devices as far as each bridge allows:

- Built in: `paw-buttplug` runs its stop all (the holds, then every device's stop) when the window labelled `main` is
  destroyed, in Rust, before the process ends.
- Intiface Central: as the page unloads it sends a stop move and the stop all, holds and StopAllDevices, in one
  synchronous burst, so every message is in the socket before the page goes. Whether the WebView sends it before it
  closes the socket is up to the WebView. When the socket closes, Intiface itself runs a stop on every device of that
  client, which stops a vibrator but not a stroker. So the guarantee is this: a stroker that misses the burst finishes
  the move it was last sent and stays there, which is at most the time to the next point of the script.

The Intiface bridge (`src/lib/intiface.js`) is a small client for Buttplug's WebSocket protocol, message spec v3:
RequestServerInfo, StartScanning and StopScanning, RequestDeviceList, DeviceAdded and DeviceRemoved, LinearCmd,
ScalarCmd for vibrators, and StopAllDevices, and a Ping at half the server's MaxPingTime when it sets one. The bridges are a table, `BRIDGES` in
`src/lib/device.js`, so another way to reach a device is one more row.

Intiface Central and the built in server cannot both hold one Bluetooth device. Close Intiface before scanning with
Built in, or pick Intiface Central.

### Strokes, presets and home

These are kept for each device, and act on the stroke alone (`src/lib/interp.js` reshape()).

- **Stretch** widens a script that uses only a part of the stroke. At 100% its own lowest and highest points reach the ends of the
  range.
- **Play: Half** plays every second stroke, as deep as the ones it stands for.
- **Quiet parts** fills the places where the script holds still for 6 s or more with slow or steady strokes through the middle.
- **Presets** keep the range, the speed limit and these three under a name. A preset is a cut like any change of the range: the
  device takes 300 ms to the new spot.
- **Go to** is one slow move to the top, middle or bottom of the range, while the video is not playing. With playback off it takes
  4.5 s, since the device's place is not known.

### OSR2, SR6 and other TCode devices

`src/lib/tcode.js` writes each move as TCode, `L05000I250` for the stroke to the middle in 250 ms, and puts the moves of one
moment on one line. `src-tauri/src/tcode.rs` carries the lines: a serial port at 115200 baud, or UDP. A WebSocket is
opened by the page itself. On connect the device is asked for its name and its axes (D0, D1 and D2). One that does not
answer gets all seven, and the panel says to test it first.

Stop all holds each moving axis where it is, turns the vibration off and then sends DSTOP, which stops every axis from
TCode v0.3 on. A first move from an unknown position is not held, because there is no position to hold it at; on older
firmware it finishes. When the window closes, Rust sends DSTOP before the app ends. This has been tested with a fake
device only.

### Scripts with more than one axis

`scene.funscript` with `scene.twist.funscript`, `scene.roll.funscript` and so on beside it is one script. The endings are the
axis names, or the TCode ones (`scene.R0.funscript`). One funscript that holds every axis is read too, as `axes` (1.1) or
`channels` (2.0). An axis file with no `scene.funscript` beside it stays a script of its own.

### Valence

`src/lib/valence.js` connects to a Valence hub with Valence's own client (`packages/valence-client`) and sends the stroke as
timed segments, each with the speed it ends at. It sends no home, and it does not release an e-stop or a pause. When one
of those is what keeps the machine still, the panel says which. It has never moved a real machine.

### Quiet parts

Where no axis of the script moves for 15 s or more, a button over the video goes to 2 s before the next move. K does the same.
With Skip quiet parts on in Settings it happens by itself when playback gets there. A seek into a quiet part stays there,
and an A-B loop turns skipping off.

### License

PawPlayer is GPL-3.0-or-later ([LICENSE](LICENSE)). `packages/device` is Pawscript's device code and has the same license. The Buttplug fork
it builds on is BSD-3-Clause. `packages/valence-client`, `packages/paw` and `src/vendor` are MIT, each with its own LICENSE, and the fonts in
`src/fonts` are under the SIL Open Font License 1.1.

## Run it

```
npm install
npm run dev          # http://localhost:5191
npm run build        # dist/
npm run preview      # serves dist/ on http://localhost:4173
```

## Test

What a test never does:

- **It never reaches a real device.** Whoever runs the tests can have Intiface Central open with a device on it. The only
  device address a test may use is a fake's that the test itself started. Intiface's default port 12345, any other
  device address, Bluetooth, serial, HID and USB are refused, and a test in which anything tried one fails
  (`e2e/guard.mjs`). The app under test does not start its built-in device server, lists no serial port and sends UDP to
  the test's own fake alone.
- **It never reaches a real Stash.** The Stash tests use `e2e/fakestash.mjs`.
- **It never touches the real library or settings.** Each start has its own index and WebView2 profile, and tests write
  only to temp folders, which they remove.
- **It never makes a sound, shows a window or takes the focus.** Browsers are headless, the app runs on a desktop that is
  never shown, and both are muted.

A new test gets its browser from `launch()` in `e2e/guard.mjs` and the app from `start()` in `e2e/shell.mjs`, which apply
the device rule. `test/guard.test.mjs` fails when a test does not.

```
npm test             # node --test: the Paw vectors, the ZIP and MP4 readers, a synthetic pack, the motion maths,
                     # the clock and frame steps, the script list, the library's cards, search, sort, filter and
                     # resume, the Stash client, device playback (below), the pack editor's model and the
                     # shot alignment's maths
npm run build && npm run e2e    # headless Playwright passes over the built app (muted, no sound, no GPU), and the
                                # shot alignment on real decoded test videos
```

`test/device.test.mjs` plays a generated 10 minute script through `src/lib/device.js` with Pawscript's fake bridge and
the real clock fed simulated frames (30 a second, up to 4 ms late), at 1x and at 2x, with two pauses and three seeks. It
rebuilds the device's path from the command log and checks that the mean error from the script in the last minute is no
larger than in the first, so the device does not drift; that each pause stops the device within 200 ms and holds it
there; that nothing is sent before Connect and Play on; and that a device that leaves or refuses a move turns playback
off. The Intiface bridge is tested against `e2e/fakeintiface.mjs`, a fake Intiface Central on a free local port.
`test/axes.test.mjs` has the curves, the axes, and the TCode and Valence bridges. `e2e/faketcode.mjs` is a fake SR6 for the
browser and the real window.

The tests need `ffmpeg` on the PATH. They build a 4 second test video, its fragmented copy and a synthetic pack into
`e2e/.out/` (ignored by git). The Stash tests run against `e2e/fakestash.mjs`, a fake Stash on a local port, never a
real one. It records every `tagCreate`, `studioCreate`, `performerCreate` and `sceneUpdate`, so the tests check what a
tag write sends: in `npm test` (the diff and the calls) and in the Stash pass, where Edit tags on a scene's card writes
only the tags while the studio and a performer Stash lacks are left out, then makes them once Create them in Stash is on.
`e2e/edit.e2e.mjs` runs the pack editor in a headless browser, with the app's commands answered by `e2e/fakeapp.mjs`. `npm test` reads the vectors in `packages/paw`. The Playwright pass needs
Playwright's Chromium (`npx playwright install chromium`).

![The player with the synthetic pack open](docs/screenshot.png)

## Desktop app

PawPlayer also runs as a Windows app: the same page in a [Tauri 2](https://v2.tauri.app) window, set up the way
Phosphor's shell is. The shell is in `src-tauri/`. It is written for Linux and macOS as well, but has never been built or
run there; [docs/platforms.md](docs/platforms.md) lists what each platform has and lacks.

### Build it

It needs Node, Rust with the MSVC toolchain and the Windows SDK (built with Node 26, Rust 1.97 and SDK 10.0.26100). Device
playback builds from `packages/device`, whose `buttplug/` crate fetches the Buttplug fork from GitHub.

```
npm install
npm run build:app    # the page into dist/, then the exe, then the MSIX package
```

The build leaves two files:

- `src-tauri/target/msix/PawPlayer_<version>_x64.msix` is the package. A double-click on it installs PawPlayer for the current
  user, with a Start menu entry, and registers .paw and .bean so a double-click on one opens it in PawPlayer. Settings >
  Apps removes it, and the two file types with it.
- `src-tauri/target/release/pawplayer.exe` is the portable exe. It is the whole app in one file, runs from any folder and
  registers nothing.

Both need the WebView2 runtime, which Windows 11 ships with. `src-tauri/msix/pack.mjs` packs the MSIX from the exe and
`src-tauri/msix/AppxManifest.xml`, taken from Phosphor's `tools/msix/`. It adds `LICENSE` and `src-tauri/msix/THIRD-PARTY.txt`, the notices of
everything compiled into the exe, which `node dev/make-notices.mjs` writes. Run it after a dependency changed. The package version is MAJOR.MINOR from
`package.json`, then the commit count, then 0, so each commit installs over the last one. A rebuild with no new commit has
the same version, and Windows refuses it until the installed one is removed.

#### Signing

The exe and then the MSIX are signed with Azure Artifact Signing, through a script that is not in this repository (`PAW_SIGN_LIB` names yours). Windows trusts
that certificate, so the package installs on any PC. What it needs is in Pawscript's `docs/BUILDING.md`, Signing: the
`ArtifactSigning` module, an `az login`, and four settings from the environment or
`%USERPROFILE%\.tauri\pawscript-signing.json`. The settings are never in the repo or in the build's output.

- The login is checked before the build, so a missing one is said at once.
- The manifest's Publisher is `MSIX_PUBLISHER`, filled in when the package is made. Windows refuses a package whose
  publisher is not its certificate's subject.
- Each signature is checked after it is made: it has to be valid, timestamped, and from that subject.
- Only the files' hashes leave the PC. They go to Azure and to the timestamp server.
- If signing fails there is no package.

With no settings on the PC, the build says so and signs the package with OpenValence's test certificate from
`Cert:\CurrentUser\My`. The exe is then not signed. Windows installs that package only when the certificate is in
`LocalMachine\TrustedPeople`; Phosphor's `tools/msix/install-test-cert.ps1` puts it there.

#### Coming from a test package

Packages up to 0.2.151 were signed with the test certificate. To Windows a package from another publisher is another app, so
the signed one installs beside the old one and does not replace it. Until the old one is removed there are two
PawPlayers in the Start menu.

1. Close the old PawPlayer. A second PawPlayer hands over to the one that is open, so the new one does not start before.
2. Install the new package and open it. Its first start copies the library, the thumbnails, the window's place, the Stash
   address and the settings from the old package's folder. The Stash API key is in Credential Manager, which the copy does
   not touch.
3. Check that the library is there.
4. Remove the old PawPlayer in Settings > Apps. Windows deletes its data folder with it.

The copy is made once, only when the new package has no data yet, and only reads the old folder. If it fails, PawPlayer
asks whether to try again before it opens (`src-tauri/src/home.rs`).

#### Data folders

The library's index, the Stash address and the WebView2 profile, which holds the settings, are in one folder:

- Installed: `%LOCALAPPDATA%\Packages\OpenValence.PawPlayer_<publisher's hash>\LocalCache\Local\org.openvalence.pawplayer`
- Portable exe and dev builds: `%LOCALAPPDATA%\org.openvalence.pawplayer`

The two copies do not see each other's library. The Stash API key is in Credential Manager. `PAWPLAYER_DATA` puts the index
somewhere else, which the tests use.

### The window

It opens where it was closed, at the same size, and maximised if it was. That is `window.json` beside the library's index
(`src-tauri/src/place.rs`). A place on a screen that is no longer there is not used.

### Opening files

Open files and a drop on the window work as in the browser. A file can also be named on the command line: Open with in
Explorer, a shortcut, or `pawplayer.exe <file> [<file> ...]`. With the MSIX installed, a double-click on a .paw or a .bean
does the same. The package declares only those two types, so Open with on a .funscript or a video needs the portable
exe (Open with > Choose another app > Choose an app on your PC).

A file named on the command line brings what belongs with it in its folder. A .bean or a .funscript brings its video: the
video whose name without its extension starts the script's name, followed by a dot. So `scene.mp4` comes with
`scene.bean` and with `scene.roll.funscript`. When two videos fit, the longer name wins, so `scene.cut.bean` brings
`scene.cut.mp4`. A video brings the beans and funscripts that belong to it by the same rule. The file that was opened is
the one that plays; for a video, that is its bean when it has one. A path that is not a file is named in the status line.

Options can stand anywhere among the files:

- `--at=<ms>` starts at that time.
- `--preview` opens a script that is still being made. See below.

Any other argument that starts with `--` is ignored and noted in the page's console. The MSIX adds the name `pawplayer.exe`
to the PATH through an app execution alias, so another program can start PawPlayer without knowing its folder.

### Preview from Pawscript

`pawplayer.exe --preview --at=<ms> <video> <bean>` plays a script straight from Pawscript, with no export. Version 0.2.0 is
the first that knows these options.

A preview opens only the files it names, not the scripts beside the video. The status line reads "Preview from Pawscript".
Nothing about it is kept: it does not join the library or the Continue row, and its position and script pick are not
saved. It cannot be edited in PawPlayer.

Pawscript writes the bean again and starts PawPlayer again to show a change. When the video is the same file, only the
script and the time change. The video does not reload, and the sound, the side panel, playback and the device stay as they
are. Without `--at` the playhead stays where it is. A device that is running moves to the new script over 300 ms, as it does
for any change of script. If the new bean cannot be read, the last one keeps playing and the status line gives the reason.

Each of these files reaches the page by an id, never copied (`src-tauri/src/media.rs`, `src/lib/file.js`). The page reads
a pack's directory, beans and headers as byte ranges through Rust. The video plays from a small HTTP server inside the
app, on 127.0.0.1 and a free port, which answers byte ranges, so a 4 GB pack is never copied or unpacked. The server
answers only the app's own page, with a token that is new at each launch;
[docs/platforms.md](docs/platforms.md#the-media-server) has its rules. A library card opens its files the same way. A
file that changed since it was opened is refused until it is opened again.

### Stash in the app

The app asks Stash from Rust through Tauri's http plugin, so Stash's CORS settings never come into it. The video still
streams straight into the page, with the key as `?apikey=`. The page is served from `http://tauri.localhost`, so a Stash
on plain HTTP works.

### Test it

```
npm run build:app && npm run e2e:desktop    # the release exe in a real WebView2 window, driven over CDP
node e2e/bench.desktop.mjs                  # click to first frame, seek latency, library frames per second (writes 4.5 GB)
node e2e/edit.desktop.e2e.mjs               # the pack editor alone (e2e:desktop runs it too), on a temp library
cd src-tauri && cargo test                  # which files a launch argument brings; the media server; the library scan (npm test first,
                                            # it builds the fixture the scan reads); the editor's Save; the re-encode
```

`e2e:desktop` starts the exe on a separate Win32 desktop that is never shown, so its window cannot appear on screen or
take focus. Each start has its own WebView2 profile and debugging port, and the audio is muted. It opens a pack named on
the command line and checks the theatre layout and I. Over 60 frames of playback at 1x, 2x and 0.5x it checks that the
strip's playhead never goes back and stays within 50 ms of the frame requestVideoFrameCallback reports. It plays and
seeks with the strip and every key but Ctrl+O, steps the script list with B, and checks the sound setting and the
picked script survive a reload. It types into a text field and presses letters in a list, and checks no key acted.
It opens on a library folder of fixtures and checks the cards: their frames, strips, lengths, axes and matches, that a
video with no script is not there, search and /, a card that plays, Esc back, the recent row with the position, the
recent card resuming there, the index keeping the position and the pick, and the folder unchanged. Each start has its
own index folder through `PAWPLAYER_DATA`.
Then it opens a pack whose video starts past the 4 GiB mark, a bean that brings its
video, and a path that is not there. It drops two files on the window, then opens a scene from the fake Stash and checks
that no CORS preflight reached it. The big pack is a sparse file in `e2e/.out/`, so it takes no disk space.
Last, D opens the device panel and a fake Intiface Central stands in for the real one: the playing video sends it moves,
Shift+Esc and Pause stop them, and the window closes while it is connected.

`e2e/edit.desktop.e2e.mjs` opens Edit pack from a card's context menu, sets a title, adds a bean and links a 22.5 s video
in place of the 4 s one, and checks the beans say no match and why. Esc with unsaved changes asks and a second Esc only
dismisses the prompt; I, / and D do nothing; a file opened from Explorer meanwhile asks too. It saves, reads the new pack
back with the page's own reader, and checks there is no backup or temp file and the card shows the title. Before that it
adds tags, an artist and characters, and checks they are in paw.json, on the card and found by the tag, artist and
character filters. A fake Stash scene that is the same video gets nothing until Also update Stash is ticked. Then a tag
added and a character removed in that session go out as one `sceneUpdate` with only `tag_ids` and `performer_ids`, and
the scene's own tag that the pack never had stays. Last, WM_CLOSE
with unsaved changes leaves the window open with the prompt up, and Close without saving closes it with the pack as saved.
Then, in another library, Make a pack from a 4 s webm with Opus audio is offered the re-encode, makes the MP4 with
`PAWPLAYER_ENCODER=libsvtav1` so no test uses the GPU, and ticks Move at offset 0. Save puts an AV1 MP4 with the Opus
copied in the pack, with the frame rate and frame count read from it and the bean matching it exactly. The webm is left
byte for byte as it was, the temp MP4 is deleted, and the pack plays. That run's index is under the real
`%LOCALAPPDATA%` and its MP4s go into a hidden folder in the profile, as the real app's do. Before it, the same encode
runs with `PAWPLAYER_ENCODES` under `%LOCALAPPDATA%`, and the page reads the MP4 there too. Both folders are deleted
after.
The file dialogs cannot be answered on the hidden desktop, so with a test index the picks come from
`PAWPLAYER_TEST_PICK_VIDEO` and `PAWPLAYER_TEST_PICK_SCRIPTS`. The cargo tests for Save make a pack, edit it (a title,
a bean added, a funscript removed, the video replaced) and read it back with the library's reader and with `node`
running load.js's readPack. They check every entry has ZIP64 sizes and offsets, that a source removed or shortened
mid-save, a cancel, and a refused save each leave the pack byte for byte as it was with no temp file, that a damaged
entry is not copied, and that Make a pack does not replace a file unasked, nor one that appears during the save. They
check where Save may write (the pack being edited, the Save as name, `<stem>.paw` beside the video, and a video, a
non-pack or another folder refused), that a path in a funscript's metadata is removed and said while a URL with
`/users/` stays, that one in a bean is refused naming the field, and that only our own day-old temp files are removed. A video in the encode folder
counts as the webm it was made from, so its pack goes beside the webm. The re-encode's tests check the encoder order
against faked test encodes, the ffmpeg arguments per encoder, the source read from `ffmpeg -i`'s stream lines, the
progress lines, a real libsvtav1 encode of a 3 s webm (AV1 and Opus, the index first), and that a cancel and a
failure each leave no file.

## Android app

PawPlayer also runs on Android. The Rust side is one library, `src-tauri/src/lib.rs`, which the Windows exe calls and
Android loads. `src-tauri/gen/android/` is the Android project Tauri made for it.

### Build it

It needs the Android SDK with its NDK, JDK 17 and Rust's Android target (built with SDK platform 37, NDK 29.0 and
Temurin JDK 17.0.19). `ANDROID_HOME`, `NDK_HOME` and `JAVA_HOME` say where they are.

```
rustup target add aarch64-linux-android
npm run build:android    # the page into dist/, then the APK for 64-bit ARM phones
```

The APK is `src-tauri/target/apk/PawPlayer_<version>_arm64.apk`. It holds only the
arm64-v8a library, which is what current phones run. For a release, set `PAW_BUILD` to the commit count, which becomes the last part of the
version, and `RUSTFLAGS` to `--remap-path-prefix=<your user folder>=home`. Without the second, the library holds the paths of the building PC.

It is signed with PawPlayer's release key, which is outside the repo: `pawplayer-android.jks` and its password file
`pawplayer-android.properties`, both in `%USERPROFILE%\.tauri`. A PC without them signs with its own Android debug key
(`~/.android/debug.keystore`), and the build says so.

Android installs an update only when it is signed with the same key as the installed app. An APK signed with a debug key
therefore has to be removed before the first one with the release key is installed, and its library and settings go with it.
There is no way to replace a lost release key, so keep a copy of both files somewhere other than the building PC.

With the phone on USB or wireless debugging:

```
adb install -r src-tauri/target/apk/PawPlayer_<version>_arm64.apk
```

### On the phone

Open files shows Android's file picker, with every file listed; a long press selects more than one. Android gives the
app the files that were picked and not their folder, so a .bean or a .funscript needs its video picked with it. A .paw
has everything in it.

On a phone the page stacks: the video, the motion, the strip, then the script's controls and its metadata. On a touch
screen every button, list and slider is at least 44 px tall. A sideways drag on the strip seeks, and an up or down drag
scrolls the page.

Full screen hides the status and navigation bars, and a wide video turns the phone sideways. A swipe from the edge shows the
bars for a moment. The button again or the phone's Back leaves it, and neither stops a device.

Open from Stash works as in the desktop app, and the URL and API key stay in the app's storage on the phone. Android
blocks plain HTTP in an app unless its manifest allows it, and a Stash on a LAN is plain HTTP. Android reads the
manifest at install, so it cannot name an address typed into the app later, and the app allows plain HTTP to any
address (`usesCleartextTraffic` in `gen/android/app/build.gradle.kts`). Stash's API requests go through Rust, which
Android does not check; the setting is for the video, which the WebView streams itself. The page only loads its own
files and the Stash address that was typed in.

From Android 17 an app also needs the Nearby devices permission for any address on the LAN (`ACCESS_LOCAL_NETWORK`), so
PawPlayer asks for it when it starts. Without it Stash, Intiface Central on a PC and a Wi-Fi OSR2 or SR6 do not answer. It can
be given later in Android Settings > Apps > PawPlayer > Permissions.

## How it is built

- `src/vendor/paw.js` is the Paw library, unchanged. `src/vendor/VENDOR.md` has the commit it was copied from. Parsing,
  evaluating, matching and the manifest check all go through it.
- `src/lib/zip.js` reads the .paw container (ZIP64, STORED) by slices, so a large video is never loaded into memory.
- `src/lib/mp4.js` reads the frame rate, the frame count and the stored subtitles from an MP4 or MOV, which a browser does not report.
- `src/lib/load.js` is the session: what a file is, the pack read and checked, the match, a source evaluated.
- `src/lib/stash.js` is the Stash client: the connection test, the scene list, the plugin's beans, a scene opened as a
  session through `addFiles`.
- `src/lib/play.js` is the motion maths: position at a time, the graph, the heat strip, the document summary.
- `src/lib/clock.js` is the one clock: requestVideoFrameCallback's frame times, and the frame step.
- `src/lib/prefs.js` holds the choices Settings and the library's bar change. `src/lib/keys.js` holds the commands and their keys.
- `src/lib/tracks.js` reads subtitle files and lists the audio tracks. `src/Subs.svelte` draws the subtitles.
- `src/lib/picture.js` places the picture: zoom, turn, mirror and crop. `src/lib/gesture.js` is the drags on it.
- `src/lib/library.js` is the library's data: an item as a card, search, sort, filter, the recent row, resume, and the
  state kept in the index. `src/lib/thumbs.js` takes the frames.
- `src-tauri/src/library.rs` is the scan and the index.
- `src/lib/edit.js` is the pack editor's model and Save's plan, `src/lib/align.js` the shot alignment, `src/Edit.svelte`
  the editor (`EditStage` its picture, `EditTracks` its timeline, `EditSwap` the verdict on another video, `EditStash` the Stash
  write, `Names` the tag fields) and `src-tauri/src/edit.rs` Save.
- `src/lib/device.js` is device playback: the script and the clock into Pawscript's feed and scheduler, the bridge
  table, the panel's state. `src/lib/interp.js` is the curves, the drift and the quiet parts. `src/lib/intiface.js`,
  `tcode.js` and `valence.js` are the bridges, and `src-tauri/src/tcode.rs` is the serial port and UDP. `src/Device.svelte` is the panel.
- `e2e/` has the synthetic pack builder, the fake Stash and the Playwright passes.
- `src/lib/desktop.js` is what the page does in the desktop app: the launch files, the window title, Stash's fetch.
- `src/lib/file.js` is a local file as the page reads it, and `src-tauri/src/media.rs` is Rust's side: the server and the
  byte range commands.
- `src-tauri/src/lib.rs` is the shell: the window, the plugins and the commands.
- `src/lib/dither.js` draws the cells: strips, bars, the motion (`Scope.svelte`, which slides one drawing under the playhead), and the masks
  the buttons in `src/app.css` use. `src/fonts/LICENSE` has the fonts' licences (SIL OFL 1.1).
- `src/App.svelte` is the player and what joins the screens. Its parts are `Timeline.svelte`, `Transport.svelte` (the bar), `Options.svelte`,
  `Details.svelte`, `Mini.svelte` and `Sheet.svelte` (the keys). `Stash.svelte`, `Settings.svelte`, `Library.svelte` and `Card.svelte` are the
  other screens. The look is Phosphor's tokens
  and fonts, and the strip colors follow its funscript player's heat.

## Left out

- The Handy's synced mode (HSSP), which uploads the script to the Handy's servers. The Handy plays through Buttplug.
- Homing, limits and patterns on a Valence hub. Phosphor has those.
- Vibrators and other outputs through Buttplug. There, only the stroke is sent, to the device's first position axis.
- The valve, suction and lube axes of a TCode device (A0 to A2).
- A live readout of the device's position.
- .ass files, and subtitles stored inside a webm or mkv. The styles of those in an MP4 are not shown.
- Chapters stored inside a video. Only a bean's sections are chapters.
- The next video by itself in the mini player. It stops at its end there, or repeats.
- A folder scan on Android, and the files opened there in the recent row. The recent row has only items the library lists.
- A strip and axes on Stash cards.
- A sort in the other direction.
- One window for every file opened. A file opened from Explorer while PawPlayer runs opens a second window.
- The desktop app on macOS and Linux as a package. Neither has been built or run ([docs/platforms.md](docs/platforms.md)).
- Open with and Share on Android. A file opens on the phone only through Open files.
- A frame rate for webm and mkv videos in the player. A bean cannot be matched by length and frame rate against them (a
  SHA-256 match still works), and the metadata says so. The pack editor can re-encode one to an MP4 that can be.
- A SHA-256 for a video over 256 MiB. It matches by length and frame rate; in a pack the manifest's value is used.
- Export and saving presets.
- Writing `shots` into a bean. Its format is reserved in spec/bean.md; the editor measures shots and keeps them only
  while it is open.
- A speed in the mapping. A bean has one offset, so a re-timed copy is moved by the middle cut's offset.
- Editing on Android, and editing a file dropped on the window (the page gets no path for it).
- Time remaps (looping and skipping sections). The sections are marked, not played.
