import { Easing, interpolate, useCurrentFrame } from "remotion";
import {
  COLUMN,
  COVER,
  INK,
  Light,
  Line,
  MARGIN,
  PAPER,
  Page,
  Ring,
  WORKING,
  fit,
  hop,
  land,
  letterAt,
  mix,
  rush,
  widthOf,
  type Spot,
} from "../kit";
import { SIZE } from "../timing";

const LONGEST = "Your computer";
const textSize = () => fit(LONGEST, COLUMN);
const ROWS = [
  { y: 720, text: LONGEST, start: 5 },
  { y: 895, text: "is already", start: 27 },
  { y: 1070, text: "a server", start: 42 },
] as const;
/** When the light lands on "computer", "already", "a" and the full stop. */
const LANDS = [15, 30, 45, 60] as const;
const R = 24;
const LEAVE = 73;

/** Standing on letter `i` of a row. */
function on(row: 0 | 1 | 2, i: number): Spot {
  const { text, y } = ROWS[row];
  const size = textSize();
  const letter = letterAt(text, i, size);
  return { x: MARGIN + letter.x + letter.width / 2, y: y - size * 0.56 - R - 8, r: R };
}

/** The light comes out of the dive, then hops from word to word and ends as the full stop. */
function path(frame: number): Spot {
  const size = textSize();
  const first: Spot = { ...on(0, 1), y: on(0, 1).y - 8 };
  if (frame < 10) {
    const t = interpolate(frame, [0, 10], [0, 1], {
      extrapolateLeft: "clamp",
      easing: Easing.bezier(0.3, 0.2, 0.3, 1),
    });
    return {
      x: mix(t, SIZE.width / 2, first.x),
      y: mix(t, SIZE.height / 2, first.y),
      r: COVER * Math.pow(R / COVER, t),
    };
  }
  const stop: Spot = {
    x: MARGIN + widthOf(ROWS[2].text, size) + R + 12,
    y: ROWS[2].y - R,
    r: R,
  };
  const spots = [first, on(0, 6), on(1, 5), on(2, 0), stop];
  const next = LANDS.findIndex((at) => frame < at);
  const i = next === -1 ? LANDS.length : next;
  const landed = i > 0 ? LANDS[i - 1]! : 0;
  const from = spots[i]!;
  if (i === LANDS.length) {
    // Off to the next scene, down the page.
    const t = rush(frame, LEAVE, 12);
    return { ...from, y: from.y + t * 900, r: R * land(frame, landed) };
  }
  const start = Math.max(landed + 5, 10, LANDS[i]! - 9);
  const spot = hop(frame, from, spots[i + 1]!, start, LANDS[i]!, 110);
  return { ...spot, r: R * land(frame, landed) };
}

/** 2. The claim, with the light hopping along its words. */
export function Statement() {
  return (
    <Page color={PAPER}>
      <Words />
    </Page>
  );
}

function Words() {
  const frame = useCurrentFrame();
  const size = textSize();
  const stop = path(LANDS[3] + 12);
  return (
    <>
      {ROWS.map(({ y, text, start }, i) => (
        <Line key={text} y={y} size={size} start={start} leave={LEAVE + i * 2} color={INK}>
          {text}
        </Line>
      ))}
      <Ring x={stop.x} y={stop.y} at={LANDS[3]} from={R} to={110} color={WORKING} />
      {frame < 90 && <Light path={path} color={WORKING} />}
    </>
  );
}
