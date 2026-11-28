import { createRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { Alert, Button } from "./components/ui";
import { errorMessage } from "./lib/errors";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultErrorComponent: RouteError,
    defaultPendingComponent: () => null,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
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
