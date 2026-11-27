import type { DeploymentState, Service } from "@selfhost/contracts";

type Tone = "green" | "amber" | "red" | "gray" | "blue";

const DOT: Record<Tone, string> = {
  green: "bg-emerald-500",
  amber: "bg-amber-500",
  red: "bg-red-500",
  gray: "bg-neutral-400",
  blue: "bg-indigo-500 animate-pulse",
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

/** One plain-language status for a service: a deployment in progress wins over the process state. */
export function serviceStatus(service: Service): { text: string; tone: Tone } {
  const d = service.latestDeployment;
  if (d && ["queued", "preparing", "building", "starting", "failed"].includes(d.state)) {
    return DEPLOYMENT[d.state];
  }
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

export function StatusDot({ tone }: { tone: Tone }) {
  return <span className={`inline-block size-2 shrink-0 rounded-full ${DOT[tone]}`} />;
}

export function ServiceStatus({ service }: { service: Service }) {
  const status = serviceStatus(service);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-400">
      <StatusDot tone={status.tone} />
      {status.text}
    </span>
  );
}
