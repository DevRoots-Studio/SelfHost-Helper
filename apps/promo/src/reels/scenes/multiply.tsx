import { AbsoluteFill, interpolateColors, useCurrentFrame } from "remotion";
import { INK, Line, Page, RUNNING, WORKING, dive, ease, land, mix, widthOf } from "../kit";
import { BEAT, SCENES, SIZE } from "../timing";
import { Wall } from "../wall";
import { CENTRE } from "./work";

const COLUMNS = 11;
const STEP = SIZE.width / COLUMNS;
/** The lights' size after each of four beats. */
const SIZES = [CENTRE.r, 31, 27, 21, 15];
const OPEN = 77;

const TEXT = "1 computer";
const TEXT_SIZE = 164;

/** Which beat the light `column`, `row` away from the first one arrives on. */
function arrival(column: number, row: number) {
  if (column === 0 && row === 0) return 0;
  const every = (n: number) => column % n === 0 && row % n === 0;
  if (every(4) && column !== 0 && row !== 0 && row < 8) return 1;
  return every(4) ? 2 : every(2) ? 3 : 4;
}

/** How far out each beat's nearest newcomers are: those land on the beat, the rest ripple after. */
const NEAREST = [0, Math.hypot(4, 4), 4, 2, 1];

const LIGHTS = Array.from({ length: COLUMNS }, (_, c) => c - (COLUMNS - 1) / 2).flatMap((column) =>
  Array.from({ length: 19 }, (_, r) => r - 7)
    // Room for the words.
    .filter((row) => !(Math.abs(column) <= 4 && row >= 1 && row <= 3))
    .map((row) => ({ column, row, beat: arrival(column, row) })),
);

/** 6. Still one computer, while what runs on it multiplies; then each light opens as a screen. */
export function Multiply() {
  return (
    <Page color={INK}>
      <Grid />
    </Page>
  );
}

function Grid() {
  const frame = useCurrentFrame();
  const size = SIZES.slice(1).reduce(
    (now, next, i) => mix(ease(frame, (i + 1) * BEAT - 2, 8), now, next),
    SIZES[0]!,
  );
  const open = dive(frame, OPEN, SCENES.multiply - 1 - OPEN) * STEP * 0.75;
  const hole = `radial-gradient(circle at center, #000 ${open}px, transparent ${open + 1}px)`;
  return (
    <>
      {LIGHTS.map(({ column, row, beat }) => {
        const start =
          beat === 0 ? -100 : beat * BEAT + (Math.hypot(column, row) - NEAREST[beat]!) * 0.4;
        if (frame < start) return null;
        const r = size * ease(frame, start - 1, 3) * land(frame, start, 0.5);
        return (
          <div
            key={`${column},${row}`}
            style={{
              position: "absolute",
              left: CENTRE.x + column * STEP - r,
              top: CENTRE.y + row * STEP - r,
              width: r * 2,
              height: r * 2,
              borderRadius: "50%",
              backgroundColor: interpolateColors(
                frame,
                [start + 5, start + 10],
                [WORKING, RUNNING],
              ),
            }}
          />
        );
      })}
      <Line
        x={(SIZE.width - widthOf(TEXT, TEXT_SIZE)) / 2}
        y={CENTRE.y + STEP * 2 + TEXT_SIZE * 0.33}
        size={TEXT_SIZE}
        start={-3}
        leave={OPEN - 4}
        stagger={0.6}
      >
        {TEXT}
      </Line>
      {open > 0 && (
        <AbsoluteFill
          style={{
            maskImage: hole,
            maskSize: `${STEP}px ${STEP}px`,
            maskPosition: `${CENTRE.x - STEP / 2}px ${CENTRE.y - STEP / 2}px`,
          }}
        >
          <Wall frame={frame - SCENES.multiply} />
        </AbsoluteFill>
      )}
    </>
  );
}
