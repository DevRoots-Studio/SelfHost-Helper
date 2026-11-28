import { createFileRoute } from "@tanstack/react-router";
import { LogsTab } from "../../../../../features/projects/project/logs-tab";

export const Route = createFileRoute("/w/$connectionId/p/$projectId/logs")({
  component: function Logs() {
    const { connectionId, projectId } = Route.useParams();
    return <LogsTab connectionId={connectionId} projectId={projectId} />;
  },
});
