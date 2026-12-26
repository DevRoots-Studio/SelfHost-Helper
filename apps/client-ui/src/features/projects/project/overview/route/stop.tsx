import { XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../../../lib/cn";
import type { LinkState } from "./link-state";

const DISC: Record<LinkState, string> = {
  on: "border-success/50 bg-success/10 text-success-foreground",
  busy: "border-primary/50 bg-primary/10 text-primary",
  broken: "border-destructive/50 bg-destructive/10 text-destructive-foreground",
  off: "border-border bg-background text-muted-foreground",
};

/**
 * One place on the way to the app: its sign, what's there, and the wire to the next one. Stops
 * run left to right, or top to bottom when there isn't room.
 */
export function Stop({
  icon,
  label,
  state,
  wire,
  children,
}: {
  icon: ReactNode;
  label: ReactNode;
  state: LinkState;
  /** The wire to the next stop; the last one has none. */
  wire?: { state: LinkState; flowing: boolean };
  children: ReactNode;
}) {
  return (
    <li className="group/stop flex min-w-0 gap-4 @3xl:flex-col">
      <div aria-hidden="true" className="flex flex-col items-center @3xl:flex-row">
        <span
          className={cn(
            "grid size-12 shrink-0 place-items-center rounded-full border [&_svg]:size-5",
            DISC[state],
          )}
        >
          {icon}
        </span>
        {wire && <Wire {...wire} />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-1 pb-7 group-last/stop:pb-0 @3xl:pt-0 @3xl:pe-6 @3xl:pb-0">
        <h3 className="truncate text-xs text-muted-foreground">{label}</h3>
        {children}
      </div>
    </li>
  );
}

const WIRE: Record<LinkState, string> = {
  on: "bg-success/45",
  busy: "text-primary",
  broken: "text-destructive/70",
  off: "text-muted-foreground/40",
};

/** Whole when it works, dashed when there's nothing to carry, crossed out when it's broken. */
function Wire({ state, flowing }: { state: LinkState; flowing: boolean }) {
  return (
    <span
      className={cn(
        "relative min-h-6 w-0.5 flex-1 overflow-clip [overflow-clip-margin:12px] @3xl:h-0.5 @3xl:min-h-0 @3xl:w-auto",
        WIRE[state],
        state !== "on" && "route-dashes",
        state === "busy" && "animate-pulse",
      )}
    >
      {state === "on" && flowing && (
        <span className="absolute inset-0 overflow-hidden motion-reduce:hidden">
          <span className="route-flow absolute inset-0" />
        </span>
      )}
      {state === "broken" && (
        <span className="absolute top-1/2 left-1/2 grid size-5 -translate-1/2 place-items-center rounded-full bg-card text-destructive-foreground">
          <XIcon className="size-4" />
        </span>
      )}
    </span>
  );
}
