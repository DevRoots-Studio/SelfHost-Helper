import { useAtomValue } from "@effect/atom-react";
import type { Service, ServiceStats } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon } from "lucide-react";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { AreaChart, overTheLast } from "../../../components/charts/area-chart";
import { Alert, Button, Panel, Skeleton } from "../../../components/ui";
import { ansiCss, hasAnsi, parseAnsi } from "../../../lib/ansi";
import { cn } from "../../../lib/cn";
import { useRemote } from "../../../lib/state/remote";
import { useMe } from "../../workspace/use-me";
import { logTailAtom, projectAtom, statsAtom } from "../atoms";
import { DeploymentList } from "./deployment-list";
import { TabPage } from "./project-layout";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

const formatCpu = (v: number) => `${v >= 10 ? v.toFixed(0) : v.toFixed(1)}%`;
const plural = new Intl.PluralRules(undefined);
const cores = (n: number) => `${n} ${plural.select(n) === "one" ? "core" : "cores"}`;

/** The app right now: live CPU and memory, what it printed last, and recent deployments. */
export function OverviewTab({
  connectionId,
  projectId,
}: {
  connectionId: string;
  projectId: string;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const { can } = useMe(connectionId);
  const service = project?.services[0];
  if (!service) return null;
  const latest = service.latestDeployment;

  return (
    <TabPage>
      <div className="flex flex-col gap-8">
        {latest?.error && (latest.state === "failed" || latest.state === "crashed") && (
          <Alert
            tone="error"
            title={latest.state === "crashed" ? "The app crashed" : "The last start didn't work"}
            action={
              <Button
                variant="outline"
                size="sm"
                render={
                  <Link
                    to="/w/$connectionId/p/$projectId/console"
                    params={{ connectionId, projectId }}
                  />
                }
              >
                See output
              </Button>
            }
          >
            {latest.error}
          </Alert>
        )}
        {can("METRICS_VIEW") && (
          <Suspense fallback={<UsageSkeleton />}>
            <Usage connectionId={connectionId} service={service} />
          </Suspense>
        )}
        <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
          {can("LOGS_VIEW") && (
            <Panel
              title="Recent output"
              actions={
                <Button
                  variant="ghost"
                  size="sm"
                  render={
                    <Link
                      to="/w/$connectionId/p/$projectId/console"
                      params={{ connectionId, projectId }}
                    />
                  }
                >
                  Console
                  <ArrowRightIcon />
                </Button>
              }
            >
              <RecentOutput connectionId={connectionId} serviceId={service.id} />
            </Panel>
          )}
          <Panel title="Recent deployments" bodyClassName="py-1">
            <DeploymentList connectionId={connectionId} serviceId={service.id} limit={5} compact />
          </Panel>
        </div>
      </div>
    </TabPage>
  );
}

/** The stat strip and the chart row of Usage, so the page below doesn't move when it loads. */
function UsageSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      <div className="grid grid-cols-2 border-y border-border sm:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex flex-col gap-1.5 px-4 py-4 first:ps-0">
            <Skeleton className="h-3 w-10" />
            <Skeleton className="h-6 w-16" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="grid gap-8 lg:grid-cols-2">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
    </div>
  );
}

function Usage({ connectionId, service }: { connectionId: string; service: Service }) {
  const stats = useRemote(statsAtom(`${connectionId}:${service.id}`));
  const docker = service.driver === "docker";
  // In Docker with a limit, the limit is what the app can use: measure against it.
  const memoryCap =
    docker && service.limits.memoryMb !== null
      ? service.limits.memoryMb * 1024 * 1024
      : stats.host.memory;
  const memoryShare = stats.memory !== null ? stats.memory / memoryCap : null;
  const cpuCap = docker && service.limits.cpus !== null ? service.limits.cpus : null;
  const capLabel = memoryCap === stats.host.memory ? "" : " limit";
  // S1: the status decides what a live value may say, the moment it changes; the stats poll
  // can lag behind it by a few seconds.
  const live = service.status === "running";
  const idle = service.status === "starting" ? "Starting…" : "Not running";
  return (
    <div className="flex flex-col gap-8">
      <dl className="grid grid-cols-2 border-y border-border sm:grid-cols-5 sm:divide-x sm:divide-border">
        <Stat
          label="CPU"
          hint={
            !live
              ? idle
              : cpuCap !== null
                ? `Limited to ${cores(cpuCap)}`
                : `${cores(stats.host.cores)} on this computer`
          }
        >
          {live && stats.cpu !== null ? formatCpu(stats.cpu) : "—"}
        </Stat>
        <Stat
          label="Memory"
          hint={
            !live
              ? idle
              : memoryShare !== null
                ? `${(memoryShare * 100).toFixed(1)}% of ${formatBytes(memoryCap)}${capLabel}`
                : capLabel
                  ? `Limited to ${formatBytes(memoryCap)}`
                  : `${formatBytes(stats.host.memory)} on this computer`
          }
          tone={
            live && memoryShare !== null && capLabel && memoryShare > 0.9 ? "warning" : undefined
          }
        >
          {live && stats.memory !== null ? formatBytes(stats.memory) : "—"}
        </Stat>
        <Stat label="Up for" hint={live && stats.startedAt ? "Since it last started" : idle}>
          {live && stats.startedAt ? <Uptime since={stats.startedAt} /> : "—"}
        </Stat>
        <Stat
          label="Restarts"
          hint={stats.restarts > 0 ? "After crashing" : "No crashes"}
          tone={stats.restarts > 0 ? "warning" : undefined}
        >
          {stats.restarts}
        </Stat>
        <Stat
          label="Processes"
          hint={
            !live || !stats.running
              ? idle
              : docker
                ? "In its Docker container"
                : `Main process ${stats.pid}`
          }
        >
          {live && stats.running ? stats.processes : "—"}
        </Stat>
      </dl>
      <div className="grid gap-8 lg:grid-cols-2">
        <UsageChart title="CPU" stats={stats} pick={(s) => s.cpu} format={formatCpu} minMax={10} />
        <UsageChart
          title="Memory"
          stats={stats}
          pick={(s) => s.memory}
          format={(v) => formatBytes(v)}
          minMax={64 * 1024 * 1024}
          bytes
        />
      </div>
    </div>
  );
}

function Stat({
  label,
  hint,
  tone,
  children,
}: {
  label: string;
  hint: string;
  tone?: "warning";
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-4 py-4 first:ps-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "font-sans text-2xl leading-none font-medium tabular-nums",
          tone === "warning" && "text-warning-foreground",
        )}
      >
        {typeof children === "string" ? <Measure text={children} /> : children}
      </dd>
      <dd className="truncate text-xs text-muted-foreground" title={hint}>
        {hint}
      </dd>
    </div>
  );
}

/**
 * A value with its units set smaller and muted, so the number reads first (N2):
 * "111 MB", "1m 26s", "0.5%".
 */
function Measure({ text }: { text: string }) {
  if (!/\d/.test(text)) return <>{text}</>;
  return (
    <>
      {text.split(/(\d[\d.,]*)/).map((part, i) =>
        !part ? null : /^\d/.test(part) ? (
          <span key={i}>{part}</span>
        ) : (
          <span key={i} className="text-sm font-normal text-muted-foreground">
            {part}
          </span>
        ),
      )}
    </>
  );
}

/** "Up for" moves on its own, every second, between stats polls (S2). */
function Uptime({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <Measure text={formatDuration(now - since)} />;
}

function UsageChart({
  title,
  stats,
  pick,
  format,
  minMax,
  bytes,
}: {
  title: string;
  stats: ServiceStats;
  pick(sample: { cpu: number; memory: number }): number | null;
  format(value: number): string;
  minMax: number;
  bytes?: boolean;
}) {
  const points = stats.history.map((s) => ({ t: s.t, value: pick(s) ?? 0 }));
  return (
    <Panel
      title={title}
      description={`${capitalize(overTheLast(stats.history.length * stats.intervalMs))}, while this page is open`}
      bodyClassName="pt-4"
    >
      <AreaChart points={points} label={title} format={format} minMax={minMax} bytes={bytes} />
    </Panel>
  );
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function RecentOutput({ connectionId, serviceId }: { connectionId: string; serviceId: string }) {
  const { lines } = useAtomValue(logTailAtom(`${connectionId}:${serviceId}`));
  const recent = lines.slice(-10);
  if (recent.length === 0) {
    return <p className="py-6 text-sm text-muted-foreground">Nothing printed yet.</p>;
  }
  return (
    <pre className="overflow-x-auto rounded-md bg-neutral-950 px-3 py-2.5 font-mono text-(length:--code-font-size) leading-5 text-neutral-200">
      {recent.map((line, i) => (
        <div
          key={i}
          className={cn(
            "flex gap-2 whitespace-pre-wrap",
            line.stream === "stderr" && "-mx-3 bg-red-500/8 px-3 text-red-400",
          )}
        >
          {/* O1: error output is marked by more than its colour. */}
          <span aria-hidden="true" className="w-2 shrink-0 text-center select-none">
            {line.stream === "stderr" ? "!" : ""}
          </span>
          {line.stream === "stderr" && <span className="sr-only">error output: </span>}
          <span className="min-w-0">
            {hasAnsi(line.text)
              ? parseAnsi(line.text).segments.map((seg, j) => (
                  <span key={j} style={ansiCss(seg.style)}>
                    {seg.text}
                  </span>
                ))
              : line.text}
          </span>
        </div>
      ))}
    </pre>
  );
}
