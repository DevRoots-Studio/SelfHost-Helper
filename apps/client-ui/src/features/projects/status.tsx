import type { DeploymentState, Service } from "@selfhost/contracts";
import { cn } from "../../lib/cn";

export type Tone = "green" | "amber" | "red" | "gray" | "blue";

const DOT: Record<Tone, string> = {
  green: "bg-success shadow-[0_0_0_3px] shadow-success/16",
  amber: "bg-warning",
  red: "bg-destructive",
  gray: "bg-muted-foreground/40",
  blue: "bg-primary animate-pulse",
};

const DEPLOYMENT: Record<DeploymentState, { text: string; tone: Tone }> = {
  queued: { text: "Waiting to start", tone: "blue" },
  preparing: { text: "Getting ready", tone: "blue" },
  building: { text: "Installing and building", tone: "blue" },
  starting: { text: "Starting", tone: "blue" },
  running: { text: "Running", tone: "green" },
  failed: { text: "Couldn't start", tone: "red" },
  stopping: { text: "Stopping", tone: "blue" },
  stopped: { text: "Stopped", tone: "gray" },
  crashed: { text: "Crashed", tone: "red" },
  superseded: { text: "Replaced by a newer version", tone: "gray" },
};

const SHOWN_FROM_DEPLOYMENT: readonly DeploymentState[] = [
  "queued",
  "preparing",
  "building",
  "starting",
  "failed",
];

/** One plain-language status for a service: a deployment in progress wins over the process state. */
export function serviceStatus(service: Service | undefined): { text: string; tone: Tone } {
  if (!service) return { text: "Nothing to run", tone: "gray" };
  const d = service.latestDeployment;
  if (d && SHOWN_FROM_DEPLOYMENT.includes(d.state)) return DEPLOYMENT[d.state];
  switch (service.status) {
    case "running":
      return { text: "Running", tone: "green" };
    case "crashed":
      return { text: "Crashed", tone: "red" };
    case "starting":
      return { text: "Starting", tone: "blue" };
    case "stopping":
      return { text: "Stopping", tone: "blue" };
    case "degraded":
      return { text: "Having trouble", tone: "amber" };
    case "unknown":
      return { text: "Status unknown", tone: "amber" };
    default:
      return d
        ? DEPLOYMENT[d.state === "running" ? "stopped" : d.state]
        : { text: "Not started yet", tone: "gray" };
  }
}

export const deploymentLabel = (state: DeploymentState) => DEPLOYMENT[state];

export function StatusDot({ tone, className }: { tone: Tone; className?: string }) {
  return <span className={cn("inline-block size-2 shrink-0 rounded-full", DOT[tone], className)} />;
}

export function ServiceStatus({ service }: { service: Service | undefined }) {
  const status = serviceStatus(service);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <StatusDot tone={status.tone} />
      {status.text}
    </span>
  );
}

const PILL: Record<Tone, string> = {
  green: "border-success/20 bg-success/8 text-success-foreground",
  amber: "border-warning/24 bg-warning/8 text-warning-foreground",
  red: "border-destructive/24 bg-destructive/8 text-destructive-foreground",
  gray: "border-border bg-muted text-muted-foreground",
  blue: "border-primary/24 bg-primary/8 text-primary",
};

/** Status as a small rounded pill, for headers. */
export function StatusPill({
  service,
  className,
}: {
  service: Service | undefined;
  className?: string;
}) {
  const status = serviceStatus(service);
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium",
        PILL[status.tone],
        className,
      )}
    >
      <StatusDot tone={status.tone} className="size-1.5 shadow-none" />
      {status.text}
    </span>
  );
}
