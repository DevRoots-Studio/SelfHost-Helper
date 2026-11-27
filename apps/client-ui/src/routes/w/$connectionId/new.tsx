import { createFileRoute } from "@tanstack/react-router";
import { AddAppFlow } from "../../../features/projects/add-app/add-app-flow";

export const Route = createFileRoute("/w/$connectionId/new")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <AddAppFlow connectionId={connectionId} />;
  },
});
