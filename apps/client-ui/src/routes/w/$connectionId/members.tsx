import { createFileRoute } from "@tanstack/react-router";
import { MembersPanel } from "../../../features/workspace/members-panel";

export const Route = createFileRoute("/w/$connectionId/members")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <MembersPanel connectionId={connectionId} />;
  },
});
