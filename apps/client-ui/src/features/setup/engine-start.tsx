import type { LocalDaemonStatus } from "@selfhost/client-sdk";
import { Link } from "@tanstack/react-router";
import { PowerIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, Button, buttonVariants } from "../../components/ui";
import { connectBroker } from "../../lib/broker/connect";
import { connectionsAtom, localStatusAtom } from "../../lib/broker/atoms";
import { refresh } from "../../lib/state/registry";
import { useRemote } from "../../lib/state/remote";
import { useAction } from "../../lib/state/use-action";

/** Start the engine on this computer through the broker (ADR-0014). */
export function useStartEngine() {
  return useAction(async () => {
    await (await connectBroker()).local.start();
    refresh(localStatusAtom, connectionsAtom);
  });
}

/** Install the engine on this computer, which also starts it (ADR-0059). */
export function useInstallEngine() {
  return useAction(async () => {
    await (await connectBroker()).local.install();
    refresh(localStatusAtom, connectionsAtom);
  });
}

/** The engine on this computer is stopped: say so, and offer to start it. */
export function EngineStopped({ status }: { status: LocalDaemonStatus }) {
  const start = useStartEngine();
  if (status.canInstall || status.installing) return <EngineMissing status={status} />;
  const starting = status.starting || start.pending;
  return (
    <>
      <Alert
        tone={starting ? "info" : "warning"}
        title={starting ? "Starting the engine…" : "The engine isn't running"}
        action={
          starting ? null : status.canStart ? (
            <Button size="sm" onClick={() => void start.run()}>
              Start the engine
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => refresh(localStatusAtom)}>
              Check again
            </Button>
          )
        }
      >
        {starting
          ? "The first start takes a few seconds while it sets up."
          : "It's the part that keeps your apps running, even when this window is closed."}
      </Alert>
      {start.error && (
        <Alert tone="error" title="The engine didn't start">
          <span className="whitespace-pre-wrap break-words">{start.error}</span>
        </Alert>
      )}
    </>
  );
}

/** No engine on this computer: offer to download and install it. */
function EngineMissing({ status }: { status: LocalDaemonStatus }) {
  const install = useInstallEngine();
  const installing = status.installing || install.pending;
  return (
    <>
      <Alert
        tone={installing ? "info" : "warning"}
        title={installing ? "Installing the engine…" : "The engine isn't installed"}
        action={
          installing ? null : (
            <Button size="sm" onClick={() => void install.run()}>
              Install the engine
            </Button>
          )
        }
      >
        {installing
          ? "Downloading it and checking it's the real one. This takes a minute."
          : "It's the part that keeps your apps running, even when this window is closed. It installs for you only and starts when you log in."}
      </Alert>
      {install.error && (
        <Alert tone="error" title="The engine didn't install">
          <span className="whitespace-pre-wrap break-words">{install.error}</span>
        </Alert>
      )}
    </>
  );
}

/**
 * A workspace on this computer whose engine is stopped: shown instead of its pages, which would
 * all fail, until the engine answers again (the status is polled).
 */
export function RequireLocalEngine({ children }: { children: ReactNode }) {
  const status = useRemote(localStatusAtom);
  if (status.running) return children;
  return (
    <div className="flex h-screen flex-col bg-background">
      <div className="app-drag h-(--titlebar-height) shrink-0" />
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-6 pb-24">
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex size-10 items-center justify-center rounded-xl border border-border text-muted-foreground">
            <PowerIcon className="size-5" />
          </span>
          <h1 className="font-heading text-2xl">This computer's engine is stopped</h1>
        </div>
        <EngineStopped status={status} />
        <Link
          to="/"
          search={{ choose: true }}
          className={buttonVariants({ variant: "ghost", size: "sm", className: "self-center" })}
        >
          Other workspaces
        </Link>
      </div>
    </div>
  );
}
