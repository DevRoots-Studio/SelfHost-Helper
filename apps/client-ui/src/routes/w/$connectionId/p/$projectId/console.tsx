import { createFileRoute } from "@tanstack/react-router";
import { ConsoleTab } from "../../../../../features/projects/project/console-tab";

export const Route = createFileRoute("/w/$connectionId/p/$projectId/console")({
  component: function Console() {
    const { connectionId, projectId } = Route.useParams();
    return <ConsoleTab connectionId={connectionId} projectId={projectId} />;
  },
});
