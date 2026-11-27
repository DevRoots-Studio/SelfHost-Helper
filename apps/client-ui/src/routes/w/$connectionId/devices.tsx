import { createFileRoute } from "@tanstack/react-router";
import { DevicesPanel } from "../../../features/workspace/devices-panel";

export const Route = createFileRoute("/w/$connectionId/devices")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <DevicesPanel connectionId={connectionId} />;
  },
});
