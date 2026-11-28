import { createFileRoute } from "@tanstack/react-router";
import { SettingsLayout } from "../../../../features/settings/settings-layout";

export const Route = createFileRoute("/w/$connectionId/settings")({
  component: function Settings() {
    const { connectionId } = Route.useParams();
    return <SettingsLayout connectionId={connectionId} />;
  },
});
