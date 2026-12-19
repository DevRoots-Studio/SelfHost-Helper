import { tunnelAtom } from "@app/features/projects/atoms";
import { domainsAtom } from "@app/features/projects/project/domains-panel";
import type { TunnelStatus } from "@selfhost/contracts";
import { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { WORKSPACE, apps, offTunnel } from "../mock/data";
import { SCENES, SHARE } from "../timing";
import { AppStage, WINDOW, answered } from "../ui/app-stage";
import { Canvas, Wash } from "../ui/backdrop";
import { Camera, FlyIn, cameraAt, type Shot } from "../ui/camera";
import { Cursor } from "../ui/cursor";
import { press, settle } from "../ui/motion";
import { workspaceSeeds } from "../ui/seeds";
import { Title } from "../ui/title";
import { Typed } from "../ui/words";

const KEY = `${WORKSPACE}:shop-web` as const;
const started: TunnelStatus = { ...offTunnel, configured: true, kind: "quick" };
const TUNNEL: Record<"off" | "installing" | "starting" | "online", TunnelStatus> = {
  off: offTunnel,
  installing: { ...started, state: "installing" },
  starting: { ...started, state: "starting" },
  online: {
    ...started,
    state: "online",
    publicUrl: "https://sunny-maple-shop.trycloudflare.com",
  },
};

/** "Put it online", in the window. */
const BUTTON = { x: 984, y: 420 };
const SHOTS: Shot[] = [
  { at: 0, x: 640, y: 380, zoom: 1.28 },
  { at: SHARE.click - 30, frames: 28, x: 700, y: 330, zoom: 1.9 },
  { at: SHARE.connecting - 6, frames: 34, x: 575, y: 210, zoom: 2.6 },
];

/** Where the address is in the last frame, for the blue that spreads from it. */
export const shareAddress = (() => {
  const cam = cameraAt(SHOTS, SCENES.share);
  return { x: 960 + (440 - cam.x) * cam.zoom, y: 540 + (215 - cam.y) * cam.zoom };
})();

/** One click, and the app has a public address. */
export function Share() {
  const frame = useCurrentFrame();
  const state =
    frame < SHARE.click + 3
      ? "off"
      : frame < SHARE.connecting
        ? "installing"
        : frame < SHARE.online
          ? "starting"
          : "online";
  const seeds = useMemo(
    () => [
      ...workspaceSeeds(apps),
      answered(tunnelAtom(KEY), TUNNEL[state]),
      answered(domainsAtom(KEY), []),
    ],
    [state],
  );
  const address = settle(frame, SHARE.online, 20);
  return (
    <AbsoluteFill>
      <Canvas />
      <Wash opacity={settle(frame, SHARE.leave, 24)} />
      {frame >= SHARE.window && (
        <Camera shots={SHOTS}>
          <style>
            {`.promo-ui main button[type=submit]{scale:${press(frame, SHARE.click)}}
            .promo-ui a[href*="trycloudflare"].font-mono{transform-origin:0 50%;scale:${1.08 - address * 0.08};opacity:${Math.min(1, address * 2.5)};filter:blur(${(1 - address) * 6}px);color:#2639c9}`}
          </style>
          <FlyIn start={SHARE.window} {...WINDOW}>
            <AppStage path={`/w/${WORKSPACE}/p/shop/tunnel`} seeds={seeds} />
          </FlyIn>
          <Cursor
            stops={[
              { at: SHARE.click - 30, x: 1120, y: 720 },
              { at: SHARE.click - 3, ...BUTTON },
              { at: SHARE.click + 8, ...BUTTON },
              { at: SHARE.click + 32, x: 1100, y: 640 },
            ]}
            clicks={[SHARE.click]}
            size={60}
            travel={26}
          />
        </Camera>
      )}
      <Title until={SHARE.leave}>
        <Typed text="Put it online." keyword="online." start={SHARE.title} perLetter={1.2} />
      </Title>
    </AbsoluteFill>
  );
}
