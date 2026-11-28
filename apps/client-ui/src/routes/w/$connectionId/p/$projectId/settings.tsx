import { createFileRoute } from "@tanstack/react-router";
import { SettingsTab } from "../../../../../features/projects/project/settings-tab";

export const Route = createFileRoute("/w/$connectionId/p/$projectId/settings")({
  component: function Settings() {
    const { connectionId, projectId } = Route.useParams();
    return <SettingsTab connectionId={connectionId} projectId={projectId} />;
  },
});
