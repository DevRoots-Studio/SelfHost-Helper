import { useEffect, useState } from "react";
import { formatDuration } from "./format";

/**
 * A value with its units set smaller and muted, so the number reads first (N2):
 * "111 MB", "1m 26s", "0.5%".
 */
export function Measure({ text }: { text: string }) {
  if (!/\d/.test(text)) return <>{text}</>;
  return (
    <>
      {text.split(/(\d[\d.,]*)/).map((part, i) =>
        !part ? null : /^\d/.test(part) ? (
          <span key={i}>{part}</span>
        ) : (
          <span key={i} className="text-[0.55em] font-normal text-muted-foreground">
            {part}
          </span>
        ),
      )}
    </>
  );
}

/** "Up for" moves on its own, every second, between stats polls (S2). */
export function Uptime({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <Measure text={formatDuration(now - since)} />;
}
