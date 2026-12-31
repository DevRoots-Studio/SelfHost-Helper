import { Link } from "@tanstack/react-router";
import { Alert, Button } from "../../../../components/ui";
import { useRemote } from "../../../../lib/state/remote";
import { useMe } from "../../../workspace/use-me";
import { projectAtom } from "../../atoms";
import { TabPage } from "../project-layout";
import { ConsoleGlance } from "./console-glance";
import { Notes } from "./notes";
import { AppRoute } from "./route/app-route";
import { Setup } from "./setup";
import { Usage } from "./usage/usage";

/**
 * The app at a glance, in the order people ask: can it be reached and where, how it's doing and
 * since which version, and what it just said. How it's set up and its notes sit beside the output.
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
        <AppRoute
          connectionId={connectionId}
          project={project}
          service={service}
          showPublic={can("EXPOSURE_VIEW")}
          showStats={can("METRICS_VIEW")}
        />
        {can("METRICS_VIEW") && <Usage connectionId={connectionId} service={service} />}
        <div className="grid gap-x-12 gap-y-8 @4xl:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
          {can("LOGS_VIEW") && <ConsoleGlance {...ids} service={service} />}
          <aside className="flex min-w-0 flex-col gap-8" aria-label="About this app">
            <Notes connectionId={connectionId} project={project} canEdit={can("PROJECT_EDIT")} />
            <Setup connectionId={connectionId} service={service} />
          </aside>
        </div>
      </div>
    </TabPage>
  );
}
