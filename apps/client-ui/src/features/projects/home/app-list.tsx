import type { Project, Service } from "@selfhost/contracts";
import { useEffect, useState } from "react";
import { count } from "../../../lib/count";
import { StatusDot, serviceStatus, type Tone } from "../status";

/** Past this many apps, a filter helps more than it clutters. */
export const FILTER_FROM = 7;

/** Apps whose name or folder has every word of the query. */
export function matchApps(projects: readonly Project[], query: string): readonly Project[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return projects;
  return projects.filter((p) => {
    const hay = `${p.name} ${p.services[0]?.source.path ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The clock, a tick a minute: enough for "3 minutes ago". */
export function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const SUMMARY: { tone: Tone; one: string; other: string }[] = [
  { tone: "red", one: "needs attention", other: "need attention" },
  { tone: "amber", one: "having trouble", other: "having trouble" },
  { tone: "blue", one: "starting", other: "starting" },
  { tone: "green", one: "running", other: "running" },
  { tone: "gray", one: "stopped", other: "stopped" },
];

/** How the workspace is doing in one line: counts by status, trouble first, zeros left out. */
export function Summary({ projects }: { projects: readonly Project[] }) {
  const tally = new Map<Tone, number>();
  for (const p of projects) {
    const tone = serviceStatus(p.services[0]).tone;
    tally.set(tone, (tally.get(tone) ?? 0) + 1);
  }
  return (
    <span className="contents">
      {SUMMARY.filter((s) => tally.get(s.tone)).map(({ tone, one, other }) => (
        <span
          key={tone}
          className={
            tone === "red"
              ? "flex items-center gap-1.5 font-medium text-destructive-foreground"
              : "flex items-center gap-1.5"
          }
        >
          <StatusDot tone={tone} />
          <span className="tabular-nums">{count(tally.get(tone)!, one, other)}</span>
        </span>
      ))}
    </span>
  );
}

/** When the app got to its current state: started, stopped or failed. */
export function since(service: Service | undefined): number | null {
  const d = service?.latestDeployment;
  if (!d) return null;
  if (service.status === "running" || service.status === "degraded")
    return d.startedAt ?? d.createdAt;
  return d.finishedAt ?? d.startedAt ?? d.createdAt;
}
