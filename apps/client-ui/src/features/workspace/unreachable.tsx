import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { CloudOffIcon, KeyRoundIcon, Loader2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "../../components/ui";
import { connectionsAtom } from "../../lib/broker/atoms";
import { errorMessage } from "../../lib/errors";
import { refresh } from "../../lib/state/registry";
import { meAtom } from "./atoms";

/**
 * In place of a workspace that can't be opened: its engine doesn't answer, or no longer knows this
 * device. Keeps trying, and opens it as soon as it can.
 */
export function WorkspaceUnreachable({
  connectionId,
  error,
  reset,
}: {
  connectionId: string;
  error: unknown;
  reset(): void;
}) {
  const connections = useAtomValue(connectionsAtom);
  const connection = AsyncResult.isSuccess(connections)
    ? connections.value.find((c) => c.id === connectionId)
    : undefined;
  // Read here, its poll keeps running (every 5 s after a failure).
  const me = useAtomValue(meAtom(connectionId));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (AsyncResult.isFailure(me)) setFailed(true);
    // Only once it failed here: what broke may not have been the connection.
    else if (failed && AsyncResult.isSuccess(me)) reset();
  }, [me, failed, reset]);

  const code = (error as { code?: unknown } | null)?.code;
  const signedOut = connection?.state === "unauthorized" || code === "UNAUTHORIZED";
  // Back on a network, or back in the app: don't wait for the next try.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") refresh(connectionsAtom, meAtom(connectionId));
    };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [connectionId]);

  // The phone's own settings are in the way, which the message explains.
  const blocked = code === "LOCAL_NETWORK_DENIED";
  const away = !blocked && (connection?.state === "unreachable" || code === "SERVICE_UNAVAILABLE");
  const Icon = signedOut ? KeyRoundIcon : CloudOffIcon;
  const name = connection?.label ?? "this workspace";
  return (
    <div className="flex h-dvh flex-col bg-background">
      <div className="app-drag h-(--titlebar-height) shrink-0" />
      <div className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-5 px-6 pb-24 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl border border-border bg-card text-muted-foreground">
          <Icon className="size-6" />
        </span>
        <div className="flex flex-col gap-1.5">
          <h1 className="font-heading text-2xl">
            {signedOut ? `You're signed out of ${name}` : `Can't open ${name}`}
          </h1>
          <p className="text-sm text-muted-foreground">
            {signedOut
              ? "This device was signed out, or your membership ended. Ask for a new invite link to get back in."
              : away
                ? "Its computer may be off or asleep, or this device may be offline."
                : errorMessage(error)}
          </p>
          {!signedOut && (
            <p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
              Trying again by itself
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {!signedOut && (
            <Button
              variant="outline"
              onClick={() => {
                refresh(connectionsAtom, meAtom(connectionId));
                reset();
              }}
            >
              Try now
            </Button>
          )}
          <Link
            to="/"
            search={{ choose: true }}
            className={buttonVariants({ variant: signedOut ? "outline" : "ghost" })}
          >
            {signedOut ? "Join again" : "Other workspaces"}
          </Link>
        </div>
      </div>
    </div>
  );
}
