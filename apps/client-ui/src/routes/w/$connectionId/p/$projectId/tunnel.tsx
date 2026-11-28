import { createFileRoute } from "@tanstack/react-router";
import { TunnelTab } from "../../../../../features/projects/project/tunnel-tab";

export const Route = createFileRoute("/w/$connectionId/p/$projectId/tunnel")({
  component: function Tunnel() {
    const { connectionId, projectId } = Route.useParams();
    return <TunnelTab connectionId={connectionId} projectId={projectId} />;
  },
});
