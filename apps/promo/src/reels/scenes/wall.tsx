import { useCurrentFrame } from "remotion";
import {
  INK,
  Light,
  Line,
  MARGIN,
  Page,
  RUNNING,
  ease,
  hop,
  land,
  mix,
  rush,
  widthOf,
  type Spot,
} from "../kit";
import { BEAT, SIZE } from "../timing";
import { Wall } from "../wall";
import { logoLight } from "./end";

const TEXT = 132;
const EDGE = 1120;
const FIRST = 1300;
const SECOND = 1450;
const R = 22;
const LAND = BEAT * 2;
const LEAVE = 46;

function path(frame: number): Spot {
  const stop = { x: MARGIN + widthOf("Your computer", TEXT) + R + 10, y: SECOND - R, r: R };
  if (frame <= LAND) {
    return hop(frame, { x: SIZE.width + 80, y: 1180, r: R }, stop, LAND - 12, LAND, 60);
  }
  const t = rush(frame, LEAVE, 14);
  const to = logoLight();
  return {
    x: mix(t, stop.x, to.x),
    y: mix(t, stop.y, to.y),
    r: mix(t, R, to.r) * land(frame, LAND),
  };
}

/** 7. All of it, and it's yours. */
export function WallScene() {
  return (
    <Page color={INK}>
      <Yours />
    </Page>
  );
}

function Yours() {
  const frame = useCurrentFrame();
  const edge = mix(rush(frame, LEAVE, 13), mix(ease(frame, 0, 16), SIZE.height, EDGE), 0);
  return (
    <>
      <Wall frame={frame} />
      <div style={{ position: "absolute", inset: `${edge}px 0 0`, backgroundColor: INK }} />
      <Line y={FIRST} size={TEXT} start={4} leave={LEAVE - 2} stagger={0.6}>
        Your apps.
      </Line>
      <Line y={SECOND} size={TEXT} start={BEAT + 2} leave={LEAVE - 1} stagger={0.6}>
        Your computer
      </Line>
      <Light path={path} color={RUNNING} />
    </>
  );
}
