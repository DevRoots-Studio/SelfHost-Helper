import { createFileRoute } from "@tanstack/react-router";
import { HomePage } from "../../../features/projects/home/home-page";

export const Route = createFileRoute("/w/$connectionId/")({
  component: function Home() {
    const { connectionId } = Route.useParams();
    return <HomePage connectionId={connectionId} />;
  },
});
