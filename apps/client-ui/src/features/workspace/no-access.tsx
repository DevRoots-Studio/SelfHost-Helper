import { Link } from "@tanstack/react-router";
import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button, buttonVariants } from "../../components/ui";
import { useConnection } from "../../lib/broker/atoms";
import { refresh } from "../../lib/state/registry";
import { meAtom } from "./atoms";
import { useMe } from "./use-me";

/**
 * A member who can't see any apps yet (joined without a role, or their roles were taken away)
 * gets an explanation instead of pages that would all be refused.
 */
export function RequireAppAccess({
  connectionId,
  children,
}: {
  connectionId: string;
  children: ReactNode;
}) {
  const { me, can } = useMe(connectionId);
  const connection = useConnection(connectionId);
  if (can("PROJECT_VIEW")) return children;
  return (
    <div className="flex h-screen flex-col bg-background">
      <div className="app-drag h-(--titlebar-height) shrink-0" />
      <div className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-4 px-6 pb-24 text-center">
        <span className="flex size-10 items-center justify-center rounded-xl border border-border text-muted-foreground">
          <LockIcon className="size-5" />
        </span>
        <div className="flex flex-col gap-1.5">
          <h1 className="font-heading text-2xl">
            You've joined {connection?.label ?? "this workspace"}
          </h1>
          <p className="text-sm text-muted-foreground">
            Welcome, {me.displayName}. You don't have a role yet, so there's nothing to see here.
            Ask the owner to give you one. This page updates by itself.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => refresh(meAtom(connectionId))}>
            Check again
          </Button>
          <Link
            to="/"
            search={{ choose: true }}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Other workspaces
          </Link>
        </div>
      </div>
    </div>
  );
}
