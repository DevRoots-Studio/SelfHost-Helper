import { Link, Outlet, createFileRoute, type ErrorComponentProps } from "@tanstack/react-router";
import { Suspense } from "react";
import { Alert, buttonVariants } from "../../../components/ui";
import { RequireLocalEngine } from "../../../features/setup/engine-start";
import { AppShell } from "../../../features/shell/app-shell";
import { RequireAppAccess } from "../../../features/workspace/no-access";
import { PhoneSkeleton } from "../../../features/shell/phone/phone-shell";
import { WorkspaceUnreachable } from "../../../features/workspace/unreachable";
import { usePhone } from "../../../lib/device/phone";
import { useConnection } from "../../../lib/broker/atoms";

export const Route = createFileRoute("/w/$connectionId")({
  component: WorkspaceLayout,
  errorComponent: Unreachable,
});

function Unreachable({ error, reset }: ErrorComponentProps) {
  const { connectionId } = Route.useParams();
  return <WorkspaceUnreachable connectionId={connectionId} error={error} reset={reset} />;
}

/** The shell stays mounted while moving between pages of a workspace; only the outlet changes. */
function WorkspaceLayout() {
  const { connectionId } = Route.useParams();
  const connection = useConnection(connectionId);
  // Over a phone's network opening takes a moment: show where things will be.
  const loading = usePhone() ? <PhoneSkeleton /> : null;
  if (!connection) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-3 p-10 phone:px-4 phone:pt-[calc(var(--safe-top)+1rem)]">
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
        <Suspense fallback={loading}>
          <Outlet />
        </Suspense>
      </AppShell>
    </RequireAppAccess>
  );
  return (
    <Suspense fallback={loading}>
      {connection.kind === "local" ? (
        <RequireLocalEngine>{workspace}</RequireLocalEngine>
      ) : (
        workspace
      )}
    </Suspense>
  );
}
