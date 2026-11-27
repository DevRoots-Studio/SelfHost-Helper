import { createFileRoute } from "@tanstack/react-router";
import { ProjectList } from "../../../features/projects/project-list";

export const Route = createFileRoute("/w/$connectionId/")({
  component: function Overview() {
    const { connectionId } = Route.useParams();
    return <ProjectList connectionId={connectionId} />;
  },
});
