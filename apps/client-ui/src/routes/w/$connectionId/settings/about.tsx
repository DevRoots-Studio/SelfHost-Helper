import { createFileRoute } from "@tanstack/react-router";
import { AboutSettings } from "../../../../features/settings/sections/about";

export const Route = createFileRoute("/w/$connectionId/settings/about")({
  component: function Page() {
    const { connectionId } = Route.useParams();
    return <AboutSettings connectionId={connectionId} />;
  },
});
