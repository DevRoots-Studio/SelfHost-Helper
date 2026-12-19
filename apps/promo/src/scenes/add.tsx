import { LaunchStep, ReviewStep } from "@app/features/projects/add-app/add-app-dialog";
import type { DetectionResult, Project } from "@selfhost/contracts";
import { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { WORKSPACE, apps, makeApp } from "../mock/data";
import { ADD } from "../timing";
import { PartStage } from "../ui/app-stage";
import { Canvas, Wash } from "../ui/backdrop";
import { Camera, FlyIn, Stagger, type Shot } from "../ui/camera";
import { Cursor } from "../ui/cursor";
import { press, settle } from "../ui/motion";
import { workspaceSeeds } from "../ui/seeds";
import { Title } from "../ui/title";
import { GitSource, WIZARD, WizardFrame } from "../ui/wizard";
import { Typed } from "../ui/words";

const URL = "https://github.com/sam/shop.git";
const shop = makeApp({
  id: "shop",
  name: "Shop",
  color: "indigo",
  icon: "cart",
  port: 3000,
  startedAgo: 1000,
});

// Word for word what the engine's Node.js detector says about a Next.js app.
const found: DetectionResult = {
  suggestedName: "Shop",
  plan: {
    ...shop.services[0]!.plan!,
    build: [{ command: "pnpm", args: ["run", "build"] }],
    start: { command: "pnpm", args: ["run", "start"] },
  },
  explanation: [
    "This is a Next.js website.",
    "It's installed with pnpm (from pnpm-lock.yaml).",
    "It runs on Node 24 (from package.json engines).",
    "It starts with: pnpm run start",
  ],
  warnings: [],
  alternatives: [],
};

const draft = {
  path: "/home/sam/apps/shop",
  result: found,
  name: "Shop",
  color: "indigo",
  icon: "cart",
  settings: {},
};

const PHASE = ["preparing", "building", "starting", "running"] as const;

function launching(phase: number): Project[] {
  const state = PHASE[phase]!;
  const service = shop.services[0]!;
  return [
    {
      ...shop,
      services: [
        {
          ...service,
          status: state === "running" ? "running" : "starting",
          latestDeployment: { ...service.latestDeployment!, state },
        },
      ],
    },
    ...apps.slice(1),
  ];
}

const SHOTS: Shot[] = [
  { at: 0, x: 448, y: 304, zoom: 1.62 },
  { at: ADD.url - 8, frames: 26, x: 576, y: 245, zoom: 2.45 },
  { at: ADD.review + 2, frames: 30, x: 576, y: 232, zoom: 2.55 },
  { at: ADD.launch - 4, frames: 26, x: 448, y: 262, zoom: 2 },
];

/** Paste a Git address; it works out the app, then launches it. */
export function Add() {
  const frame = useCurrentFrame();
  const typed = URL.slice(0, Math.max(0, Math.floor((frame - ADD.url) * 1.25)));
  const phase = Math.max(0, ADD.phases.filter((at) => frame >= at).length - 1);
  const seeds = useMemo(() => workspaceSeeds(launching(phase)), [phase]);
  const step = frame < ADD.review ? 0 : frame < ADD.launch ? 1 : 3;
  // A new step comes in from the right, as it does in the client.
  const turned = settle(frame, (step === 1 ? ADD.review : ADD.launch) - 5, 22);

  return (
    <AbsoluteFill>
      <Canvas />
      <Wash opacity={settle(frame, ADD.leave, 24)} />
      {frame >= ADD.window && (
        <Camera shots={SHOTS}>
          <style>{`.promo-ui [data-clone]{scale:${press(frame, ADD.click)}}`}</style>
          {step === 1 && (
            <Stagger selector=".promo-ui ul > li" count={4} start={ADD.review + 4} step={5} />
          )}
          <FlyIn start={ADD.window} {...WIZARD}>
            <PartStage seeds={seeds} style={WIZARD}>
              <WizardFrame step={step} launched={phase === 3}>
                <div
                  className="flex min-h-0 flex-1 flex-col"
                  style={
                    step === 0
                      ? undefined
                      : { translate: `${(1 - turned) * 40}px 0`, opacity: turned }
                  }
                >
                  {step === 0 && (
                    <GitSource
                      url={typed}
                      typing={frame < ADD.click}
                      cloning={frame >= ADD.click + 3}
                    />
                  )}
                  {step === 1 && <ReviewStep draft={draft} onBack={() => {}} onNext={() => {}} />}
                  {step === 3 && (
                    <LaunchStep connectionId={WORKSPACE} projectId="shop" onRunning={() => {}} />
                  )}
                </div>
              </WizardFrame>
            </PartStage>
          </FlyIn>
          <Cursor
            stops={[
              { at: ADD.click - 28, x: 800, y: 520 },
              { at: ADD.click - 3, x: 396, y: 400 },
              { at: ADD.click + 10, x: 396, y: 400 },
              { at: ADD.click + 36, x: 760, y: 620 },
            ]}
            clicks={[ADD.click]}
            size={52}
            travel={26}
          />
        </Camera>
      )}
      <Title until={ADD.leave}>
        <Typed text="Paste a link." keyword="link." start={ADD.title} perLetter={1.2} />
      </Title>
    </AbsoluteFill>
  );
}
