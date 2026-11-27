import { createFileRoute } from "@tanstack/react-router";
import { AuditPanel } from "../../../features/workspace/audit-panel";

export const Route = createFileRoute("/w/$connectionId/audit")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <AuditPanel connectionId={connectionId} />;
  },
});
