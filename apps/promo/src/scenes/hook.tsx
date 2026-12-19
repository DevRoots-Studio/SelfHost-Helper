import { AbsoluteFill, useCurrentFrame } from "remotion";
import { HOOK, SCENES } from "../timing";
import { Canvas } from "../ui/backdrop";
import { glide, mix } from "../ui/motion";
import { Card, Rising, Typed } from "../ui/words";

/** "You built an app." typed close up, the camera pulling back; then "Now host it." */
export function Hook() {
  const frame = useCurrentFrame();
  const back = glide(frame, 0, 34);
  const drift = frame / SCENES.hook;
  return (
    <AbsoluteFill>
      <Canvas />
      {frame < HOOK.swap ? (
        <Card style={{ scale: mix(back, 1.7, 1) + drift * 0.04 }}>
          <Typed
            text="You built an app."
            keyword="app."
            start={HOOK.type}
            perLetter={HOOK.perLetter}
          />
        </Card>
      ) : (
        <Card style={{ scale: 1 + drift * 0.06 }}>
          <Rising words={["Now", "host", "it."]} keywords={["host", "it."]} start={HOOK.swap} />
        </Card>
      )}
    </AbsoluteFill>
  );
}
