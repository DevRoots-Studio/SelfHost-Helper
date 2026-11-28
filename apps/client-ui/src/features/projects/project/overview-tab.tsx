import type { Service } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { CopyIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, Badge, Button, Panel, Tooltip } from "../../../components/ui";
import { useRemote } from "../../../lib/state/remote";
import { projectAtom } from "../atoms";
import { DeploymentList } from "./deployment-list";
import { TabPage } from "./project-layout";

const KIND = { web: "Website or web app", static: "Static website", worker: "Background worker" };

/** The app at a glance: where it lives, how it runs, and what happened recently. */
export function OverviewTab({
  connectionId,
  projectId,
}: {
  connectionId: string;
  projectId: string;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const service = project?.services[0];
  if (!service) return null;
  const latest = service.latestDeployment;

  return (
    <TabPage>
      <div className="flex flex-col gap-4">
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
                See logs
              </Button>
            }
          >
            {latest.error}
          </Alert>
        )}
        <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
          <Panel title="Details" bodyClassName="p-0">
            <dl className="divide-y divide-border/60 text-sm">
              <Detail label="Address">
                {service.url ? (
                  <a
                    href={service.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-primary hover:underline"
                  >
                    {service.url}
                  </a>
                ) : (
                  <span className="text-muted-foreground">Not reachable from outside the app</span>
                )}
              </Detail>
              <Detail label="Folder">
                <span className="flex min-w-0 items-center gap-1">
                  <span className="truncate font-mono text-xs" title={service.source.path}>
                    {service.source.path}
                  </span>
                  <CopyButton text={service.source.path} />
                </span>
              </Detail>
              <Detail label="Kind">
                {KIND[service.kind as keyof typeof KIND] ?? service.kind}
              </Detail>
              <Detail label="Runs with">
                <RuntimeSummary service={service} />
              </Detail>
              <Detail label="Restarts">
                {service.restartPolicy === "always"
                  ? "Always"
                  : service.restartPolicy === "never"
                    ? "Never"
                    : "When it crashes"}
                {service.autoStart && (
                  <Badge variant="outline" className="ms-2">
                    Starts with the computer
                  </Badge>
                )}
              </Detail>
            </dl>
          </Panel>
          <Panel title="Recent deployments" bodyClassName="p-2">
            <DeploymentList connectionId={connectionId} serviceId={service.id} limit={5} compact />
          </Panel>
        </div>
      </div>
    </TabPage>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] items-center gap-3 px-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center">{children}</dd>
    </div>
  );
}

function RuntimeSummary({ service }: { service: Service }) {
  const plan = service.plan;
  if (!plan) return <span className="text-muted-foreground">—</span>;
  if (plan.staticOutput !== undefined) return <>Built-in file server</>;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {plan.runtime
        ? `${plan.runtime.name === "node" ? "Node.js" : plan.runtime.name} ${plan.runtime.version}`
        : "Your system"}
      {plan.packageManager && <Badge variant="outline">{plan.packageManager.split("@")[0]}</Badge>}
    </span>
  );
}

function CopyButton({ text }: { text: string }) {
  return (
    <Tooltip content="Copy">
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label="Copy"
        onClick={() => void navigator.clipboard.writeText(text)}
      >
        <CopyIcon />
      </Button>
    </Tooltip>
  );
}
