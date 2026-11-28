import { createFileRoute } from "@tanstack/react-router";
import { DeploymentsTab } from "../../../../../features/projects/project/deployments-tab";

export const Route = createFileRoute("/w/$connectionId/p/$projectId/deployments")({
  component: function Deployments() {
    const { connectionId, projectId } = Route.useParams();
    return <DeploymentsTab connectionId={connectionId} projectId={projectId} />;
  },
});
