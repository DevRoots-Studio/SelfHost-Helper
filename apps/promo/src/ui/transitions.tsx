import type {
  TransitionPresentation,
  TransitionPresentationComponentProps,
} from "@remotion/transitions";
import { AbsoluteFill, interpolate } from "remotion";
import { BLUE } from "./backdrop";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

type BloomProps = { x: number; y: number };

/** The clicked thing's blue spreads from (x, y) until it fills the frame, with the next scene in it. */
function Bloom({
  children,
  presentationDirection,
  presentationProgress: p,
  passedProps: { x, y },
}: TransitionPresentationComponentProps<BloomProps>) {
  if (presentationDirection === "exiting") return <AbsoluteFill>{children}</AbsoluteFill>;
  const spot = (radius: number, soft: number) =>
    `radial-gradient(circle at ${x}px ${y}px, #000 ${Math.max(0, radius - soft)}px, transparent ${Math.max(1, radius)}px)`;
  const reach = 2500;
  const blue = spot(interpolate(p, [0, 0.75], [0, reach], clamp), 420);
  const scene = spot(interpolate(p, [0.28, 1], [0, reach + 700], clamp), 700);
  return (
    <AbsoluteFill>
      {p < 1 && (
        <AbsoluteFill
          style={{
            backgroundImage: `linear-gradient(115deg, ${BLUE.light}, #35a3ff)`,
            maskImage: blue,
          }}
        />
      )}
      <AbsoluteFill style={p < 1 ? { maskImage: scene } : undefined}>{children}</AbsoluteFill>
    </AbsoluteFill>
  );
}

type DiveProps = { x: number; y: number };

/** The camera goes through (x, y) of the old scene and lands in the new one. */
function Dive({
  children,
  presentationDirection,
  presentationProgress: p,
  passedProps: { x, y },
}: TransitionPresentationComponentProps<DiveProps>) {
  const exiting = presentationDirection === "exiting";
  return (
    <AbsoluteFill
      style={
        exiting
          ? {
              transformOrigin: `${x}px ${y}px`,
              scale: 1 + 2.2 * p * p,
              filter: `blur(${p * 18}px)`,
              opacity: interpolate(p, [0.3, 0.8], [1, 0], clamp),
            }
          : {
              scale: interpolate(p, [0, 1], [0.8, 1], clamp),
              filter: p < 1 ? `blur(${(1 - p) * 10}px)` : undefined,
              opacity: interpolate(p, [0.2, 0.7], [0, 1], clamp),
            }
      }
    >
      {children}
    </AbsoluteFill>
  );
}

export const bloom = (x: number, y: number): TransitionPresentation<BloomProps> => ({
  component: Bloom,
  props: { x, y },
});
export const dive = (x = 960, y = 540): TransitionPresentation<DiveProps> => ({
  component: Dive,
  props: { x, y },
});
