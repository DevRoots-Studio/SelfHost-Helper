import { useRouterState } from "@tanstack/react-router";
import { CloudOffIcon, KeyRoundIcon } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { Skeleton } from "../../../components/ui";
import { useConnection } from "../../../lib/broker/atoms";

/**
 * The workspace on a phone: one screen at a time, each with its own bar (`ScreenBar`), and a line
 * under the status bar while the engine can't be reached.
 */
export function PhoneShell({
  connectionId,
  children,
}: {
  connectionId: string;
  children: ReactNode;
}) {
  // An app's tabs are one screen: only going to another place slides in.
  const place = useRouterState({
    select: (s) => s.location.pathname.split("/").slice(0, 5).join("/"),
  });
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background pt-(--safe-top)">
      <Suspense fallback={null}>
        <ConnectionLine connectionId={connectionId} />
      </Suspense>
      <main
        key={place}
        className="flex min-h-0 flex-1 animate-screen-in flex-col motion-reduce:animate-none"
      >
        {children}
      </main>
    </div>
  );
}

/** Says why what's on screen may be old. */
function ConnectionLine({ connectionId }: { connectionId: string }) {
  const connection = useConnection(connectionId);
  if (!connection || connection.state === "connected") return null;
  const away = connection.state === "unreachable";
  const Icon = away ? CloudOffIcon : KeyRoundIcon;
  return (
    <p
      role="status"
      className="flex shrink-0 items-center justify-center gap-2 bg-warning/10 px-4 py-2 text-center text-xs text-warning-foreground"
    >
      <Icon className="size-3.5 shrink-0" />
      {away
        ? `Can't reach ${connection.label}. Trying again…`
        : "This device was signed out. Join again with a new invite link."}
    </p>
  );
}

/** While a workspace opens: a bar, a title and a few apps, where they'll be. */
export function PhoneSkeleton() {
  return (
    <div className="flex h-dvh flex-col bg-background pt-(--safe-top)" aria-busy="true">
      <div className="flex h-14 shrink-0 items-center gap-2 px-4">
        <Skeleton className="size-6" />
        <Skeleton className="h-4 w-36" />
      </div>
      <div className="flex flex-col gap-5 px-4 pt-2">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-3.5 w-40" />
        </div>
        <Skeleton className="h-56 rounded-2xl" />
      </div>
    </div>
  );
}
