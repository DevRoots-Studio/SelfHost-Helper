import { Panel } from "../../../components/ui";
import { useRemote } from "../../../lib/state/remote";
import { projectAtom } from "../atoms";
import { DeploymentList } from "./deployment-list";
import { TabPage } from "./project-layout";

/** Every deployment of the app, newest first. */
export function DeploymentsTab({
  connectionId,
  projectId,
}: {
  connectionId: string;
  projectId: string;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const service = project?.services[0];
  if (!service) return null;
  return (
    <TabPage>
      <Panel
        title="Deployments"
        description="Each start of the app, with what happened."
        bodyClassName="p-2"
      >
        <DeploymentList connectionId={connectionId} serviceId={service.id} />
      </Panel>
    </TabPage>
  );
}
