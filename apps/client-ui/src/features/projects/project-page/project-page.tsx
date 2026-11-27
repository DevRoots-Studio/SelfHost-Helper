import type { Service } from "@selfhost/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button, Card, Notice } from "../../../components/ui";
import { keys, useDaemon } from "../../../lib/broker/hooks";
import { errorMessage } from "../../../lib/errors";
import { useMe } from "../../workspace/use-workspace";
import { ServiceStatus } from "../status";
import { useProject } from "../use-projects";
import { DeploymentHistory } from "./deployment-history";
import { LogViewer } from "./log-viewer";
import { SettingsPanel } from "./settings-panel";

/** One app: its status and address, run/stop, live logs, history and settings. */
export function ProjectPage({
  connectionId,
  projectId,
}: {
  connectionId: string;
  projectId: string;
}) {
  const project = useProject(connectionId, projectId);
  const service = project.services[0];
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">{project.name}</h2>
      {service ? (
        <>
          <ServiceCard connectionId={connectionId} service={service} />
          <LogViewer connectionId={connectionId} serviceId={service.id} />
          <DeploymentHistory connectionId={connectionId} service={service} />
          <SettingsPanel connectionId={connectionId} service={service} />
        </>
      ) : (
        <Notice>This project has nothing to run yet.</Notice>
      )}
      <DangerZone connectionId={connectionId} projectId={projectId} name={project.name} />
    </div>
  );
}

function ServiceCard({ connectionId, service }: { connectionId: string; service: Service }) {
  const daemon = useDaemon(connectionId);
  const queryClient = useQueryClient();
  const { can } = useMe(connectionId);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: keys.daemon(connectionId, "projects") });
  const deploy = useMutation({
    mutationFn: () => daemon.services.deploy({ id: service.id }),
    onSettled: refresh,
  });
  const stop = useMutation({
    mutationFn: () => daemon.services.stop({ id: service.id }),
    onSettled: refresh,
  });
  const latest = service.latestDeployment;
  const running = service.status === "running";

  return (
    <Card
      title={<ServiceStatus service={service} />}
      actions={
        <div className="flex gap-2">
          {can("SERVICE_DEPLOY") && (
            <Button onClick={() => deploy.mutate()} disabled={deploy.isPending}>
              {running ? "Restart with latest code" : "Start"}
            </Button>
          )}
          {can("SERVICE_CONTROL") && (running || service.status === "starting") && (
            <Button variant="secondary" onClick={() => stop.mutate()} disabled={stop.isPending}>
              {stop.isPending ? "Stopping…" : "Stop"}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-2 text-sm">
        {service.url && running && (
          <p>
            Open it at{" "}
            <a
              href={service.url}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-600 hover:underline"
            >
              {service.url}
            </a>
          </p>
        )}
        {latest?.error && (latest.state === "failed" || latest.state === "crashed") && (
          <Notice tone="error">{latest.error}</Notice>
        )}
        {(deploy.isError || stop.isError) && (
          <Notice tone="error">{errorMessage(deploy.error ?? stop.error)}</Notice>
        )}
        <p className="truncate text-xs text-neutral-500" title={service.source.path}>
          Folder: {service.source.path}
        </p>
      </div>
    </Card>
  );
}

function DangerZone({
  connectionId,
  projectId,
  name,
}: {
  connectionId: string;
  projectId: string;
  name: string;
}) {
  const daemon = useDaemon(connectionId);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { can } = useMe(connectionId);
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => daemon.projects.delete({ id: projectId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.daemon(connectionId, "projects") });
      await navigate({ to: "/w/$connectionId", params: { connectionId } });
    },
  });
  if (!can("PROJECT_DELETE")) return null;

  return (
    <Card title="Remove app">
      <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
        Stops {name} and forgets its settings and history. Your folder and its files are not
        touched.
      </p>
      {remove.isError && <Notice tone="error">{errorMessage(remove.error)}</Notice>}
      {confirming ? (
        <div className="flex gap-2">
          <Button variant="danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending ? "Removing…" : `Yes, remove ${name}`}
          </Button>
          <Button variant="secondary" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          Remove…
        </Button>
      )}
    </Card>
  );
}
