import { AbsoluteFill, useCurrentFrame } from "remotion";

export const CANVAS = "#fbfcfb";
export const INK = "#3f3f46";
/** The app icon's tile. */
export const BLUE = { light: "#5b7bff", deep: "#2639c9" } as const;

/** Clean near-white, for words alone. */
export function Canvas() {
  return <AbsoluteFill style={{ backgroundColor: CANVAS }} />;
}

/** Soft blue, cyan and lilac light drifting at the edges, for screens. */
export function Wash({ opacity = 1 }: { opacity?: number }) {
  const frame = useCurrentFrame();
  const blob = (color: string, x: number, y: number, size: number, phase: number) => {
    const dx = Math.sin(frame / 50 + phase) * 4;
    const dy = Math.cos(frame / 60 + phase) * 4;
    return `radial-gradient(${size}% ${size * 1.3}% at ${x + dx}% ${y + dy}%, ${color}, transparent)`;
  };
  return (
    <AbsoluteFill
      style={{
        opacity,
        backgroundColor: "#f4f8fe",
        backgroundImage: [
          blob("#a9cdfd", 96, 8, 52, 0),
          blob("#b9ebfb", 2, 88, 50, 2),
          blob("#dccdfb", 92, 98, 42, 4),
          blob("#c5d4fd", 6, 4, 40, 1),
        ].join(","),
      }}
    />
  );
}
