import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useDelayRender } from "remotion";
import { SIZE } from "./timing";

export const PAPER = "#f1f2f5";
export const INK = "#0b0d14";
export const WORKING = "#3358ff";
export const RUNNING = "#10c281";
/** Left edge of everything. */
export const MARGIN = 116;
/** Room for text between the margins. */
export const COLUMN = 848;

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** 0 to 1 from `start`: text and cards glide in, and never overshoot. */
export const ease = (frame: number, start: number, frames: number) =>
  interpolate(frame, [start, start + frames], [0, 1], {
    ...clamp,
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
/** 0 to 1 from `start`, slow then very fast: for leaving and for diving in. */
export const rush = (frame: number, start: number, frames: number) =>
  interpolate(frame, [start, start + frames], [0, 1], {
    ...clamp,
    easing: Easing.bezier(0.7, 0, 0.84, 0),
  });
/** 0 to 1 from `start`, for growing to fill the screen: steady once it's under way. */
export const dive = (frame: number, start: number, frames: number) =>
  interpolate(frame, [start, start + frames], [0, 1], {
    ...clamp,
    easing: Easing.bezier(0.55, 0, 0.85, 0.6),
  });
/** 0 to 1 from `start`, easing both ends. */
export const glide = (frame: number, start: number, frames: number) =>
  interpolate(frame, [start, start + frames], [0, 1], {
    ...clamp,
    easing: Easing.bezier(0.7, 0, 0.2, 1),
  });
export const mix = (t: number, from: number, to: number) => from + (to - from) * t;

// --- Text, placed by its measured letters ---

const FAMILY = '"Geist Variable"';
const WEIGHT = 500;
const TRACKING = -0.045;

let context: CanvasRenderingContext2D | undefined;
function metrics(text: string, size: number) {
  context ??= document.createElement("canvas").getContext("2d")!;
  context.font = `${WEIGHT} ${size}px ${FAMILY}`;
  context.letterSpacing = `${TRACKING * size}px`;
  return context.measureText(text);
}
/** How wide `text` is at `size`, in pixels. */
export const widthOf = (text: string, size: number) => metrics(text, size).width - TRACKING * size;
/** The size at which `text` is `width` wide. */
export const fit = (text: string, width: number) => (100 * width) / widthOf(text, 100);
/** Where letter `i` of `text` starts, and how wide it is. */
export function letterAt(text: string, i: number, size: number) {
  const own = metrics(text[i]!, size).width;
  return { x: metrics(text.slice(0, i + 1), size).width - own, width: own - TRACKING * size };
}

const LINE = 1.3;
/** From the top of a line's box to its baseline. */
function toBaseline(size: number) {
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = metrics("x", size);
  return (LINE * size - (up + down)) / 2 + up;
}

/**
 * One line of text with its baseline at `y`. Its letters rise from behind a hidden edge, a frame
 * apart, from `start`; from `leave` they go on up and out the same way.
 */
export function Line({
  children: text,
  x = MARGIN,
  y,
  size,
  start = -100,
  leave = 10_000,
  stagger = 1,
  color,
  skip,
  style,
}: {
  children: string;
  x?: number;
  y: number;
  size: number;
  start?: number;
  leave?: number;
  stagger?: number;
  color?: string;
  /** A letter that something else stands in for. */
  skip?: number;
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y - toBaseline(size),
        height: LINE * size,
        width: widthOf(text, size),
        fontFamily: FAMILY,
        fontWeight: WEIGHT,
        fontSize: size,
        lineHeight: LINE,
        clipPath: "inset(0 -10%)",
        color,
        ...style,
      }}
    >
      {[...text].map((letter, i) => {
        const up = ease(frame, start + i * stagger, 12);
        const out = rush(frame, leave + i * 0.4, 8);
        if (i === skip || letter === " ") return null;
        return (
          <span
            key={i}
            style={{
              position: "absolute",
              left: letterAt(text, i, size).x,
              transform: `translateY(${(1 - up - out) * 115}%)`,
            }}
          >
            {letter}
          </span>
        );
      })}
    </div>
  );
}

// --- The light: the round status light of the logo's server ---

export interface Spot {
  x: number;
  y: number;
  r: number;
}

/** Jumping from one place to another between two frames, over an arc `lift` high. */
export function hop(frame: number, from: Spot, to: Spot, start: number, end: number, lift = 120) {
  const t = interpolate(frame, [start, end], [0, 1], {
    ...clamp,
    easing: Easing.bezier(0.45, 0, 0.75, 0.6),
  });
  return {
    x: mix(t, from.x, to.x),
    y: mix(t, from.y, to.y) - 4 * lift * t * (1 - t),
    r: mix(t, from.r, to.r),
  };
}

/** The bounce of a landing at `at`, as a factor for its radius. Only the light overshoots. */
export const land = (frame: number, at: number, by = 0.3) =>
  frame < at
    ? 1
    : 1 + by * Math.exp(-(frame - at) / 2.6) * Math.cos(((frame - at) / 8) * 2 * Math.PI);

/** The light, smeared along its path while it's fast. */
export function Light({ path, color }: { path: (frame: number) => Spot; color: string }) {
  const frame = useCurrentFrame();
  const now = path(frame);
  const before = path(frame - 0.8);
  const moved = Math.hypot(now.x - before.x, now.y - before.y);
  const ghosts = moved > now.r * 0.4 ? 9 : 0;
  const disc = ({ x, y, r }: Spot, key: number, opacity: number) => (
    <div
      key={key}
      style={{
        position: "absolute",
        left: x - r,
        top: y - r,
        width: r * 2,
        height: r * 2,
        borderRadius: "50%",
        backgroundColor: color,
        opacity,
      }}
    />
  );
  return (
    <>
      {Array.from({ length: ghosts }, (_, i) => {
        const back = (ghosts - i) / ghosts;
        return disc(path(frame - 0.8 * back), i, 0.32 * (1 - back) + 0.05);
      })}
      {disc(now, -1, 1)}
    </>
  );
}

/** A hairline circle that opens around a spot at `at`, and fades. */
export function Ring({
  x,
  y,
  at,
  from,
  to,
  color,
  frames = 18,
}: Omit<Spot, "r"> & { at: number; from: number; to: number; color: string; frames?: number }) {
  const frame = useCurrentFrame();
  if (frame < at || frame > at + frames) return null;
  const r = mix(ease(frame, at, frames), from, to);
  return (
    <div
      style={{
        position: "absolute",
        left: x - r,
        top: y - r,
        width: r * 2,
        height: r * 2,
        borderRadius: "50%",
        border: `2px solid ${color}`,
        opacity: 0.5 * (1 - (frame - at) / frames),
      }}
    />
  );
}

/** Far enough from anywhere on screen to cover all of it. */
export const COVER = Math.hypot(SIZE.width, SIZE.height);

/** A scene's background. Nothing is drawn before the font is in, as text is placed by measuring. */
export function Page({ color, children }: { color: string; children: ReactNode }) {
  const { delayRender, continueRender } = useDelayRender();
  const [handle] = useState(() => delayRender("Loading the font"));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void document.fonts.load(`${WEIGHT} 16px ${FAMILY}`).then(() => setReady(true));
  }, []);
  useEffect(() => {
    if (ready) continueRender(handle);
  }, [ready, continueRender, handle]);
  return (
    <AbsoluteFill
      style={{ backgroundColor: color, color: color === INK ? "#fff" : INK, overflow: "hidden" }}
    >
      {ready && children}
    </AbsoluteFill>
  );
}
