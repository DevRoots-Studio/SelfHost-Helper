import { useAtomValue } from "@effect/atom-react";
import type { Deployment } from "@selfhost/contracts";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { Alert, Dialog } from "../../../components/ui";
import { cn } from "../../../lib/cn";
import { relativeTime } from "../../../lib/relative-time";
import { useRemote } from "../../../lib/state/remote";
import { useMe } from "../../workspace/use-me";
import { deploymentsAtom, logTailAtom } from "../atoms";
import { StatusDot, deploymentLabel } from "../status";

export const TRIGGER: Record<Deployment["trigger"], string> = {
  manual: "Started by hand",
  autostart: "Started automatically",
  git: "Started by a Git change",
  schedule: "Started on its schedule",
  import: "Started when the app was added",
};

// A6: the full date comes from Intl, for the title and the detail view.
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

const duration = (from: number | null, to: number | null) => {
  if (from === null || to === null) return "";
  const s = Math.max(1, Math.round((to - from) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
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
  const [open, setOpen] = useState<Deployment | null>(null);
  const deployments = limit === undefined ? all : all.slice(0, limit);
  if (deployments.length === 0) {
    return (
      <p className="px-2 py-6 text-center text-sm text-muted-foreground">
        Each start of the app shows up here, with how it went.
      </p>
    );
  }
  return (
    <>
      <ul className="flex flex-col">
        {deployments.map((d) => {
          // R2: identity leads (status, #12, what happened); time and duration trail.
          const body = <Row d={d} compact={compact} />;
          return (
            <li key={d.id}>
              {compact ? (
                // R1: the Overview's short list is content, so it has no hover.
                <div className="flex items-center gap-3 px-2.5 py-1.5 text-sm">{body}</div>
              ) : (
                // R1, R3: a deployment is a control that opens its detail.
                <button
                  type="button"
                  onClick={() => setOpen(d)}
                  className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2.5 text-start text-sm outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {body}
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!compact && (
        <DeploymentDetail
          connectionId={connectionId}
          serviceId={serviceId}
          deployment={open}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function Row({ d, compact }: { d: Deployment; compact: boolean }) {
  const label = deploymentLabel(d.state);
  const took = duration(d.startedAt, d.finishedAt);
  return (
    <>
      <StatusDot tone={label.tone} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">
          <span className="font-medium tabular-nums">#{d.number}</span>{" "}
          <span className="text-muted-foreground">· {label.text}</span>
        </span>
        {!compact && (
          <span className="truncate text-xs text-muted-foreground">
            {TRIGGER[d.trigger] ?? d.trigger}
            {d.revision && (
              <>
                {" · "}
                <span className="font-mono">{d.revision.commit.slice(0, 7)}</span>{" "}
                {d.revision.subject}
              </>
            )}
          </span>
        )}
        {/* N4: an error is never cut to one line. Two lines here; the row opens the
            deployment's detail, which has all of it. */}
        {!compact && d.error && (
          <span className="line-clamp-2 text-xs text-destructive-foreground" title={d.error}>
            {d.error}
          </span>
        )}
      </span>
      <span
        className="shrink-0 text-xs text-muted-foreground tabular-nums"
        title={fullDate.format(d.createdAt)}
      >
        {relativeTime(d.createdAt)}
        {!compact && took && ` · ${took}`}
      </span>
    </>
  );
}

/** R3: one deployment in full: what started it, how long it took, the whole error, its output. */
function DeploymentDetail({
  connectionId,
  serviceId,
  deployment,
  onClose,
}: {
  connectionId: string;
  serviceId: string;
  deployment: Deployment | null;
  onClose(): void;
}) {
  const { can } = useMe(connectionId);
  // Keep the last one shown through the closing animation.
  const [shown, setShown] = useState<Deployment | null>(deployment);
  if (deployment && deployment !== shown) setShown(deployment);
  const d = deployment ?? shown;
  if (!d) return null;
  const label = deploymentLabel(d.state);
  const took = duration(d.startedAt, d.finishedAt);
  return (
    <Dialog
      open={deployment !== null}
      onOpenChange={(next) => !next && onClose()}
      title={`Deployment #${d.number}`}
      description={`${label.text} · ${TRIGGER[d.trigger] ?? d.trigger}`}
      className="max-w-2xl"
    >
      <div className="flex flex-col gap-4">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Started</dt>
          <dd className="tabular-nums">{fullDate.format(d.startedAt ?? d.createdAt)}</dd>
          {d.revision && (
            <>
              <dt className="text-muted-foreground">Commit</dt>
              <dd className="break-all">
                <span className="font-mono">{d.revision.commit.slice(0, 7)}</span>{" "}
                {d.revision.subject}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">Took</dt>
          <dd className="tabular-nums">{took || (d.finishedAt === null ? "Still going" : "—")}</dd>
        </dl>
        {d.error && (
          <Alert tone="error" title="What went wrong">
            <span className="whitespace-pre-wrap">{d.error}</span>
          </Alert>
        )}
        {can("LOGS_VIEW") && (
          <DeploymentOutput connectionId={connectionId} serviceId={serviceId} id={d.id} />
        )}
      </div>
    </Dialog>
  );
}

function DeploymentOutput({
  connectionId,
  serviceId,
  id,
}: {
  connectionId: string;
  serviceId: string;
  id: string;
}) {
  const tail = useAtomValue(logTailAtom(`${connectionId}:${serviceId}`));
  const lines = tail.lines.filter((l) => l.deploymentId === id);
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-sm font-medium">Output</h3>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          This deployment's output isn't in the recent log anymore.
        </p>
      ) : (
        <pre
          tabIndex={0}
          aria-label={`Output of this deployment, ${lines.length} lines`}
          className="max-h-80 overflow-auto rounded-md bg-neutral-950 p-3 font-mono text-xs leading-5 text-neutral-300 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {lines.slice(-500).map((l, i) => (
            <div
              key={i}
              className={cn(
                "flex gap-2 whitespace-pre-wrap",
                l.stream === "stderr" && "text-red-400",
                l.stream === "system" && "text-neutral-500 italic",
              )}
            >
              {/* O1: error output is marked by more than its colour. */}
              <span aria-hidden="true" className="w-2 shrink-0 select-none">
                {l.stream === "stderr" ? "!" : ""}
              </span>
              {l.stream === "stderr" && <span className="sr-only">error output: </span>}
              <span className="min-w-0">{l.text}</span>
            </div>
          ))}
        </pre>
      )}
    </section>
  );
}
