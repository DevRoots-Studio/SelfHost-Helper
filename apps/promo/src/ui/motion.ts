import { Easing, interpolate, spring } from "remotion";
import { FPS } from "../timing";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** 0 to 1 from `start`: quick off the mark, a long soft landing, never past its end. */
export const settle = (frame: number, start: number, frames = 22) =>
  spring({ frame: frame - start, fps: FPS, config: { damping: 200 }, durationInFrames: frames });

/** 0 to 1 from `start`, gathering speed: for things leaving. */
export const leave = (frame: number, start: number, frames = 10) =>
  interpolate(frame, [start, start + frames], [0, 1], {
    ...clamp,
    easing: Easing.bezier(0.5, 0, 0.9, 0.4),
  });

/** 0 to 1 from `start`, easing both ends: for the camera and the cursor. */
export const glide = (frame: number, start: number, frames: number) =>
  interpolate(frame, [start, start + frames], [0, 1], {
    ...clamp,
    easing: Easing.bezier(0.55, 0, 0.1, 1),
  });

export const mix = (t: number, from: number, to: number) => from + (to - from) * t;

/** A button being pressed at `at`: it dips, then comes back. */
export const press = (frame: number, at: number) =>
  interpolate(frame, [at, at + 3, at + 5, at + 12], [1, 0.93, 0.93, 1], clamp);
