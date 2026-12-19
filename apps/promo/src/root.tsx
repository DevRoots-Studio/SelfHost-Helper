import { Composition, Folder } from "remotion";
import { TRACKS } from "./cues";
import { Promo } from "./promo";
import { Reel } from "./reels/reel";
import { End } from "./reels/scenes/end";
import { Hook as ReelsHook } from "./reels/scenes/hook";
import { Multiply } from "./reels/scenes/multiply";
import { Runs } from "./reels/scenes/runs";
import { Statement } from "./reels/scenes/statement";
import { WallScene } from "./reels/scenes/wall";
import { Window } from "./reels/scenes/window";
import { Work } from "./reels/scenes/work";
import { SCREENS, Screen, type ScreenName } from "./reels/screens";
import { Add } from "./scenes/add";
import { Hook } from "./scenes/hook";
import { Outro } from "./scenes/outro";
import { Problem } from "./scenes/problem";
import { Recover } from "./scenes/recover";
import { Reveal } from "./scenes/reveal";
import { Share } from "./scenes/share";
import { SCENES as REELS, SIZE as REELS_SIZE, TOTAL as REELS_TOTAL } from "./reels/timing";
import { FPS, SCENES, TOTAL } from "./timing";
import { WINDOW } from "./ui/app-stage";

const size = { width: 1920, height: 1080, fps: FPS } as const;
const tall = { ...REELS_SIZE, fps: FPS };

export const Root = () => (
  <>
    <Folder name="Promo">
      {TRACKS.map((track) => (
        <Composition
          key={track}
          id={`Promo-${track}`}
          component={Promo}
          defaultProps={{ track }}
          durationInFrames={TOTAL}
          {...size}
        />
      ))}
    </Folder>
    <Folder name="Scenes">
      <Composition id="Hook" component={Hook} durationInFrames={SCENES.hook} {...size} />
      <Composition id="Problem" component={Problem} durationInFrames={SCENES.problem} {...size} />
      <Composition id="Reveal" component={Reveal} durationInFrames={SCENES.reveal} {...size} />
      <Composition id="Add" component={Add} durationInFrames={SCENES.add} {...size} />
      <Composition id="Recover" component={Recover} durationInFrames={SCENES.recover} {...size} />
      <Composition id="Share" component={Share} durationInFrames={SCENES.share} {...size} />
      <Composition id="Outro" component={Outro} durationInFrames={SCENES.outro} {...size} />
    </Folder>
    <Composition id="Reel" component={Reel} durationInFrames={REELS_TOTAL} {...tall} />
    <Folder name="Reels-scenes">
      <Composition id="Reels-Hook" component={ReelsHook} durationInFrames={REELS.hook} {...tall} />
      <Composition
        id="Reels-Statement"
        component={Statement}
        durationInFrames={REELS.statement}
        {...tall}
      />
      <Composition id="Reels-Runs" component={Runs} durationInFrames={REELS.runs} {...tall} />
      <Composition id="Reels-Window" component={Window} durationInFrames={REELS.window} {...tall} />
      <Composition id="Reels-Work" component={Work} durationInFrames={REELS.work} {...tall} />
      <Composition
        id="Reels-Multiply"
        component={Multiply}
        durationInFrames={REELS.multiply}
        {...tall}
      />
      <Composition id="Reels-Wall" component={WallScene} durationInFrames={REELS.wall} {...tall} />
      <Composition id="Reels-End" component={End} durationInFrames={REELS.end} {...tall} />
    </Folder>
    <Folder name="Reels-screens">
      {(Object.keys(SCREENS) as ScreenName[]).map((name) => (
        <Composition
          key={name}
          id={`Screen-${name}`}
          component={Screen}
          defaultProps={{ name }}
          durationInFrames={1}
          fps={FPS}
          {...WINDOW}
        />
      ))}
    </Folder>
  </>
);
