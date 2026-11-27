import { createFileRoute } from "@tanstack/react-router";
import { Card } from "../../../components/ui";
import { useMe } from "../../../features/workspace/use-workspace";

export const Route = createFileRoute("/w/$connectionId/")({
  component: Overview,
});

function Overview() {
  const { connectionId } = Route.useParams();
  const { me } = useMe(connectionId);
  return (
    <Card title={`Welcome, ${me.displayName}`}>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        {me.isOwner
          ? "You own this workspace. Projects arrive in the next milestone; for now you can invite people and manage who can do what."
          : "You're a member of this workspace."}
      </p>
    </Card>
  );
}
