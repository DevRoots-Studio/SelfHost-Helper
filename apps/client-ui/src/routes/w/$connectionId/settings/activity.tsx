import { createFileRoute } from "@tanstack/react-router";
import { ActivitySettings } from "../../../../features/settings/sections/activity";

export const Route = createFileRoute("/w/$connectionId/settings/activity")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <ActivitySettings connectionId={connectionId} />;
  },
});
