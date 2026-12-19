import { useCurrentFrame } from "remotion";
import { Card } from "../card";
import {
  COLUMN,
  INK,
  Light,
  Line,
  MARGIN,
  Page,
  WORKING,
  ease,
  fit,
  glide,
  land,
  mix,
  rush,
  widthOf,
  type Spot,
} from "../kit";
import type { ScreenName } from "../screens";
import { BEAT } from "../timing";
import { firstStop } from "./work";

const SHOWN: readonly ScreenName[] = ["home", "console", "code", "git", "overview"];
const LABELS = ["Home", "Console", "Code", "Git", "Overview"];
const ENTER = 26;
/** The row moves on one screen on each of four beats. */
const STEPS = [3, 4, 5, 6].map((beat) => beat * BEAT);
const GROW = 94;
const LEAVE = 162;

const WIDTH = 880;
const GAP = 56;
const TURN = -14;
const ROW = { x: 560, y: 930 };
/** Where the last one ends up: its charts fill the width. */
const GROWN = { x: 657, y: 1115, width: 2056 };

const TOP = "Everything in";
const BOTTOM = "one window";
const R = 24;

function title(frame: number) {
  const t = glide(frame, 16, 14);
  const big = fit(TOP, COLUMN);
  return {
    size: mix(t, big, 84),
    top: mix(t, 840, 300),
    bottom: mix(t, 1000, 394),
  };
}

function path(frame: number): Spot {
  const { size, bottom } = title(frame);
  const r = mix(glide(frame, 16, 14), R, 14);
  const header = { x: MARGIN + widthOf(BOTTOM, size) + r + size * 0.08, y: bottom - r, r };
  const t = rush(frame, LEAVE + 4, 13);
  const to = firstStop();
  return {
    x: mix(t, header.x, to.x),
    y: mix(t, header.y, to.y),
    r: mix(t, r, to.r) * land(frame, 12),
  };
}

/** 4. The client's own screens step past, then one grows to be read. */
export function Window() {
  return (
    <Page color={INK}>
      <Screens />
    </Page>
  );
}

function Screens() {
  const frame = useCurrentFrame();
  const { size, top, bottom } = title(frame);
  const row = (f: number) =>
    STEPS.reduce((sum, at) => sum + ease(f, at - 6, 9), ease(f, ENTER, 12) * 2 - 2);
  const speed = (row(frame) - row(frame - 1)) * (WIDTH + GAP);
  const grow = glide(frame, GROW, 18);
  const out = rush(frame, LEAVE, 14);
  const end = firstStop();
  const turn = (TURN * Math.PI) / 180;
  const current = STEPS.filter((at) => frame >= at - 2).length;
  return (
    <>
      {SHOWN.map((screen, i) => {
        const along = (i - row(frame)) * (WIDTH + GAP);
        const x = ROW.x + Math.cos(turn) * along;
        const y = ROW.y + Math.sin(turn) * along;
        if (i < SHOWN.length - 1) {
          if (Math.abs(along) > 1700 || grow === 1) return null;
          return (
            <Card
              key={screen}
              screen={screen}
              x={x - grow * 900}
              y={y + grow * 220}
              width={WIDTH}
              turn={TURN}
              smear={speed / 9}
            />
          );
        }
        if (along > 1700 || out === 1) return null;
        // Still moving while it's read: slowly up and closer.
        const drift = Math.max(0, frame - GROW) * grow;
        return (
          <Card
            key={screen}
            screen={screen}
            x={mix(out, mix(grow, x, GROWN.x), end.x)}
            y={mix(out, mix(grow, y, GROWN.y) - drift * 1.1, end.y)}
            width={mix(out, mix(grow, WIDTH, GROWN.width) * (1 + drift * 0.0004), 20)}
            turn={TURN * (1 - grow)}
            radius={mix(out, mix(grow, 26, 44), 10)}
            smear={speed / 9}
          />
        );
      })}
      {LABELS.slice(0, -1).map(
        (label, i) =>
          i === current &&
          frame >= ENTER + 8 &&
          frame < GROW && (
            <Line
              key={label}
              y={1420}
              size={64}
              start={i === 0 ? ENTER + 8 : STEPS[i - 1]! - 2}
              stagger={0.5}
            >
              {label}
            </Line>
          ),
      )}
      <Line y={top} size={size} start={-2} leave={LEAVE - 4} stagger={0.6}>
        {TOP}
      </Line>
      <Line y={bottom} size={size} start={3} leave={LEAVE - 2} stagger={0.6}>
        {BOTTOM}
      </Line>
      {frame >= 8 && <Light path={path} color={WORKING} />}
    </>
  );
}
