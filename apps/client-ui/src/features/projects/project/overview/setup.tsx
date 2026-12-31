import type { Service } from "@selfhost/contracts";
import type { ReactNode } from "react";
import { Button, Panel } from "../../../../components/ui";
import { cn } from "../../../../lib/cn";
import { useHost } from "../../../workspace/host";
import { openAppSettings } from "../../app-settings/app-settings-state";
import { capitalize } from "./format";
import { PANEL } from "./layout";

/** The command line a step runs, as someone would type it. */
function commandLine(step: { command: string; args: readonly string[] }): string {
  return [step.command, ...step.args.map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a))].join(
    " ",
  );
}

const RESTARTS: Record<Service["restartPolicy"], string> = {
  never: "Stays stopped if it crashes",
  "on-failure": "Restarts if it crashes",
  always: "Always restarts",
};

/** How the app is set up to run, in a few facts; the details live in its settings. */
export function Setup({ connectionId, service }: { connectionId: string; service: Service }) {
  const { Host } = useHost(connectionId);
  const plan = service.plan;
  const runtime = plan?.runtime;
  const facts: { label: string; value: ReactNode; mono?: boolean }[] = [
    {
      label: "Runtime",
      value:
        service.driver === "docker"
          ? "Docker"
          : runtime
            ? `${capitalize(runtime.name)} ${runtime.version}`
            : Host,
    },
    ...(plan?.start
      ? [{ label: "Start command", value: commandLine(plan.start), mono: true }]
      : plan?.staticOutput
        ? [{ label: "Serves", value: `${plan.staticOutput}/`, mono: true }]
        : []),
    ...(service.port !== null ? [{ label: "Port", value: String(service.port), mono: true }] : []),
    { label: "Folder", value: service.source.path, mono: true },
    { label: "On a crash", value: RESTARTS[service.restartPolicy] },
    {
      label: "With the computer",
      value: service.autoStart ? "Starts when it starts" : "Started by hand",
    },
  ];
  return (
    <Panel
      title="Setup"
      className={PANEL}
      actions={
        <Button
          variant="ghost"
          size="sm"
          onClick={() => openAppSettings(service.projectId, "running")}
        >
          Change
        </Button>
      }
    >
      <dl className="flex flex-col divide-y divide-border/60">
        {facts.map(({ label, value, mono }) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
            <dd
              className={cn("min-w-0 truncate text-end text-sm", mono && "font-mono text-xs")}
              title={typeof value === "string" ? value : undefined}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
