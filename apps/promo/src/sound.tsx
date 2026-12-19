import { Audio } from "@remotion/media";
import { interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { CUES, LEAD, MASTER, MUSIC, type Track } from "./cues";
import { FPS, TOTAL } from "./timing";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

function Music({ track }: { track: Track }) {
  const frame = useCurrentFrame();
  const { fadeIn, fadeOut, duck } = MUSIC;
  const start = interpolate(frame, [0, fadeIn.frames], [fadeIn.from, 1], clamp);
  const end = interpolate(frame, [TOTAL - fadeOut, TOTAL - 1], [1, 0], clamp);
  const dip = interpolate(
    frame,
    [duck.at - 4, duck.at, duck.at + duck.frames - 4, duck.at + duck.frames + 4],
    [1, 1 - duck.by, 1 - duck.by, 1],
    clamp,
  );
  return (
    <Audio
      name={`Music: ${track}`}
      src={staticFile(`audio/music/${track}.mp3`)}
      durationInFrames={TOTAL}
      volume={MUSIC.volume * MASTER[track] * start * end * dip}
    />
  );
}

/** The music and every cue, each in its own sequence; all of it is set in cues.ts. */
export function Sound({ track }: { track: Track }) {
  return (
    <>
      <Music track={track} />
      {CUES.map(({ name, at, sfx, volume }) => (
        <Sequence
          key={at}
          name={`${sfx}: ${name}`}
          from={at - (LEAD[sfx] ?? 0)}
          durationInFrames={FPS}
          layout="none"
        >
          <Audio src={staticFile(`audio/sfx/${sfx}.mp3`)} volume={volume * MASTER[track]} />
        </Sequence>
      ))}
    </>
  );
}
