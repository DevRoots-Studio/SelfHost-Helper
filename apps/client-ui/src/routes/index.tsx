import { parseInviteLink } from "@selfhost/contracts";
import { Navigate, createFileRoute } from "@tanstack/react-router";
import { Welcome } from "../features/setup/welcome";
import { useConnections } from "../lib/broker/atoms";
import { insideClient } from "../lib/broker/connect";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { choose?: boolean; join?: string } => ({
    ...((search.choose === true || search.choose === "true") && { choose: true }),
    // A clicked invite link (InviteLinkListener): opens the Join form filled in.
    ...(typeof search.join === "string" && parseInviteLink(search.join) && { join: search.join }),
  }),
  component: Start,
});

/** Opens the first paired workspace straight away; otherwise (or when asked) shows the picker. */
function Start() {
  const { choose, join } = Route.useSearch();
  if (!insideClient() || choose || join) return <Welcome inviteLink={join} />;
  return <OpenFirst />;
}

function OpenFirst() {
  const connections = useConnections();
  const first = connections.find((c) => c.state === "connected") ?? connections[0];
  if (!first) return <Welcome />;
  return <Navigate to="/w/$connectionId" params={{ connectionId: first.id }} replace />;
}
