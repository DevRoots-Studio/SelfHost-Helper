import { Link, Outlet, createFileRoute } from "@tanstack/react-router";
import { Suspense } from "react";
import { Alert, buttonVariants } from "../../../components/ui";
import { RequireLocalEngine } from "../../../features/setup/engine-start";
import { AppShell } from "../../../features/shell/app-shell";
import { RequireAppAccess } from "../../../features/workspace/no-access";
import { useConnection } from "../../../lib/broker/atoms";

export const Route = createFileRoute("/w/$connectionId")({
  component: WorkspaceLayout,
});

/** The shell stays mounted while moving between pages of a workspace; only the outlet changes. */
function WorkspaceLayout() {
  const { connectionId } = Route.useParams();
  const connection = useConnection(connectionId);
  if (!connection) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-3 p-10">
        <Alert tone="error" title="This workspace isn't paired on this device" />
        <Link to="/" search={{ choose: true }} className={buttonVariants({ variant: "outline" })}>
          Choose a workspace
        </Link>
      </div>
    );
  }
  const workspace = (
    <RequireAppAccess connectionId={connectionId}>
      <AppShell connectionId={connectionId}>
        <Suspense fallback={null}>
          <Outlet />
        </Suspense>
      </AppShell>
    </RequireAppAccess>
  );
  return (
    <Suspense fallback={null}>
      {connection.kind === "local" ? (
        <RequireLocalEngine>{workspace}</RequireLocalEngine>
      ) : (
        workspace
      )}
    </Suspense>
  );
}
