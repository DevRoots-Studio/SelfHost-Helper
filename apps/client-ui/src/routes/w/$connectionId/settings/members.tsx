import { createFileRoute } from "@tanstack/react-router";
import { MembersSettings } from "../../../../features/settings/sections/members";

export const Route = createFileRoute("/w/$connectionId/settings/members")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <MembersSettings connectionId={connectionId} />;
  },
});
