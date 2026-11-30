import { createFileRoute } from "@tanstack/react-router";
import { GitTab } from "../../../../../features/projects/project/git/git-tab";

export const Route = createFileRoute("/w/$connectionId/p/$projectId/git")({
  component: function Git() {
    const { connectionId, projectId } = Route.useParams();
    return <GitTab connectionId={connectionId} projectId={projectId} />;
  },
});
