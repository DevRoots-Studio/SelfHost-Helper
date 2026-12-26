import type { ReactNode } from "react";

/** What a room's things tell you, read out as it changes. It keeps its height, so nothing jumps. */
export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="note" aria-live="polite">
      {children}
    </p>
  );
}
