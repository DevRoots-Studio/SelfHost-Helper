import { AbsoluteFill, useCurrentFrame } from "remotion";
import { COVER, Light, Line, PAPER, Page, Ring, WORKING, dive, fit, land, letterAt } from "../kit";
import { BEAT, SCENES, SIZE } from "../timing";

const WORD = "localhost";
const WIDTH = 944;
const X = (SIZE.width - WIDTH) / 2;
const BASELINE = 860;
const DIVE = 52;

/** The light stands in for the word's first "o". */
export function hookLight() {
  const size = fit(WORD, WIDTH);
  const o = letterAt(WORD, 1, size);
  return { x: X + o.x + o.width / 2, y: BASELINE - size * 0.266, r: size * 0.25 };
}

const soft = (blur: number) => (blur > 0 ? { filter: `blur(${blur}px)` } : undefined);

/** "localhost", with everything at rest: also where the end card dives back to. */
export function Localhost({ frame = 0, blur = 0 }: { frame?: number; blur?: number }) {
  const light = hookLight();
  const beat = [0, BEAT, BEAT * 2, BEAT * 3].reduce((k, at) => k * land(frame, at, 0.08), 1);
  return (
    <>
      <Line x={X} y={BASELINE} size={fit(WORD, WIDTH)} skip={1} style={soft(blur)}>
        {WORD}
      </Line>
      <Light path={() => ({ ...light, r: light.r * (frame === 0 ? 1 : beat) })} color={WORKING} />
    </>
  );
}

/** 1. It works, but only for you; then the camera dives into the light. */
export function Hook() {
  const frame = useCurrentFrame();
  return (
    <Page color={PAPER}>
      <Inside frame={frame} />
    </Page>
  );
}

function Inside({ frame }: { frame: number }) {
  const light = hookLight();
  const into = dive(frame, DIVE, SCENES.hook - 1 - DIVE);
  const blur = into * 4;
  // Zooming by powers keeps the speed even; the last frame is all light.
  const zoom = Math.pow((COVER / light.r) * 1.05, into);
  return (
    <AbsoluteFill
      style={{
        transformOrigin: `${light.x}px ${light.y}px`,
        transform: `translate(${(SIZE.width / 2 - light.x) * into}px, ${(SIZE.height / 2 - light.y) * into}px) scale(${zoom})`,
      }}
    >
      {[BEAT, BEAT * 2, BEAT * 3].map((at) => (
        <Ring key={at} {...light} at={at} from={light.r} to={light.r * 2.6} color={WORKING} />
      ))}
      <Localhost frame={frame} blur={blur} />
      <Line x={X + 8} y={1010} size={68} start={4} style={soft(blur)}>
        Only you can see it.
      </Line>
    </AbsoluteFill>
  );
}
