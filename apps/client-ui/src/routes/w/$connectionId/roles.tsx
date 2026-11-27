import { createFileRoute } from "@tanstack/react-router";
import { RolesPanel } from "../../../features/workspace/roles-panel";

export const Route = createFileRoute("/w/$connectionId/roles")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <RolesPanel connectionId={connectionId} />;
  },
});
