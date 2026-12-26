import { Link } from "@tanstack/react-router";
import { Alert, Button } from "../../../../components/ui";
import { useRemote } from "../../../../lib/state/remote";
import { useMe } from "../../../workspace/use-me";
import { projectAtom } from "../../atoms";
import { TabPage } from "../project-layout";
import { Addresses } from "./addresses";
import { ConsoleGlance } from "./console-glance";
import { Notes } from "./notes";
import { RunningNow } from "./running-now";
import { Setup } from "./setup";
import { Usage } from "./usage";

/**
 * The app at a glance, in the order people ask: where it opens, what's running and since when,
 * how it's doing, and what it just said. How it's set up and its notes sit beside the output.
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
  const ids = { connectionId, projectId };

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
                render={<Link to="/w/$connectionId/p/$projectId/console" params={ids} />}
              >
                See output
              </Button>
            }
          >
            {latest.error}
          </Alert>
        )}
        <div className="grid gap-x-12 gap-y-8 @3xl:grid-cols-2">
          {service.port !== null && (
            <Addresses {...ids} service={service} showPublic={can("EXPOSURE_VIEW")} />
          )}
          <RunningNow {...ids} service={service} showStats={can("METRICS_VIEW")} />
        </div>
        {can("METRICS_VIEW") && <Usage connectionId={connectionId} service={service} />}
        <div className="grid gap-x-12 gap-y-8 @4xl:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
          {can("LOGS_VIEW") && <ConsoleGlance {...ids} service={service} />}
          <aside className="flex min-w-0 flex-col gap-8" aria-label="About this app">
            <Notes connectionId={connectionId} project={project} canEdit={can("PROJECT_EDIT")} />
            <Setup service={service} />
          </aside>
        </div>
      </div>
    </TabPage>
  );
}
