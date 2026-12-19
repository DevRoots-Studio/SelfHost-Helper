import { deploymentsAtom, logTailAtom, statsAtom } from "@app/features/projects/atoms";
import type { Project } from "@selfhost/contracts";
import { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { WORKSPACE, apps, makeStats } from "../mock/data";
import { NOW } from "../mock/environment";
import { RECOVER } from "../timing";
import { AppStage, WINDOW, answered, holds, type Seed } from "../ui/app-stage";
import { Canvas, Wash } from "../ui/backdrop";
import { Camera, FlyIn, type Shot } from "../ui/camera";
import { settle } from "../ui/motion";
import { workspaceSeeds } from "../ui/seeds";
import { Title } from "../ui/title";
import { Typed } from "../ui/words";

const KEY = `${WORKSPACE}:shop-web` as const;
/** Tall enough for the console under the charts. */
const SIZE = { ...WINDOW, height: 980 };
const HOUR = 3_600_000;

type Line = { at: number; stream: "stdout" | "stderr" | "system"; text: string };

/** What the app and the engine print, and the frame each line appears on. */
const LINES: readonly Line[] = [
  { at: 0, stream: "stdout", text: "GET / 200 in 12ms" },
  { at: 0, stream: "stdout", text: "GET /products 200 in 31ms" },
  { at: 50, stream: "stdout", text: "GET /products/7 200 in 18ms" },
  { at: 60, stream: "stdout", text: "POST /cart 200 in 24ms" },
  { at: 68, stream: "stdout", text: "GET /checkout 200 in 29ms" },
  { at: RECOVER.crash, stream: "stderr", text: "Error: Connection terminated unexpectedly" },
  { at: RECOVER.restarting, stream: "system", text: "Restarting in 1s" },
  { at: RECOVER.restarted, stream: "system", text: "Started (pid 48307)" },
  { at: RECOVER.restarted + 12, stream: "stdout", text: "Ready in 412ms" },
  { at: RECOVER.restarted + 22, stream: "stdout", text: "GET /checkout 200 in 27ms" },
];

function seedsAt(frame: number): Seed[] {
  const down = frame >= RECOVER.crash && frame < RECOVER.restarted;
  const back = frame >= RECOVER.restarted;
  const [shop, ...others] = apps as [Project, ...Project[]];
  const service = shop.services[0]!;
  const status = down ? "starting" : "running";
  const latest = service.latestDeployment!;
  const projects: Project[] = [{ ...shop, services: [{ ...service, status }] }, ...others];
  return [
    ...workspaceSeeds(projects),
    answered(
      statsAtom(KEY),
      makeStats({
        tick: frame / 5,
        uptimeMs: back ? 1000 + (frame - RECOVER.restarted) * 34 : 49 * HOUR + (frame / 30) * 1000,
        restarts: frame >= RECOVER.restarting ? 1 : 0,
        live: !down,
      }),
    ),
    answered(deploymentsAtom(KEY), [latest]),
    holds(logTailAtom(KEY), {
      lines: LINES.filter((line) => line.at <= frame).map(({ at, stream, text }) => ({
        ts: NOW - 6000 + at * 34,
        stream,
        text,
      })),
      error: null,
    } as never),
  ];
}

const SHOTS: Shot[] = [
  { at: 0, x: 640, y: 420, zoom: 1.3 },
  { at: RECOVER.crash - 16, frames: 24, x: 590, y: 715, zoom: 2.35 },
  { at: RECOVER.up, frames: 24, x: 590, y: 322, zoom: 1.66 },
];

/** The app falls over, and comes back on its own. */
export function Recover() {
  const frame = useCurrentFrame();
  const seeds = useMemo(() => seedsAt(frame), [frame]);
  return (
    <AbsoluteFill>
      <Canvas />
      <Wash opacity={settle(frame, RECOVER.leave, 24)} />
      {frame >= RECOVER.window && (
        <Camera shots={SHOTS}>
          <FlyIn start={RECOVER.window} {...SIZE}>
            <AppStage path={`/w/${WORKSPACE}/p/shop`} seeds={seeds} style={SIZE} />
          </FlyIn>
        </Camera>
      )}
      <Title until={RECOVER.leave}>
        <Typed
          text="Crashes? It restarts."
          keyword="restarts."
          start={RECOVER.title}
          perLetter={1}
        />
      </Title>
    </AbsoluteFill>
  );
}
