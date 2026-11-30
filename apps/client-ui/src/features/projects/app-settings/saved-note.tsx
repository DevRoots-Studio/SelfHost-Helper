import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * W3: a setting that saves on its own says "Saved" beside its name for a moment. The region is
 * on the page before it speaks, so screen readers hear it too.
 */
export function useSavedNote() {
  const [setting, setSetting] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    is: (name: string) => setting === name,
    show: (name: string) => {
      clearTimeout(timer.current);
      setSetting(name);
      timer.current = setTimeout(() => setSetting(null), 2000);
    },
  };
}

/** A setting's title with its "Saved" note. */
export function Titled({ saved, children }: { saved: boolean; children: ReactNode }) {
  return (
    <span className="flex items-baseline gap-2">
      {children}
      <span role="status" className="text-xs font-normal text-muted-foreground">
        {saved ? "Saved" : ""}
      </span>
    </span>
  );
}
