import { Logo } from "@app/components/brand/logo";
import { AbsoluteFill, interpolate, interpolateColors, useCurrentFrame } from "remotion";
import {
  COLUMN,
  COVER,
  INK,
  Light,
  Line,
  MARGIN,
  PAPER,
  Page,
  RUNNING,
  Ring,
  WORKING,
  ease,
  fit,
  glide,
  land,
  mix,
  type Spot,
} from "../kit";
import { BEAT, SCENES } from "../timing";
import { Localhost, hookLight } from "./hook";

const NAME = "SelfHost Helper";
const ADDRESS = "github.com/DevRoots-Studio/SelfHost-Helper";
const LOGO = { x: MARGIN - 24, y: 480, size: 300 };
const CLICK = BEAT * 2;
const BACK = 57;

/** The light's place: the status light of the logo's upper server. */
export const logoLight = (): Spot => ({
  x: LOGO.x + (20.6 / 32) * LOGO.size,
  y: LOGO.y + (17.5 / 32) * LOGO.size,
  r: 13,
});

/** 8. The name and where to get it; then back through the light to the first frame. */
export function End() {
  return (
    <Page color={INK}>
      <Card />
    </Page>
  );
}

function Card() {
  const frame = useCurrentFrame();
  const light = logoLight();
  const rise = ease(frame, -2, 14);
  const pill = ease(frame, 14, 14);
  const dip = interpolate(frame, [CLICK, CLICK + 3, CLICK + 9], [1, 0.965, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <>
      <div
        style={{
          position: "absolute",
          left: LOGO.x,
          top: LOGO.y,
          width: LOGO.size,
          height: LOGO.size,
          overflow: "hidden",
        }}
      >
        <div style={{ height: "100%", transform: `translateY(${(1 - rise) * 100}%)` }}>
          <Logo className="size-full" />
        </div>
      </div>
      <Light path={(f) => ({ ...light, r: light.r * land(f, 0, 0.8) })} color={RUNNING} />
      <Ring x={light.x} y={light.y} at={0} from={light.r} to={230} color={RUNNING} frames={26} />
      <Line y={950} size={fit(NAME, COLUMN)} start={0}>
        {NAME}
      </Line>
      <Line y={1042} size={56} start={9} stagger={0.5} style={{ opacity: 0.6 }}>
        Windows · macOS · Linux
      </Line>
      <div
        style={{
          position: "absolute",
          left: MARGIN - 44,
          top: 1130,
          width: COLUMN + 88,
          height: 124,
          borderRadius: 62,
          scale: dip,
          opacity: pill,
          border: "2px solid #ffffff55",
          backgroundColor: interpolateColors(
            frame,
            [CLICK, CLICK + 4],
            ["rgba(51,88,255,0)", WORKING],
          ),
        }}
      />
      <Line y={1130 + 76} size={fit(ADDRESS, COLUMN)} start={15} stagger={0.25}>
        {ADDRESS}
      </Line>
      {frame >= BACK && <Back t={glide(frame, BACK, SCENES.end - BACK)} />}
    </>
  );
}

/** The video's first frame, growing out of the light until it's all there is. */
function Back({ t }: { t: number }) {
  const from = logoLight();
  const to = hookLight();
  const r = from.r * Math.pow(COVER / from.r, t);
  const x = mix(t, from.x, to.x);
  const y = mix(t, from.y, to.y);
  return (
    <AbsoluteFill
      style={{ backgroundColor: PAPER, color: INK, clipPath: `circle(${r}px at ${x}px ${y}px)` }}
    >
      <AbsoluteFill
        style={{
          transformOrigin: `${to.x}px ${to.y}px`,
          transform: `translate(${x - to.x}px, ${y - to.y}px) scale(${Math.pow(r / COVER, 0.6)})`,
        }}
      >
        <Localhost />
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
