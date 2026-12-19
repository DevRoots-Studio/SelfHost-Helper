import { useCurrentFrame } from "remotion";
import {
  COVER,
  INK,
  Light,
  Line,
  MARGIN,
  PAPER,
  Page,
  WORKING,
  dive,
  ease,
  glide,
  hop,
  land,
  mix,
  widthOf,
  type Spot,
} from "../kit";
import { BEAT, SCENES, SIZE } from "../timing";

const NAMES = ["Node.js", "Python", "Go", "Java", ".NET", "Ruby", "PHP", "Rust", "static sites"];
const TITLE = "It runs";
/** Each name is called on a beat, from here. */
const FIRST = BEAT;
const at = (i: number) => FIRST + i * BEAT;

const NAME = 168;
const PITCH = 196;
const BASELINE = 960;
const HEADER = { y: 330, size: 92 };
const R = 25;
/** The dark grows out of the light. */
const DARK = 147;

/** Right after the name that's being called. */
const stop = (i: number): Spot => ({
  x: MARGIN + widthOf(NAMES[i]!, NAME) + R + 14,
  y: BASELINE - R,
  r: R,
});

function path(frame: number): Spot {
  const i = Math.min(NAMES.length - 1, Math.floor((frame - FIRST) / BEAT));
  if (i < 0) {
    // Up from below, to the first name.
    return hop(frame, { x: 760, y: SIZE.height + 60, r: R }, stop(0), 3, FIRST, 160);
  }
  const here = stop(i);
  if (i === NAMES.length - 1) return { ...here, r: R * land(frame, at(i)) };
  const spot = hop(frame, here, stop(i + 1), at(i + 1) - 8, at(i + 1), 130);
  return { ...spot, r: R * land(frame, at(i)) };
}

/** 3. Everything it can run, one name a beat. */
export function Runs() {
  return (
    <Page color={PAPER}>
      <Wheel />
    </Page>
  );
}

function Wheel() {
  const frame = useCurrentFrame();
  const shrink = glide(frame, 5, 10);
  // The wheel of names turns one step on each beat.
  const turned = NAMES.reduce((sum, _, i) => sum + (i > 0 ? ease(frame, at(i) - 3, 10) : 0), 0);
  const called = Math.min(NAMES.length - 1, Math.max(0, Math.floor((frame - FIRST) / BEAT)));
  const last = path(DARK);
  const dark = dive(frame, DARK, SCENES.runs - 2 - DARK);
  return (
    <>
      <div style={{ position: "absolute", inset: 0 }}>
        {NAMES.map((name, i) => {
          const away = i - turned;
          if (Math.abs(away) > 3.4) return null;
          const near = Math.max(0, 1 - Math.abs(away));
          return (
            <div
              key={name}
              style={{
                transform: `translateY(${away * PITCH}px)`,
                opacity: mix(near, Math.max(0, 0.16 - Math.abs(away) * 0.035), 1),
              }}
            >
              <Line y={BASELINE} size={NAME} start={9 + i * 2} stagger={0.5} color={INK}>
                {name}
              </Line>
            </div>
          );
        })}
      </div>
      {/* Keeps the names off the header. */}
      <div
        style={{
          position: "absolute",
          inset: "0 0 auto",
          height: 520,
          background: `linear-gradient(${PAPER} 78%, transparent)`,
        }}
      />
      <Line y={mix(shrink, 900, HEADER.y)} size={mix(shrink, 230, HEADER.size)} start={-8}>
        {TITLE}
      </Line>
      <Line x={SIZE.width - MARGIN - widthOf("00", 44)} y={HEADER.y} size={44} start={12}>
        {String(called + 1).padStart(2, "0")}
      </Line>
      <Light path={path} color={WORKING} />
      {dark > 0 && (
        <Light path={() => ({ ...last, r: R * Math.pow(COVER / R, dark) })} color={INK} />
      )}
    </>
  );
}
