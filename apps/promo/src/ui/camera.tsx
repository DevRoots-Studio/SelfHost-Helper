import type { ReactNode } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { glide, mix, settle } from "./motion";

export interface Shot {
  /** When the camera starts moving here (the first shot is where it starts). */
  at: number;
  /** How long the move takes. */
  frames?: number;
  /** The point of the window in the middle of the frame, and how close. */
  x: number;
  y: number;
  zoom: number;
}

/** Where the camera is at `frame`, with a slow push that never quite stops. */
export function cameraAt(shots: readonly Shot[], frame: number) {
  let { x, y, zoom } = shots[0]!;
  for (const shot of shots.slice(1)) {
    const t = glide(frame, shot.at, shot.frames ?? 24);
    x = mix(t, x, shot.x);
    y = mix(t, y, shot.y);
    zoom = mix(t, zoom, shot.zoom);
  }
  return { x, y, zoom: zoom * (1 + frame * 0.00025) };
}

/** Looks at its children (a window laid out at its own size) through a moving camera. */
export function Camera({ shots, children }: { shots: readonly Shot[]; children: ReactNode }) {
  const { x, y, zoom } = cameraAt(shots, useCurrentFrame());
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          transformOrigin: "0 0",
          transform: `translate(${960 - x * zoom}px, ${540 - y * zoom}px) scale(${zoom})`,
        }}
      >
        {children}
      </div>
    </AbsoluteFill>
  );
}

/** A window flying in from in front of the camera and settling; its edge catches the blue light. */
export function FlyIn({
  start,
  width,
  height,
  children,
}: {
  start: number;
  width: number;
  height: number;
  children: ReactNode;
}) {
  const t = settle(useCurrentFrame(), start, 28);
  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        opacity: Math.min(1, t * 3),
        scale: mix(t, 1.5, 1),
        translate: `0 ${(1 - t) * 320}px`,
        filter: t < 0.99 ? `blur(${(1 - t) * 12}px)` : undefined,
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: 16,
          overflow: "hidden",
          boxShadow:
            "0 0 0 1px rgb(91 123 255 / 0.35), 0 30px 80px rgb(38 57 201 / 0.20), 0 6px 18px rgb(38 57 201 / 0.10)",
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Brings the elements matching `selector` in one after another. They belong to the client's own
 * components, so this writes their style for the frame rather than wrapping them. The nth match
 * is the nth child of its parent.
 */
export function Stagger({
  selector,
  count,
  start,
  step = 3,
  offset = 0,
}: {
  selector: string;
  count: number;
  start: number;
  step?: number;
  /** Children before the first one to move. */
  offset?: number;
}) {
  const frame = useCurrentFrame();
  const rules = Array.from({ length: count }, (_, i) => {
    const t = settle(frame, start + i * step, 20);
    if (t > 0.999) return "";
    return `${selector}:nth-child(${i + 1 + offset}){transform-origin:30% 50%;opacity:${Math.min(1, t * 2.2)};scale:${mix(t, 1.18, 1)};translate:0 ${(1 - t) * 70}px;filter:blur(${(1 - t) * 7}px)}`;
  });
  return <style>{rules.join("")}</style>;
}
