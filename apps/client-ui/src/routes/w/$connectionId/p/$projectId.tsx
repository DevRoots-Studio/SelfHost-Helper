import { createFileRoute } from "@tanstack/react-router";
import { ProjectPage } from "../../../../features/projects/project-page/project-page";

export const Route = createFileRoute("/w/$connectionId/p/$projectId")({
  component: function Page() {
    const { connectionId, projectId } = Route.useParams();
    return <ProjectPage connectionId={connectionId} projectId={projectId} />;
  },
});
