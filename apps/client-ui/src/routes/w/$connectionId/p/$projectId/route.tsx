import { createFileRoute } from "@tanstack/react-router";
import { ProjectLayout } from "../../../../../features/projects/project/project-layout";

export const Route = createFileRoute("/w/$connectionId/p/$projectId")({
  component: function Project() {
    const { connectionId, projectId } = Route.useParams();
    return <ProjectLayout connectionId={connectionId} projectId={projectId} />;
  },
});
