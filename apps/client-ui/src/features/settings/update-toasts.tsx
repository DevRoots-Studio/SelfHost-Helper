import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useUpdates } from "../../lib/updates";

/**
 * A toast when an update is ready to restart into, or (installs by hand) ready to download:
 * the news arrives while people are somewhere else. Once per version per session; the Settings
 * row is where a check they started reports its result.
 */
export function UpdateToasts() {
  const { state, install } = useUpdates();
  const told = useRef(new Set<string>());
  useEffect(() => {
    if (state.kind === "ready") {
      const key = `ready:${state.version}`;
      if (told.current.has(key)) return;
      told.current.add(key);
      toast.success(`SelfHost Helper ${state.version} is ready`, {
        id: "update",
        description: "It installs when you restart.",
        duration: Infinity,
        closeButton: true,
        action: { label: "Restart now", onClick: install },
      });
    } else if (state.kind === "available" && state.mode === "manual") {
      const key = `available:${state.version}`;
      if (told.current.has(key)) return;
      told.current.add(key);
      toast.info(`SelfHost Helper ${state.version} is available`, {
        id: "update",
        duration: Infinity,
        closeButton: true,
        action: { label: "Download", onClick: install },
      });
    }
  }, [state, install]);
  return null;
}
