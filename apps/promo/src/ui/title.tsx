import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { leave } from "./motion";
import { Card } from "./words";

/** A feature's opening words; from `until` the camera goes through them to what's behind. */
export function Title({ until, children }: { until: number; children: ReactNode }) {
  const frame = useCurrentFrame();
  const away = leave(frame, until, 7);
  if (away >= 1) return null;
  return (
    <Card
      style={{
        scale: 1 + frame * 0.001 + away * 1.4,
        opacity: 1 - away,
        filter: away > 0 ? `blur(${away * 16}px)` : undefined,
      }}
    >
      {children}
    </Card>
  );
}
