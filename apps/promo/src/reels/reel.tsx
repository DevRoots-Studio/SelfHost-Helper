import { Audio } from "@remotion/media";
import type { ComponentType } from "react";
import { AbsoluteFill, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { CUES, HITS, MASTER, MUSIC } from "./cues";
import { End } from "./scenes/end";
import { Hook } from "./scenes/hook";
import { Multiply } from "./scenes/multiply";
import { Runs } from "./scenes/runs";
import { Statement } from "./scenes/statement";
import { WallScene } from "./scenes/wall";
import { Window } from "./scenes/window";
import { Work } from "./scenes/work";
import { SCENES, STARTS, TOTAL, type SceneName } from "./timing";

const PARTS: Record<SceneName, ComponentType> = {
  hook: Hook,
  statement: Statement,
  runs: Runs,
  window: Window,
  work: Work,
  multiply: Multiply,
  wall: WallScene,
  end: End,
};
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

function Music() {
  const frame = useCurrentFrame();
  const { src, volume, fadeIn, fadeOut, duck, dip } = MUSIC;
  const start = interpolate(frame, [0, fadeIn.frames], [fadeIn.from, 1], clamp);
  const end = interpolate(frame, [TOTAL - fadeOut, TOTAL - 1], [1, 0], clamp);
  const back = interpolate(
    frame,
    [duck.at - 4, duck.at, duck.at + duck.frames - 4, duck.at + duck.frames + 4],
    [1, 1 - duck.by, 1 - duck.by, 1],
    clamp,
  );
  const under = HITS.reduce(
    (k, at) =>
      k *
      interpolate(
        frame,
        [at - 2, at, at + dip.frames, at + dip.frames + dip.back],
        [1, 1 - dip.by, 1 - dip.by, 1],
        clamp,
      ),
    1,
  );
  return (
    <Audio
      name="Music"
      src={staticFile(src)}
      durationInFrames={TOTAL}
      volume={volume * MASTER * start * end * back * under}
    />
  );
}

/** The 30-second vertical video. Scenes cut only where one colour fills the screen. */
export function Reel() {
  return (
    <AbsoluteFill>
      {(Object.keys(SCENES) as SceneName[]).map((name) => {
        const Part = PARTS[name];
        return (
          <Sequence key={name} name={name} from={STARTS[name]} durationInFrames={SCENES[name]}>
            <Part />
          </Sequence>
        );
      })}
      <Music />
      {CUES.map(({ name, from, sfx, volume }) => (
        <Sequence
          key={`${from}-${sfx}`}
          name={`${sfx}: ${name}`}
          from={from}
          durationInFrames={Math.min(30, TOTAL - from)}
          layout="none"
        >
          <Audio src={staticFile(`audio/sfx/${sfx}.mp3`)} volume={volume * MASTER} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
