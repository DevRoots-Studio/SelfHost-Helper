import { createFileRoute } from "@tanstack/react-router";
import { OverviewTab } from "../../../../../features/projects/project/overview/overview-tab";

export const Route = createFileRoute("/w/$connectionId/p/$projectId/")({
  component: function Overview() {
    const { connectionId, projectId } = Route.useParams();
    return <OverviewTab connectionId={connectionId} projectId={projectId} />;
  },
});
