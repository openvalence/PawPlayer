// clock.js -- the one clock the strip, the motion graph and (later) the device read. requestVideoFrameCallback reports
// the media time of each frame as it is shown; between frames the clock adds the wall time since that frame, times the
// playback rate, for at most one frame interval. Paused or seeking, the clock is the element's currentTime, the exact
// spot a seek or a frame step put it, which lies inside the frame on screen.
//
// While the video plays the clock never goes backwards, because the device scheduler reads it every 5 ms and a step
// back would move the device back. A frame that is shown late, the hand-over from currentTime to the first frame after
// play, or a rate change could each read earlier than the time already given out; the clock holds that time until the
// frames pass it. Only a seek, a pause or a new source lets it go back.

// A frame older than this, in ms of wall time, is stale: the video stalled, or the window is hidden and draws no frames
// while the sound plays on. The clock then reads currentTime (and still never goes back while it plays).
export const STALE_MS = 250;
// The frame interval, in ms of media time, until two frames have been seen: 20 fps, so a 24 fps or faster video is
// never extrapolated short.
const FIRST_INTERVAL = 50;

/** The clock's state, no DOM: frame(media, wall) for each frame shown (ms, the wall time in performance.now() ms when it
 *  is shown); forget() when the frames so far say nothing about now (play, a rate change); jump() for a seek or a new
 *  source, which also lets the time go back;
 *  now(wall, rate, cur, steady, flowing) -> ms, where cur is currentTime in ms, steady is playing and not seeking, and
 *  flowing is that the element has the data to keep playing. */
export function frameClock() {
  let frame = null, interval = FIRST_INTERVAL, last = -Infinity;
  return {
    frame(media, wall) {
      if (frame && media > frame.media) interval = media - frame.media;
      frame = { media, wall };
    },
    forget() { frame = null; interval = FIRST_INTERVAL; },
    jump() { this.forget(); last = -Infinity; },
    now(wall, rate, cur, steady, flowing) {
      if (!steady) return (last = cur);
      let x = cur;
      const dt = frame && flowing ? wall - frame.wall : Infinity;
      if (Math.abs(dt) <= STALE_MS) x = frame.media + Math.min(dt * rate, interval);
      return (last = Math.max(last, x));
    },
  };
}

/** The time in ms of the middle of the frame `dir` frames from the one at `ms`, at `fps` [n, d] frames a second. The
 *  middle, so float rounding never lands on the frame boundary and shows the frame before. */
export function frameStep(ms, fps, dir) {
  const per = (1000 * fps[1]) / fps[0], i = Math.floor(ms / per + 1e-6) + dir;
  return Math.max(0, (i + 0.5) * per);
}

/** The clock of a <video>: {now(wall) -> ms, stop()}, wall in performance.now() ms (an animation frame's timestamp, for
 *  what that frame draws). Where requestVideoFrameCallback is missing it is currentTime. */
export function videoClock(video) {
  const c = frameClock(), FORGET = ['play', 'ratechange'], JUMP = ['seeking', 'emptied'];
  let id = 0;
  const on = (_, m) => { c.frame(m.mediaTime * 1000, m.expectedDisplayTime); id = video.requestVideoFrameCallback(on); };
  const forget = () => c.forget(), jump = () => c.jump();
  const rvfc = 'requestVideoFrameCallback' in video;
  if (rvfc) id = video.requestVideoFrameCallback(on);
  for (const e of FORGET) video.addEventListener(e, forget);
  for (const e of JUMP) video.addEventListener(e, jump);
  return {
    now: (wall = performance.now()) => c.now(wall, video.playbackRate, video.currentTime * 1000, !video.paused && !video.seeking, video.readyState >= 3),
    stop() {
      if (rvfc) video.cancelVideoFrameCallback(id);
      for (const e of FORGET) video.removeEventListener(e, forget);
      for (const e of JUMP) video.removeEventListener(e, jump);
    },
  };
}
