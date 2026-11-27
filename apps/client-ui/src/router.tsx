import { createRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { Button, Notice } from "./components/ui";
import { errorMessage } from "./lib/errors";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultErrorComponent: RouteError,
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
      <Notice tone="error">{errorMessage(error)}</Notice>
      <Button variant="secondary" className="self-start" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
