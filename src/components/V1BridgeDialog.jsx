import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** The bridge's state from the main process, kept live. */
export function useV1Bridge() {
  const [state, setState] = useState(null);
  useEffect(() => {
    let alive = true;
    window.api.getBridgeState?.().then((s) => alive && setState(s));
    const unsub = window.api.onBridgeStatus?.((s) => setState(s));
    return () => {
      alive = false;
      unsub?.();
    };
  }, []);
  return [state, setState];
}

const CHANGES = [
  "Your apps keep running the same way: V1 brings them over with their settings, groups and start commands.",
  "Apps can also run in Docker, and people you invite can use them from their own computer.",
  "Your v0 data is backed up first and never changed, so you can go back to v0.",
];

/**
 * "SelfHost Helper V1 is available" (ADR-0017): shown once V1 is out, until the person picks
 * Upgrade or Stay on v0. Staying keeps v0's updates coming; Settings → Updates can change it.
 */
export default function V1BridgeDialog() {
  const navigate = useNavigate();
  const [state, setState] = useV1Bridge();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  // Closed without choosing: ask again the next time the app opens.
  const [later, setLater] = useState(false);

  if (!state?.v1Version || state.choice || later) return null;

  const run = async (kind, action) => {
    setBusy(kind);
    setError(null);
    try {
      const next = await action();
      setState(next);
      if (kind === "upgrade" && next?.downloading) navigate("/settings/updates");
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && busy === null && setLater(true)}>
      <DialogContent className="sm:max-w-130">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            SelfHost Helper V1 is available
          </DialogTitle>
          <DialogDescription>
            V1 ({state.v1Version}) is a rebuilt SelfHost Helper. Upgrading is up to you: you can
            stay on v0, which keeps getting fixes.
          </DialogDescription>
        </DialogHeader>
        <ul className="grid gap-2 py-2 text-sm text-muted-foreground">
          {CHANGES.map((line) => (
            <li key={line} className="flex gap-2">
              <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-primary/70" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
        {!state.canSelfUpdate && (
          <p className="text-xs text-muted-foreground">
            This install can’t update itself: Upgrade opens V1’s download page.
          </p>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() => run("stay", () => window.api.stayOnV0())}
          >
            {busy === "stay" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Stay on v0
          </Button>
          <Button
            disabled={busy !== null}
            onClick={() => run("upgrade", () => window.api.upgradeToV1())}
          >
            {busy === "upgrade" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Upgrade to V1
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
