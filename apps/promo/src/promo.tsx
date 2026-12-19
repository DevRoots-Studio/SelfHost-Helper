import { linearTiming, TransitionSeries, type TransitionPresentation } from "@remotion/transitions";
import { Fragment, type ComponentType } from "react";
import { Add } from "./scenes/add";
import { Hook } from "./scenes/hook";
import { Outro } from "./scenes/outro";
import { Problem } from "./scenes/problem";
import { Recover } from "./scenes/recover";
import { Reveal, revealClick } from "./scenes/reveal";
import { Share, shareAddress } from "./scenes/share";
import type { Track } from "./cues";
import { Sound } from "./sound";
import { SCENES, TRANSITION } from "./timing";
import { Canvas } from "./ui/backdrop";
import { bloom, dive } from "./ui/transitions";

type Scene = keyof typeof SCENES;

/** In order, with how each one arrives. */
const ORDER: readonly {
  scene: Scene;
  component: ComponentType;
  // Each presentation has its own props; the series takes any.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  by?: TransitionPresentation<any>;
}[] = [
  { scene: "hook", component: Hook },
  { scene: "problem", component: Problem, by: dive() },
  { scene: "reveal", component: Reveal, by: bloom(960, 540) },
  { scene: "add", component: Add, by: bloom(revealClick.x, revealClick.y) },
  { scene: "recover", component: Recover, by: dive(700, 420) },
  { scene: "share", component: Share, by: dive() },
  { scene: "outro", component: Outro, by: bloom(shareAddress.x, shareAddress.y) },
];

export function Promo({ track }: { track: Track }) {
  return (
    <>
      {/* Shows around a scene that's still arriving. */}
      <Canvas />
      <TransitionSeries>
        {ORDER.map(({ scene, component: Component, by }) => (
          <Fragment key={scene}>
            {by && (
              <TransitionSeries.Transition
                presentation={by}
                timing={linearTiming({ durationInFrames: TRANSITION })}
              />
            )}
            <TransitionSeries.Sequence name={scene} durationInFrames={SCENES[scene]}>
              <Component />
            </TransitionSeries.Sequence>
          </Fragment>
        ))}
      </TransitionSeries>
      <Sound track={track} />
    </>
  );
}
