import type { Service } from "@selfhost/contracts";
import { useEffect } from "react";
import { Card } from "../../../components/ui";
import { StatusDot, deploymentLabel } from "../status";
import { useDeployments } from "../use-projects";

const duration = (from: number | null, to: number | null) =>
  from !== null && to !== null ? `${Math.max(1, Math.round((to - from) / 1000))}s` : "";

/** The last deployments of a service, newest first. */
export function DeploymentHistory({
  connectionId,
  service,
}: {
  connectionId: string;
  service: Service;
}) {
  const live =
    !!service.latestDeployment &&
    ["queued", "preparing", "building", "starting"].includes(service.latestDeployment.state);
  const { data, refetch } = useDeployments(connectionId, service.id, live);
  // The project polls faster than the history: catch up as soon as the state changes.
  const latestState = service.latestDeployment?.state;
  useEffect(() => {
    void refetch();
  }, [latestState, refetch]);
  if (!data || data.length === 0) return null;

  return (
    <Card title="History">
      <ul className="flex flex-col divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
        {data.map((d) => {
          const label = deploymentLabel(d.state);
          return (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2">
              <span className="inline-flex items-center gap-2">
                <StatusDot tone={label.tone} />#{d.number} · {label.text}
              </span>
              <span className="text-xs text-neutral-500">
                {new Date(d.createdAt).toLocaleString()} {duration(d.startedAt, d.finishedAt)}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
