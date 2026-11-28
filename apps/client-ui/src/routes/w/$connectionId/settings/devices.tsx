import { createFileRoute } from "@tanstack/react-router";
import { DevicesSettings } from "../../../../features/settings/sections/devices";

export const Route = createFileRoute("/w/$connectionId/settings/devices")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <DevicesSettings connectionId={connectionId} />;
  },
});
