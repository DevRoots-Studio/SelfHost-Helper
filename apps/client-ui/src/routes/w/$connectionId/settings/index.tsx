import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/w/$connectionId/settings/")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/w/$connectionId/settings/appearance", params, replace: true });
  },
});
