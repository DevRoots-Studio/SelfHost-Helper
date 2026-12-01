import { cn } from "../../lib/cn";

/**
 * A placeholder shape while something loads for the first time (the look is `@utility skeleton`
 * in styles/theme.css). Size it like the content it stands in for, so nothing jumps.
 */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("skeleton rounded-md", className)} />;
}

/** Lines of text; the last one is shorter, as a paragraph's usually is. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-2", className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn("h-3.5", i === lines - 1 && lines > 1 && "w-3/5")} />
      ))}
    </div>
  );
}
