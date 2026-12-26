import type { HistoryRange, Service, ServiceStats } from "@selfhost/contracts";
import { Suspense, useState } from "react";
import { AreaChart, type Marker, type Point } from "../../../../../components/charts/area-chart";
import { overTheLast } from "../../../../../components/charts/scale";
import { Panel, SegmentedControl, Skeleton } from "../../../../../components/ui";
import { cn } from "../../../../../lib/cn";
import { useRemote } from "../../../../../lib/state/remote";
import { deploymentsAtom, historyAtom, statsAtom } from "../../../atoms";
import { capitalize, cores, formatBytes, formatCpu } from "../format";
import { PANEL } from "../layout";
import { Measure } from "../measure";
import { startResult } from "./starts";
import { VersionsLane } from "./versions-lane";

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

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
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

const MINUTE = 60_000;

/** What both lanes draw: samples at the same moments, so one time axis serves the two. */
interface Series {
  cpu: Point[];
  memory: Point[];
  /** In words, under each number. */
  cpuSummary: string;
  memorySummary: string;
  period: string;
  timeFormat: Intl.DateTimeFormat;
  /** Longer than this between two samples, and the app wasn't running: the line breaks. */
  gap: number;
  waiting: string;
}

/**
 * CPU and memory as two lanes over one time axis. Reading a moment in one reads it in the other,
 * and under them is which version ran when, so a jump can be matched to the version it came with.
 */
export function Usage({ connectionId, service }: { connectionId: string; service: Service }) {
  const [range, setRange] = useUsageRange(service.id);
  return (
    <Panel
      title="Usage"
      className={PANEL}
      actions={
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
      }
      bodyClassName="pt-5"
    >
      <Suspense fallback={<Skeleton className="h-80 rounded-xl" />}>
        <Lanes connectionId={connectionId} service={service} range={range} />
      </Suspense>
    </Panel>
  );
}

function Lanes({
  connectionId,
  service,
  range,
}: {
  connectionId: string;
  service: Service;
  range: UsageRange;
}) {
  const stats = useRemote(statsAtom(`${connectionId}:${service.id}`));
  if (range === "live") {
    return (
      <LanePair
        connectionId={connectionId}
        service={service}
        stats={stats}
        series={liveSeries(stats)}
      />
    );
  }
  return (
    // The same lanes, empty, while history loads: nothing below moves when it arrives.
    <Suspense
      fallback={
        <LanePair
          connectionId={connectionId}
          service={service}
          stats={stats}
          series={{
            ...historySeries([], range, "minute"),
            cpuSummary: "Loading…",
            memorySummary: "Loading…",
          }}
        />
      }
    >
      <HistoryLanes connectionId={connectionId} service={service} stats={stats} range={range} />
    </Suspense>
  );
}

function HistoryLanes({
  connectionId,
  service,
  stats,
  range,
}: {
  connectionId: string;
  service: Service;
  stats: ServiceStats;
  range: HistoryRange;
}) {
  const history = useRemote(historyAtom(`${connectionId}:${service.id}:${range}`));
  return (
    <LanePair
      connectionId={connectionId}
      service={service}
      stats={stats}
      series={historySeries(history.points, range, history.resolution)}
    />
  );
}

const averageAndPeak = (
  values: readonly number[],
  peaks: readonly number[],
  format: (v: number) => string,
) =>
  `Average ${format(values.reduce((a, b) => a + b, 0) / values.length)} · Peak ${format(Math.max(...peaks))}`;

function liveSeries(stats: ServiceStats): Series {
  const pick = (kind: "cpu" | "memory") => stats.history.map((s) => ({ t: s.t, value: s[kind] }));
  const words = (kind: "cpu" | "memory", format: (v: number) => string) => {
    const values = stats.history.map((s) => s[kind]);
    return values.length > 1 ? averageAndPeak(values, values, format) : "Collecting data…";
  };
  return {
    cpu: pick("cpu"),
    memory: pick("memory"),
    cpuSummary: words("cpu", formatCpu),
    memorySummary: words("memory", formatBytes),
    period: overTheLast(stats.history.length * stats.intervalMs),
    timeFormat: clock,
    gap: Math.max(stats.intervalMs * 4, 15_000),
    waiting: "Collecting data…",
  };
}

function historySeries(
  points: readonly { t: number; cpu: number; cpuMax: number; memory: number; memoryMax: number }[],
  range: HistoryRange,
  resolution: "minute" | "hour",
): Series {
  const none = "Nothing recorded yet";
  const hourly = resolution === "hour";
  return {
    cpu: points.map((p) => ({ t: p.t, value: p.cpu })),
    memory: points.map((p) => ({ t: p.t, value: p.memory })),
    cpuSummary: points.length
      ? averageAndPeak(
          points.map((p) => p.cpu),
          points.map((p) => p.cpuMax),
          formatCpu,
        )
      : none,
    memorySummary: points.length
      ? averageAndPeak(
          points.map((p) => p.memory),
          points.map((p) => p.memoryMax),
          formatBytes,
        )
      : none,
    period: RANGE_TITLE[range].replace(/^Last/, "over the last").toLowerCase(),
    timeFormat: hourly ? dateTime : dayTime,
    gap: (hourly ? 60 : 1) * MINUTE * 2.5,
    waiting: hourly
      ? "The line starts once there's a second hour."
      : "The line starts once there's a second minute.",
  };
}

function LanePair({
  connectionId,
  service,
  stats,
  series,
}: {
  connectionId: string;
  service: Service;
  stats: ServiceStats;
  series: Series;
}) {
  const deployments = useRemote(deploymentsAtom(`${connectionId}:${service.id}`));
  // The moment being read, shared by the lanes.
  const [at, setAt] = useState<number | null>(null);
  const markers: Marker[] = deployments.map((d) => ({
    t: d.startedAt ?? d.createdAt,
    bad: startResult(d.state) === "failed",
  }));

  // In Docker with a limit, the limit is what the app can use: measure against it.
  const docker = service.driver === "docker";
  const memoryLimit =
    docker && service.limits.memoryMb !== null ? service.limits.memoryMb * 1024 * 1024 : null;
  const cpuLimit = docker ? service.limits.cpus : null;
  // S1: the status decides what a live value may say, the moment it changes.
  const live = service.status === "running";
  const idle = service.status === "starting" ? "Starting…" : "Not running";
  const share = stats.memory !== null ? stats.memory / (memoryLimit ?? stats.host.memory) : null;
  const shared = { markers, at, onAt: setAt, series };

  return (
    <div className="flex flex-col gap-6">
      <Lane
        {...shared}
        label="CPU"
        value={live && stats.cpu !== null ? formatCpu(stats.cpu) : "—"}
        hint={
          !live
            ? idle
            : cpuLimit !== null
              ? `Limited to ${cores(cpuLimit)}`
              : `100% is one of ${cores(stats.host.cores)}`
        }
        points={series.cpu}
        summary={series.cpuSummary}
        format={formatCpu}
        minMax={10}
      />
      <Lane
        {...shared}
        label="Memory"
        value={live && stats.memory !== null ? formatBytes(stats.memory) : "—"}
        hint={
          !live
            ? idle
            : share !== null
              ? `${(share * 100).toFixed(1)}% of ${formatBytes(memoryLimit ?? stats.host.memory)}${memoryLimit !== null ? " limit" : ""}`
              : `${formatBytes(stats.host.memory)} on this computer`
        }
        warn={live && memoryLimit !== null && share !== null && share > 0.9}
        points={series.memory}
        summary={series.memorySummary}
        format={formatBytes}
        minMax={64 * 1024 * 1024}
        bytes
      />
      <VersionsLane
        connectionId={connectionId}
        projectId={service.projectId}
        deployments={deployments}
        points={series.cpu}
        at={at}
        timeFormat={series.timeFormat}
      />
    </div>
  );
}

/** One measure: its number now and what that means on the left, its line on the right. */
function Lane({
  label,
  value,
  hint,
  warn = false,
  summary,
  series,
  ...chart
}: {
  label: string;
  value: string;
  hint: string;
  warn?: boolean;
  summary: string;
  series: Series;
  points: readonly Point[];
  markers: readonly Marker[];
  at: number | null;
  onAt(t: number | null): void;
  format(value: number): string;
  minMax: number;
  bytes?: boolean;
}) {
  return (
    <section
      aria-label={label}
      className="grid gap-x-8 gap-y-3 @2xl:grid-cols-[11rem_minmax(0,1fr)]"
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-xs text-muted-foreground">{label}</h3>
        <p
          className={cn(
            "text-4xl leading-none font-medium tabular-nums",
            warn && "text-warning-foreground",
          )}
        >
          <Measure text={value} />
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">{hint}</p>
        <p className="text-xs text-muted-foreground tabular-nums">{summary}</p>
      </div>
      <AreaChart
        {...chart}
        label={label}
        summary={`${capitalize(series.period)}. ${summary}`}
        timeFormat={series.timeFormat}
        gap={series.gap}
        waiting={series.waiting}
      />
    </section>
  );
}
