import { cn } from "../../lib/cn";

/** A placeholder shape while something loads for the first time. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-accent", className)} />;
}
