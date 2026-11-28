import { createFileRoute } from "@tanstack/react-router";
import { CodeTab } from "../../../../../features/projects/project/code/code-tab";

export const Route = createFileRoute("/w/$connectionId/p/$projectId/code")({
  component: function Code() {
    const { connectionId, projectId } = Route.useParams();
    return <CodeTab connectionId={connectionId} projectId={projectId} />;
  },
});
