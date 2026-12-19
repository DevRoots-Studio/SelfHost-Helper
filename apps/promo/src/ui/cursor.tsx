import { useCurrentFrame } from "remotion";
import { glide, mix } from "./motion";

export interface CursorStop {
  /** When it gets there. */
  at: number;
  x: number;
  y: number;
}

/**
 * The big white hand. Moves through `stops` (its fingertip on x, y) on a slight curve and dips on
 * each of `clicks`. Put it inside the camera so it grows with what it points at.
 */
export function Cursor({
  stops,
  clicks = [],
  size = 92,
  travel = 22,
}: {
  stops: readonly CursorStop[];
  clicks?: readonly number[];
  size?: number;
  travel?: number;
}) {
  const frame = useCurrentFrame();
  const first = stops[0]!;
  if (frame < first.at) return null;
  let { x, y } = first;
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1]!;
    const to = stops[i]!;
    const begin = Math.max(from.at, to.at - travel);
    if (frame < begin) break;
    const t = glide(frame, begin, to.at - begin);
    const bend = Math.sin(t * Math.PI) * 0.12;
    x = mix(t, from.x, to.x) + (to.y - from.y) * bend;
    y = mix(t, from.y, to.y) - (to.x - from.x) * bend;
  }
  const click = clicks.find((c) => frame >= c - 2 && frame < c + 8);
  const dip = click === undefined ? 0 : Math.max(0, 1 - Math.abs(frame - click - 1) / 4);
  return (
    <svg
      viewBox="-1 -1 27 27"
      width={size}
      height={size}
      style={{
        position: "absolute",
        // The fingertip of the drawing, in its own box.
        left: x - size * 0.33,
        top: y - size * 0.11,
        overflow: "visible",
        rotate: "-14deg",
        scale: 1 - dip * 0.14,
        transformOrigin: "33% 11%",
        filter: `drop-shadow(${4 - dip * 2}px ${10 - dip * 6}px ${7 - dip * 4}px rgb(30 41 99 / 0.28))`,
      }}
    >
      <path
        d="M6 14.6V4a2 2 0 0 1 4 0v5.2a2 2 0 0 1 4-.4 2 2 0 0 1 4 1 2 2 0 0 1 4 1.2v3.5c0 4.7-3 7.5-7.500 7.500H13c-2.700 0-4.500-.9-6-2.400l-3.700-3.700a2 2 0 0 1 2.700-2.900Z"
        fill="#fff"
        stroke="#111"
        strokeWidth="1.700"
        strokeLinejoin="round"
      />
      <path
        d="M11.600 13v4.500M14.800 13v4.500M18 13v4.500"
        stroke="#111"
        strokeWidth="1.300"
        strokeLinecap="round"
      />
    </svg>
  );
}
