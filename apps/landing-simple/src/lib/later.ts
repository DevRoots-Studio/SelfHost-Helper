import { useEffect, useState } from "react";

/** Runs things a moment later, and drops what's still waiting when the page goes away. */
export function useLater() {
  const [timers] = useState(() => new Set<number>());
  useEffect(() => () => timers.forEach((timer) => clearTimeout(timer)), [timers]);
  return (run: () => void, ms: number) => {
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
  };
}
