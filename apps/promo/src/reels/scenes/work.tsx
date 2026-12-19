import { interpolateColors, useCurrentFrame } from "remotion";
import {
  INK,
  Light,
  Line,
  MARGIN,
  Page,
  RUNNING,
  Ring,
  WORKING,
  glide,
  hop,
  land,
  mix,
  rush,
  widthOf,
  type Spot,
} from "../kit";
import { BEAT, SIZE } from "../timing";

const WORDS = ["clone", "install", "run", "restart", "share"];
/** Each word holds for two beats. */
const at = (i: number) => i * BEAT * 2;
const RUN = at(2);
const LEAVE = 147;

const BIG = 216;
const SMALL = 92;
const STACK = 560;
const PITCH = 108;
const R = 30;

/** The baseline of word `i` while it's the big one, under the stack of those before it. */
const bigLine = (i: number) => STACK + i * PITCH + 130;
const stop = (i: number): Spot => ({
  x: MARGIN + widthOf(WORDS[i]!, BIG) + R + 16,
  y: bigLine(i) - R,
  r: R,
});
/** Where the light is when the scene opens. */
export const firstStop = () => stop(0);

/** Where the light goes next, to multiply. */
export const CENTRE: Spot = { x: SIZE.width / 2, y: 760, r: 34 };

function path(frame: number): Spot {
  const i = Math.min(WORDS.length - 1, Math.floor(frame / (BEAT * 2)));
  const here = stop(i);
  if (i === WORDS.length - 1) {
    const t = glide(frame, LEAVE, 17);
    return {
      x: mix(t, here.x, CENTRE.x),
      y: mix(t, here.y, CENTRE.y),
      r: mix(t, R, CENTRE.r) * land(frame, at(i)),
    };
  }
  const spot = hop(frame, here, stop(i + 1), at(i + 1) - 9, at(i + 1), 150);
  return { ...spot, r: R * land(frame, at(i), i === 2 ? 0.7 : 0.3) };
}

/** 5. What it does for you, a word every two beats; the light turns green on "run". */
export function Work() {
  return (
    <Page color={INK}>
      <Stack />
    </Page>
  );
}

function Stack() {
  const frame = useCurrentFrame();
  const run = stop(2);
  const color = interpolateColors(frame, [RUN - 1, RUN + 1], [WORKING, RUNNING]);
  return (
    <>
      <Line y={330} size={84} start={-1} leave={LEAVE} stagger={0.5}>
        It does the work
      </Line>
      {WORDS.map((word, i) => {
        if (frame < at(i) - 4) return null;
        const shrink = i < WORDS.length - 1 ? glide(frame, at(i + 1) - 8, 11) : 0;
        const gone = rush(frame, LEAVE + i, 10);
        return (
          <div key={word} style={{ opacity: mix(shrink, 1, 0.45) * (1 - gone) }}>
            <Line
              y={mix(shrink, bigLine(i), STACK + i * PITCH)}
              size={mix(shrink, BIG, SMALL)}
              start={at(i) - 4}
              leave={LEAVE + i}
              stagger={0.6}
            >
              {shrink === 1 ? `${word}.` : word}
            </Line>
          </div>
        );
      })}
      <Ring x={run.x} y={run.y} at={RUN} from={R} to={420} color={RUNNING} frames={24} />
      <Ring x={run.x} y={run.y} at={RUN + 4} from={R} to={260} color={RUNNING} frames={24} />
      <Light path={path} color={color} />
    </>
  );
}
