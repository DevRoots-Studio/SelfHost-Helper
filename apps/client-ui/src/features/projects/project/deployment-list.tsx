import { cn } from "../../../lib/cn";
import { useRemote } from "../../../lib/state/remote";
import { deploymentsAtom } from "../atoms";
import { StatusDot, deploymentLabel } from "../status";

const TRIGGER: Record<string, string> = {
  manual: "Started by hand",
  autostart: "Started automatically",
  push: "New code pushed",
  rollback: "Rollback",
};

const duration = (from: number | null, to: number | null) => {
  if (from === null || to === null) return "";
  const s = Math.max(1, Math.round((to - from) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

const ago = (ms: number) => {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
};

/** A service's deployments, newest first. */
export function DeploymentList({
  connectionId,
  serviceId,
  limit,
  compact = false,
}: {
  connectionId: string;
  serviceId: string;
  limit?: number;
  compact?: boolean;
}) {
  const all = useRemote(deploymentsAtom(`${connectionId}:${serviceId}`));
  const deployments = limit === undefined ? all : all.slice(0, limit);
  if (deployments.length === 0) {
    return (
      <p className="px-2 py-6 text-center text-sm text-muted-foreground">No deployments yet.</p>
    );
  }
  return (
    <ul className="flex flex-col">
      {deployments.map((d) => {
        const label = deploymentLabel(d.state);
        return (
          <li
            key={d.id}
            className={cn(
              "flex items-center gap-3 rounded-lg px-2.5 text-sm",
              compact ? "py-1.5" : "py-2.5 hover:bg-accent/50",
            )}
          >
            <StatusDot tone={label.tone} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">
                <span className="font-medium tabular-nums">#{d.number}</span>{" "}
                <span className="text-muted-foreground">· {label.text}</span>
              </span>
              {!compact && (
                <span className="truncate text-xs text-muted-foreground">
                  {TRIGGER[d.trigger] ?? d.trigger}
                  {d.error && ` — ${d.error}`}
                </span>
              )}
            </div>
            <span
              className="shrink-0 text-xs text-muted-foreground tabular-nums"
              title={new Date(d.createdAt).toLocaleString()}
            >
              {ago(d.createdAt)}
              {!compact &&
                duration(d.startedAt, d.finishedAt) &&
                ` · ${duration(d.startedAt, d.finishedAt)}`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
