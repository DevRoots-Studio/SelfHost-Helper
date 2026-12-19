import { AbsoluteFill, useCurrentFrame } from "remotion";
import { WORKSPACE, apps } from "../mock/data";
import { REVEAL } from "../timing";
import { IconTile } from "../ui/app-icon-tile";
import { AppStage, WINDOW } from "../ui/app-stage";
import { Wash } from "../ui/backdrop";
import { Camera, FlyIn, Stagger, cameraAt, type Shot } from "../ui/camera";
import { Cursor } from "../ui/cursor";
import { leave, mix, press, settle } from "../ui/motion";
import { workspaceSeeds } from "../ui/seeds";
import { Rising, WORDS } from "../ui/words";

const seeds = workspaceSeeds(apps);

/** The "New app" button, in the window. */
const NEW_APP = { x: 1198, y: 102 };
const SHOTS: Shot[] = [
  { at: 0, x: 640, y: 380, zoom: 1.28 },
  { at: REVEAL.click - 24, frames: 26, x: 1010, y: 200, zoom: 2.2 },
];

/** Where the click lands in the frame, for the bloom that follows it. */
export const revealClick = (() => {
  const cam = cameraAt(SHOTS, REVEAL.click);
  return { x: 960 + (NEW_APP.x - cam.x) * cam.zoom, y: 540 + (NEW_APP.y - cam.y) * cam.zoom };
})();

/** The logo and name, then the real Home screen with its apps arriving. */
export function Reveal() {
  const frame = useCurrentFrame();
  const logo = settle(frame, REVEAL.logo, 22);
  const away = leave(frame, REVEAL.leave, 7);
  return (
    <AbsoluteFill>
      <Wash />
      {frame >= REVEAL.window && (
        <Camera shots={SHOTS}>
          <Stagger selector=".promo-ui main ul > li" count={apps.length} start={REVEAL.rows} />
          <Stagger
            selector=".promo-ui aside a"
            count={apps.length}
            offset={1}
            start={REVEAL.rows - 4}
            step={2}
          />
          <style>{`.promo-ui main button{scale:${press(frame, REVEAL.click)}}`}</style>
          <FlyIn start={REVEAL.window} {...WINDOW}>
            <AppStage path={`/w/${WORKSPACE}`} seeds={seeds} />
          </FlyIn>
          <Cursor
            stops={[
              { at: REVEAL.click - 30, x: 1180, y: 900 },
              { at: REVEAL.click - 3, x: NEW_APP.x + 22, y: NEW_APP.y + 9 },
            ]}
            clicks={[REVEAL.click]}
            size={60}
            travel={27}
          />
        </Camera>
      )}
      {away < 1 && (
        <AbsoluteFill
          className="items-center justify-center"
          style={{
            scale: 1 + frame * 0.0008 + away * 1.2,
            opacity: 1 - away,
            filter: away > 0 ? `blur(${away * 16}px)` : undefined,
          }}
        >
          <div className="flex items-center" style={{ gap: 56 }}>
            <div
              style={{
                scale: mix(logo, 2.2, 1),
                opacity: Math.min(1, logo * 3),
                filter: logo < 0.99 ? `blur(${(1 - logo) * 16}px)` : undefined,
              }}
            >
              <IconTile size={230} />
            </div>
            <div style={{ ...WORDS, fontSize: 138 }}>
              <div style={{ fontSize: 84, marginBottom: 2 }}>
                <Rising words={["Meet"]} start={REVEAL.name} />
              </div>
              <Rising
                words={["SelfHost", "Helper"]}
                keywords={["SelfHost", "Helper"]}
                start={REVEAL.name + 4}
              />
            </div>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
}
