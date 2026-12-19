import { AbsoluteFill, useCurrentFrame } from "remotion";
import { OUTRO } from "../timing";
import { IconTile } from "../ui/app-icon-tile";
import { BLUE } from "../ui/backdrop";
import { glide, mix, settle } from "../ui/motion";
import { WORDS, Rising } from "../ui/words";

/** Full blue, the promise, and where to get it. */
export function Outro() {
  const frame = useCurrentFrame();
  const logo = settle(frame, OUTRO.logo, 24);
  // The words make room for the button.
  const room = glide(frame, OUTRO.cta - 8, 24);
  const part = (i: number) => {
    const t = settle(frame, OUTRO.cta + i * 5, 22);
    return {
      opacity: Math.min(1, t * 2),
      scale: mix(t, 1.25, 1),
      translate: `0 ${(1 - t) * 70}px`,
      filter: t < 0.99 ? `blur(${(1 - t) * 8}px)` : undefined,
    };
  };
  return (
    <AbsoluteFill
      style={{
        backgroundImage: `radial-gradient(90% 120% at ${70 + Math.sin(frame / 40) * 6}% -10%, #7fb2ff99, transparent), linear-gradient(${BLUE.light}, ${BLUE.deep})`,
        color: "#fff",
      }}
    >
      <AbsoluteFill style={{ scale: 1 + frame * 0.0003 }}>
        <div
          style={{
            position: "absolute",
            left: 960,
            top: mix(room, 350, 225),
            translate: "-50% -50%",
            scale: mix(logo, 2, 1) * mix(room, 1, 0.82),
            opacity: Math.min(1, logo * 3),
            filter: logo < 0.99 ? `blur(${(1 - logo) * 14}px)` : undefined,
          }}
        >
          <IconTile size={200} inverted />
        </div>
        <div
          style={{
            ...WORDS,
            color: "#fff",
            fontSize: 152,
            position: "absolute",
            left: 960,
            top: mix(room, 610, 470),
            translate: "-50% -50%",
            scale: mix(room, 1, 0.94),
          }}
        >
          <Rising words={["Your", "apps.", "Your", "computer."]} start={OUTRO.line} step={5} />
        </div>
        <div
          className="absolute inset-x-0 flex flex-col items-center"
          style={{ top: 640, fontFamily: '"Geist Variable"' }}
        >
          <div
            style={{
              ...part(0),
              borderRadius: 999,
              backgroundColor: "#fff",
              color: BLUE.deep,
              padding: "30px 68px",
              fontSize: 54,
              fontWeight: 500,
              letterSpacing: "-0.03em",
              boxShadow: "0 24px 60px rgb(11 20 96 / 0.35)",
            }}
          >
            Get it on GitHub
          </div>
          <div
            style={{
              ...part(1),
              marginTop: 48,
              fontFamily: '"Geist Mono Variable"',
              fontSize: 42,
              letterSpacing: "-0.03em",
            }}
          >
            github.com/DevRoots-Studio/SelfHost-Helper
          </div>
          <div style={{ ...part(2), marginTop: 26, fontSize: 36, color: "rgb(255 255 255 / 0.8)" }}>
            Windows · macOS · Linux
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
