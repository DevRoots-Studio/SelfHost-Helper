import { createFileRoute } from "@tanstack/react-router";
import { AppearanceSettings } from "../../../../features/settings/sections/appearance";

export const Route = createFileRoute("/w/$connectionId/settings/appearance")({
  component: function Page() {
    return <AppearanceSettings />;
  },
});
