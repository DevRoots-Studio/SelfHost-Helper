import { useAtomValue } from "@effect/atom-react";
import type { HistoryRange, Project, Service, ServiceStats } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, PencilIcon, PlusIcon } from "lucide-react";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { AreaChart, overTheLast } from "../../../components/charts/area-chart";
import {
  Alert,
  Button,
  Panel,
  SegmentedControl,
  Skeleton,
  SwapLabel,
} from "../../../components/ui";
import { ansiCss, hasAnsi, parseAnsi } from "../../../lib/ansi";
import { daemon } from "../../../lib/broker/atoms";
import { cn } from "../../../lib/cn";
import { count } from "../../../lib/count";
import { errorMessage } from "../../../lib/errors";
import { isMac } from "../../../lib/platform";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useMe } from "../../workspace/use-me";
import { openAppSettings } from "../app-settings/app-settings-state";
import { historyAtom, logTailAtom, projectAtom, projectsAtom, statsAtom } from "../atoms";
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

/**
 * The app at a glance: live usage beside how it's set up, notes people keep about it, the last
 * lines it printed and its recent starts. Two columns when there's room, one when not.
 */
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
  if (!project || !service) return null;
  const latest = service.latestDeployment;

  return (
    <TabPage>
      <div className="@container flex flex-col gap-8">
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
        <div className="grid gap-8 @4xl:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
          <div className="flex min-w-0 flex-col gap-8">
            {can("METRICS_VIEW") && (
              <Suspense fallback={<UsageSkeleton />}>
                <Usage connectionId={connectionId} service={service} />
              </Suspense>
            )}
            {can("LOGS_VIEW") && (
              <ConsoleGlance connectionId={connectionId} projectId={projectId} service={service} />
            )}
          </div>
          <aside className="flex min-w-0 flex-col gap-8" aria-label="About this app">
            <Setup service={service} />
            <Notes connectionId={connectionId} project={project} canEdit={can("PROJECT_EDIT")} />
            <Panel title="Recent deployments" bodyClassName="py-1">
              <DeploymentList
                connectionId={connectionId}
                serviceId={service.id}
                limit={5}
                compact
              />
            </Panel>
          </aside>
        </div>
      </div>
    </TabPage>
  );
}

/** The usage cards and the facts row, so the page below doesn't move when they load. */
function UsageSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 @xl:grid-cols-2">
        <Skeleton className="h-60 rounded-xl" />
        <Skeleton className="h-60 rounded-xl" />
      </div>
      <Skeleton className="h-16 rounded-xl" />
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
  const [range, setRange] = useUsageRange(service.id);
  const window =
    range === "live"
      ? capitalize(overTheLast(stats.history.length * stats.intervalMs))
      : RANGE_TITLE[range];
  const crowded = live && memoryShare !== null && !!capLabel && memoryShare > 0.9;
  return (
    <section aria-label="Usage" className="flex flex-col gap-4">
      <div className="flex justify-end">
        <SegmentedControl<UsageRange>
          aria-label="Time range"
          value={range}
          onValueChange={setRange}
          options={[
            { value: "live", label: "Live" },
            { value: "24h", label: "24 hours" },
            { value: "7d", label: "7 days" },
            { value: "30d", label: "30 days" },
          ]}
        />
      </div>
      <div className="grid gap-4 @xl:grid-cols-2">
        <MetricCard
          label="CPU"
          value={live && stats.cpu !== null ? formatCpu(stats.cpu) : "—"}
          hint={
            !live
              ? idle
              : cpuCap !== null
                ? `Limited to ${cores(cpuCap)}`
                : `${cores(stats.host.cores)} on this computer`
          }
          window={window}
        >
          <UsageChart
            stats={stats}
            range={range}
            connectionId={connectionId}
            serviceId={service.id}
            label="CPU"
            kind="cpu"
            format={formatCpu}
            minMax={10}
          />
        </MetricCard>
        <MetricCard
          label="Memory"
          value={live && stats.memory !== null ? formatBytes(stats.memory) : "—"}
          hint={
            !live
              ? idle
              : memoryShare !== null
                ? `${(memoryShare * 100).toFixed(1)}% of ${formatBytes(memoryCap)}${capLabel}`
                : capLabel
                  ? `Limited to ${formatBytes(memoryCap)}`
                  : `${formatBytes(stats.host.memory)} on this computer`
          }
          tone={crowded ? "warning" : undefined}
          window={window}
          meter={live && memoryShare !== null ? memoryShare : null}
        >
          <UsageChart
            stats={stats}
            range={range}
            connectionId={connectionId}
            serviceId={service.id}
            label="Memory"
            kind="memory"
            format={(v) => formatBytes(v)}
            minMax={64 * 1024 * 1024}
            bytes
          />
        </MetricCard>
      </div>
      <dl className="grid grid-cols-3 divide-x divide-border rounded-xl border border-border">
        <Fact label="Up for" hint={live && stats.startedAt ? "Since it last started" : idle}>
          {live && stats.startedAt ? <Uptime since={stats.startedAt} /> : "—"}
        </Fact>
        <Fact
          label="Restarts"
          hint={stats.restarts > 0 ? "After crashing" : "No crashes"}
          tone={stats.restarts > 0 ? "warning" : undefined}
        >
          {String(stats.restarts)}
        </Fact>
        <Fact
          label="Processes"
          hint={
            !live || !stats.running
              ? idle
              : docker
                ? "In its Docker container"
                : `Main process ${stats.pid}`
          }
        >
          {live && stats.running ? String(stats.processes) : "—"}
        </Fact>
      </dl>
    </section>
  );
}

/** One live measure: the number now, what it's measured against, and its recent history. */
function MetricCard({
  label,
  value,
  hint,
  tone,
  window,
  meter = null,
  children,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "warning";
  window: string;
  /** Share of what it may use (0..1), drawn as a bar under the number. */
  meter?: number | null;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">{label}</h2>
        <span className="truncate text-xs text-muted-foreground">{window}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <p
          className={cn(
            "text-3xl leading-none font-medium tabular-nums",
            tone === "warning" && "text-warning-foreground",
          )}
        >
          <Measure text={value} />
        </p>
        <p className="truncate text-xs text-muted-foreground" title={hint}>
          {hint}
        </p>
        {meter !== null && (
          <div aria-hidden="true" className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                "h-full rounded-full transition-[width] duration-500 ease-out",
                tone === "warning" ? "bg-warning" : "bg-primary/70",
              )}
              style={{ width: `${Math.min(100, Math.max(1, meter * 100))}%` }}
            />
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

function Fact({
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
    <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "text-lg leading-none font-medium tabular-nums",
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
          <span key={i} className="text-[0.55em] font-normal text-muted-foreground">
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

type UsageRange = "live" | HistoryRange;

const RANGE_TITLE: Record<HistoryRange, string> = {
  "1h": "Last hour",
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
};

/** The range picked for an app, kept while switching tabs. */
const ranges = new Map<string, UsageRange>();
function useUsageRange(serviceId: string) {
  const [range, setRange] = useState<UsageRange>(() => ranges.get(serviceId) ?? "live");
  return [
    range,
    (next: UsageRange) => {
      ranges.set(serviceId, next);
      setRange(next);
    },
  ] as const;
}

const dayTime = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const dateTime = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
});

interface ChartProps {
  stats: ServiceStats;
  range: UsageRange;
  connectionId: string;
  serviceId: string;
  label: string;
  kind: "cpu" | "memory";
  format(value: number): string;
  minMax: number;
  bytes?: boolean;
}

/** Live samples, or the recorded history of a range (ADR-0050). */
function UsageChart(props: ChartProps) {
  const { stats, range, label, kind, format, minMax, bytes } = props;
  if (range === "live") {
    const points = stats.history.map((s) => ({ t: s.t, value: s[kind] }));
    return (
      <AreaChart points={points} label={label} format={format} minMax={minMax} bytes={bytes} />
    );
  }
  return (
    // The same chart, empty, while history loads: nothing below moves when it arrives.
    <Suspense
      fallback={
        <AreaChart
          points={[]}
          label={label}
          format={format}
          minMax={minMax}
          bytes={bytes}
          summary="Loading…"
        />
      }
    >
      <HistoryChart {...props} range={range} />
    </Suspense>
  );
}

function HistoryChart({
  connectionId,
  serviceId,
  range,
  label,
  kind,
  format,
  minMax,
  bytes,
}: ChartProps & { range: HistoryRange }) {
  const history = useRemote(historyAtom(`${connectionId}:${serviceId}:${range}`));
  const points = history.points.map((p) => ({ t: p.t, value: kind === "cpu" ? p.cpu : p.memory }));
  const peaks = history.points.map((p) => (kind === "cpu" ? p.cpuMax : p.memoryMax));
  const average = points.reduce((n, p) => n + p.value, 0) / (points.length || 1);
  const summary =
    points.length === 0
      ? "Nothing recorded yet. It's kept while the app runs."
      : `Average ${format(average)} · Peak ${format(Math.max(...peaks))}`;
  return (
    <AreaChart
      points={points}
      label={label}
      format={format}
      minMax={minMax}
      bytes={bytes}
      summary={summary}
      period={RANGE_TITLE[range].replace(/^Last/, "over the last").toLowerCase()}
      timeFormat={history.resolution === "hour" ? dateTime : dayTime}
      waiting={
        history.resolution === "hour"
          ? "The line starts once there's a second hour."
          : "The line starts once there's a second minute."
      }
    />
  );
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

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
function Setup({ service }: { service: Service }) {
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
            : "This computer",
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

/** Notes people keep about the app: what it's for, how to log in, what to watch out for. */
function Notes({
  connectionId,
  project,
  canEdit,
}: {
  connectionId: string;
  project: Project;
  canEdit: boolean;
}) {
  const saved = project.description ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const editing = draft !== null;
  useEffect(() => {
    if (editing) box.current?.focus();
  }, [editing]);

  const save = async () => {
    if (draft === null) return;
    if (draft.trim() === saved.trim()) return setDraft(null);
    setPending(true);
    setError(null);
    try {
      await (await daemon(connectionId)).projects.update({ id: project.id, description: draft });
      refresh(projectsAtom(connectionId), projectAtom(`${connectionId}:${project.id}`));
      setDraft(null);
    } catch (e) {
      setError(`Couldn't save the notes. ${errorMessage(e)}`);
    } finally {
      setPending(false);
    }
  };

  return (
    <Panel
      title="Notes"
      actions={
        canEdit &&
        !editing &&
        saved && (
          <Button variant="ghost" size="sm" onClick={() => setDraft(saved)}>
            <PencilIcon />
            Edit
          </Button>
        )
      }
      bodyClassName="pt-3"
    >
      {editing ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <textarea
            ref={box}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void save();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setDraft(null);
                setError(null);
              }
            }}
            aria-label="Notes"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "notes-error" : undefined}
            maxLength={10_000}
            rows={6}
            placeholder="e.g. Admin login is in the team vault. Restart after changing .env."
            className="min-h-28 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm leading-relaxed shadow-xs/5 outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/24"
          />
          {error && (
            <p id="notes-error" className="text-xs text-destructive-foreground">
              {error}
            </p>
          )}
          <div className="flex items-center justify-end gap-2">
            <span className="me-auto text-xs text-muted-foreground">
              {isMac() ? "⌘" : "Ctrl+"}Enter to save
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              <SwapLabel
                show={pending ? "Saving…" : "Save notes"}
                all={["Save notes", "Saving…"]}
              />
            </Button>
          </div>
        </form>
      ) : saved ? (
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{saved}</p>
      ) : (
        <div className="flex flex-col items-start gap-2.5">
          <p className="text-sm text-muted-foreground">
            {canEdit
              ? "Keep what's worth remembering here: what it's for, how to log in, what to watch out for."
              : "No notes about this app yet."}
          </p>
          {canEdit && (
            <Button variant="outline" size="sm" onClick={() => setDraft("")}>
              <PlusIcon />
              Add notes
            </Button>
          )}
        </div>
      )}
    </Panel>
  );
}

/** The last lines the app printed, live, with how many were errors; the console is one click. */
function ConsoleGlance({
  connectionId,
  projectId,
  service,
}: {
  connectionId: string;
  projectId: string;
  service: Service;
}) {
  const { lines } = useAtomValue(logTailAtom(`${connectionId}:${service.id}`));
  const recent = lines.slice(-12);
  const errors = recent.filter((l) => l.stream === "stderr").length;
  const live = service.status === "running";
  return (
    <Panel
      title="Console"
      description={
        recent.length === 0
          ? undefined
          : errors > 0
            ? `${count(errors, "error", "errors")} in the last ${recent.length} lines`
            : live
              ? "Live · the last lines it printed"
              : "The last lines it printed"
      }
      actions={
        <Button
          variant="ghost"
          size="sm"
          render={
            <Link to="/w/$connectionId/p/$projectId/console" params={{ connectionId, projectId }} />
          }
        >
          Open console
          <ArrowRightIcon />
        </Button>
      }
      bodyClassName="pt-3"
    >
      {recent.length === 0 ? (
        <p className="rounded-lg bg-neutral-950 px-4 py-6 text-sm text-neutral-400">
          Nothing printed yet. The app's output shows up here when it starts.
        </p>
      ) : (
        <div className="relative overflow-hidden rounded-lg bg-neutral-950">
          <pre className="max-h-72 overflow-auto px-3 py-2.5 font-mono text-(length:--code-font-size) leading-5 text-neutral-200">
            {recent.map((line, i) => (
              <div
                key={`${line.ts}.${i}`}
                className={cn(
                  "flex gap-2 whitespace-pre-wrap",
                  line.stream === "stderr" && "-mx-3 bg-red-500/8 px-3 text-red-400",
                  line.stream === "system" && "text-neutral-500 italic",
                )}
              >
                <span className="shrink-0 text-neutral-600 tabular-nums select-none">
                  {clock.format(line.ts)}
                </span>
                {/* O1: error output is marked by more than its colour. */}
                <span aria-hidden="true" className="w-2 shrink-0 text-center select-none">
                  {line.stream === "stderr" ? "!" : ""}
                </span>
                {line.stream === "stderr" && <span className="sr-only">error output: </span>}
                <span className="min-w-0 break-all">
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
          {live && (
            <span className="pointer-events-none absolute end-3 top-2.5 flex items-center gap-1.5 rounded-full bg-neutral-900/90 px-2 py-0.5 text-[11px] text-neutral-400">
              <span
                aria-hidden="true"
                className="size-1.5 animate-pulse rounded-full bg-emerald-400"
              />
              Live
            </span>
          )}
        </div>
      )}
    </Panel>
  );
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
