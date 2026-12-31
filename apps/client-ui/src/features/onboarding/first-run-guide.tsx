import { useAtomValue } from "@effect/atom-react";
import { ONBOARDING_EXAMPLES, type OnboardingExampleId } from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import {
  ArrowRightIcon,
  CodeIcon,
  ExternalLinkIcon,
  LayoutGridIcon,
  Loader2Icon,
  Settings2Icon,
  SquareTerminalIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Logo } from "../../components/brand/logo";
import { Alert, Button, SwapLabel } from "../../components/ui";
import { daemon } from "../../lib/broker/atoms";
import { cn } from "../../lib/cn";
import { refresh } from "../../lib/state/registry";
import { remote, useRemote } from "../../lib/state/remote";
import { useAction } from "../../lib/state/use-action";
import { logTailAtom, projectAtom, projectsAtom } from "../projects/atoms";
import { useMe } from "../workspace/use-me";

export const onboardingAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).onboarding.get(), {
    label: `onboarding:${connectionId}`,
  }),
);

type Step = "welcome" | "pick" | "launching" | "live" | "tour";

/** Whether this person still has the guide to do here. */
export function useNeedsGuide(connectionId: string): boolean {
  const { can } = useMe(connectionId);
  const state = useRemote(onboardingAtom(connectionId));
  return !state.done && can("PROJECT_CREATE");
}

/**
 * The first-run guide (15-onboarding-ux): before using the workspace on their own, each person who
 * can add apps hosts one of the examples, sees it live, and learns the app's tabs. It can't be
 * closed until it's done, and picks up where it was left.
 */
export function FirstRunGuide({ connectionId }: { connectionId: string }) {
  const state = useRemote(onboardingAtom(connectionId));
  if (!useNeedsGuide(connectionId)) return null;
  return <Guide connectionId={connectionId} startedProject={state.projectId} />;
}

function Guide({
  connectionId,
  startedProject,
}: {
  connectionId: string;
  startedProject: string | null;
}) {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>(startedProject ? "launching" : "welcome");
  const [projectId, setProjectId] = useState<string | null>(startedProject);
  const [example, setExample] = useState<OnboardingExampleId>("node/web-server");

  const start = useAction(async () => {
    const state = await (await daemon(connectionId)).onboarding.start({ example });
    refresh(projectsAtom(connectionId));
    setProjectId(state.projectId);
    setStep("launching");
  });
  const finish = useAction(async () => {
    await (await daemon(connectionId)).onboarding.complete();
    // Go first: refreshing the state closes the guide, which would end this action.
    if (projectId) {
      await navigate({ to: "/w/$connectionId/p/$projectId", params: { connectionId, projectId } });
    }
    refresh(onboardingAtom(connectionId));
  });

  const steps: Step[] = ["welcome", "pick", "launching", "live", "tour"];
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-run-title"
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-background"
    >
      <div className="app-drag h-(--titlebar-height) shrink-0" />
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-8 px-6 pb-16">
        <div className="flex items-center justify-between">
          <Logo className="size-8 text-foreground" />
          <ol aria-label="Steps" className="flex items-center gap-1.5">
            {steps.map((s, i) => (
              <li
                key={s}
                aria-current={s === step ? "step" : undefined}
                className={cn(
                  "h-1.5 rounded-full transition-[width,background-color] duration-300",
                  s === step
                    ? "w-6 bg-primary"
                    : i < steps.indexOf(step)
                      ? "w-1.5 bg-primary/50"
                      : "w-1.5 bg-border",
                )}
              >
                <span className="sr-only">{`Step ${i + 1} of ${steps.length}`}</span>
              </li>
            ))}
          </ol>
        </div>
        <div
          key={step}
          className="flex flex-col gap-6 animate-step-in motion-reduce:[--step-from:0px] [--step-from:12px]"
        >
          {step === "welcome" && (
            <Body
              title="Let's host your first app"
              text="In a couple of minutes you'll have an app running on this computer, open in your browser, and you'll know your way around. Then it's all yours."
            >
              <Button size="lg" className="self-start" onClick={() => setStep("pick")}>
                Let's go
                <ArrowRightIcon />
              </Button>
            </Body>
          )}
          {step === "pick" && (
            <Body
              title="Pick an app to host"
              text="These are small example apps. SelfHost Helper gets the files, works out how to run them, and downloads what they need."
            >
              <div role="radiogroup" aria-label="Example app" className="grid gap-2 sm:grid-cols-2">
                {ONBOARDING_EXAMPLES.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    role="radio"
                    aria-checked={example === e.id}
                    onClick={() => setExample(e.id)}
                    className={cn(
                      "flex flex-col items-start gap-1 rounded-xl border border-border px-4 py-3 text-start outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring",
                      example === e.id && "border-primary bg-primary/6 ring-1 ring-primary",
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-medium">{e.title}</span>
                      <span className="text-xs text-muted-foreground">{e.language}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">{e.description}</span>
                  </button>
                ))}
              </div>
              {start.error && <Alert tone="error">{start.error}</Alert>}
              <Button
                size="lg"
                className="self-start"
                disabled={start.pending}
                onClick={() => void start.run()}
              >
                {start.pending && <Loader2Icon className="animate-spin" />}
                <SwapLabel
                  show={start.pending ? "Getting the examples…" : "Host it"}
                  all={["Host it", "Getting the examples…"]}
                />
              </Button>
            </Body>
          )}
          {step === "launching" && projectId && (
            <Launching
              connectionId={connectionId}
              projectId={projectId}
              onLive={() => setStep("live")}
              onRetry={() => {
                setProjectId(null);
                setStep("pick");
              }}
            />
          )}
          {step === "live" && projectId && (
            <Live
              connectionId={connectionId}
              projectId={projectId}
              onNext={() => setStep("tour")}
            />
          )}
          {step === "tour" && (
            <Body
              title="Your way around"
              text="Every app has the same tabs. You'll find them at the top of its page."
            >
              <ul className="grid gap-2 sm:grid-cols-2">
                <Tab
                  icon={<LayoutGridIcon />}
                  name="Overview"
                  text="Whether it's running, what it uses, notes."
                />
                <Tab
                  icon={<SquareTerminalIcon />}
                  name="Console"
                  text="What it prints, and a prompt in its folder."
                />
                <Tab icon={<CodeIcon />} name="Code" text="Its files: edit them right here." />
                <Tab
                  icon={<Settings2Icon />}
                  name="Settings"
                  text="Its commands, settings and secrets."
                />
              </ul>
              <p className="text-sm text-muted-foreground">
                Add your own apps with <strong className="text-foreground">New app</strong> in the
                sidebar: a folder, a Git address, or a database.
              </p>
              {finish.error && <Alert tone="error">{finish.error}</Alert>}
              <Button
                size="lg"
                className="self-start"
                disabled={finish.pending}
                onClick={() => void finish.run()}
              >
                Take me to my app
                <ArrowRightIcon />
              </Button>
            </Body>
          )}
        </div>
      </div>
    </div>
  );
}

function Body({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 id="first-run-title" className="font-heading text-3xl leading-tight text-balance">
          {title}
        </h1>
        <p className="text-sm leading-relaxed text-pretty text-muted-foreground">{text}</p>
      </div>
      {children}
    </>
  );
}

function Tab({ icon, name, text }: { icon: ReactNode; name: string; text: string }) {
  return (
    <li className="flex items-start gap-3 rounded-xl border border-border px-4 py-3 [&_svg]:size-4 [&_svg]:text-primary">
      <span className="mt-0.5">{icon}</span>
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-medium">{name}</span>
        <span className="text-xs text-muted-foreground">{text}</span>
      </span>
    </li>
  );
}

/** The example being set up and started, with its output, until it runs (or fails). */
function Launching({
  connectionId,
  projectId,
  onLive,
  onRetry,
}: {
  connectionId: string;
  projectId: string;
  onLive(): void;
  onRetry(): void;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const service = project?.services[0];
  const { lines } = useAtomValue(logTailAtom(`${connectionId}:${service?.id ?? "none"}`));
  const deployment = service?.latestDeployment;
  const failed = deployment?.state === "failed" || deployment?.state === "crashed";
  // Live once the deployment is: that waits until the app answers on its port, while the
  // process alone is "running" from the moment it starts.
  const running = deployment?.state === "running" && service?.status === "running";
  return (
    <Body
      title={failed ? "It didn't start" : running ? "It's running" : "Setting it up…"}
      text={
        failed
          ? (deployment?.error ?? "Something went wrong while starting it.")
          : "Getting what it needs and starting it. The first time takes a little longer."
      }
    >
      <pre className="h-56 overflow-y-auto rounded-xl bg-neutral-950 px-4 py-3 font-mono text-xs leading-5 text-neutral-300">
        {lines
          .slice(-40)
          .map((l) => l.text)
          .join("\n") || "Waiting for output…"}
      </pre>
      {failed ? (
        <Button size="lg" variant="outline" className="self-start" onClick={onRetry}>
          Try another example
        </Button>
      ) : (
        <Button size="lg" className="self-start" disabled={!running} onClick={onLive}>
          {!running && <Loader2Icon className="animate-spin" />}
          <SwapLabel show={running ? "See it" : "Starting…"} all={["See it", "Starting…"]} />
        </Button>
      )}
    </Body>
  );
}

function Live({
  connectionId,
  projectId,
  onNext,
}: {
  connectionId: string;
  projectId: string;
  onNext(): void;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const url = project?.services[0]?.url;
  const [opened, setOpened] = useState(false);
  return (
    <Body
      title="It's live 🎉"
      text="Your app is running on this computer, and it keeps running even when this window is closed. Open it to see it."
    >
      {url && (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          onClick={() => setOpened(true)}
          className="flex items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/6 px-4 py-3 font-mono text-sm outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring"
        >
          {url.replace(/^https?:\/\//, "")}
          <ExternalLinkIcon className="size-4 text-primary" />
        </a>
      )}
      <Button
        size="lg"
        variant={opened ? "default" : "outline"}
        className="self-start"
        onClick={onNext}
      >
        Next
        <ArrowRightIcon />
      </Button>
    </Body>
  );
}
