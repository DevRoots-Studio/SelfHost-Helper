import { createRouter, useParams, type ErrorComponentProps } from "@tanstack/react-router";
import { Alert, Button } from "./components/ui";
import { ScreenSkeleton } from "./features/shell/phone/phone-shell";
import { usePhone } from "./lib/device/phone";
import { errorMessage } from "./lib/errors";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultErrorComponent: RouteError,
    defaultPendingComponent: Pending,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}

/** On phones a screen loading over the network shows its outline; windows load at once. */
function Pending() {
  const { connectionId } = useParams({ strict: false });
  return usePhone() && connectionId !== undefined ? <ScreenSkeleton /> : null;
}

function RouteError({ error, reset }: ErrorComponentProps) {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3 p-8">
      <Alert tone="error" title="This page couldn't load">
        {errorMessage(error)}
      </Alert>
      <Button variant="outline" className="self-start" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
