import { createFileRoute } from "@tanstack/react-router";
import { RolesSettings } from "../../../../features/settings/sections/roles";

export const Route = createFileRoute("/w/$connectionId/settings/roles")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <RolesSettings connectionId={connectionId} />;
  },
});
