import { useAtomValue } from "@effect/atom-react";
import { XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../components/ui";
import { openSettings } from "../settings/settings-state";
import { markPhoneAppSeen, phoneAppSeenAtom } from "./phone-app";
import { PhoneScene } from "./phone-scene";

/** Long enough for the workspace to settle, so the card doesn't arrive with everything else. */
const ARRIVES_AFTER = 1500;

/**
 * Says once that there's a phone app: a card in the corner that takes no focus and blocks
 * nothing. Any answer puts it away for good; Settings → Phone app has the same and more.
 */
export function PhoneAppNotice() {
  const seen = useAtomValue(phoneAppSeenAtom);
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (seen) return;
    const timer = setTimeout(() => setArrived(true), ARRIVES_AFTER);
    return () => clearTimeout(timer);
  }, [seen]);
  return arrived && !seen ? <Card /> : null;
}

function Card() {
  const card = useRef<HTMLElement>(null);
  const [leaving, setLeaving] = useState(false);

  // Toasts share this corner: they stack above the card (components/ui/toaster.tsx).
  useLayoutEffect(() => {
    const root = document.documentElement;
    const observer = new ResizeObserver(() =>
      root.style.setProperty("--notice-height", `${card.current?.offsetHeight ?? 0}px`),
    );
    observer.observe(card.current!);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--notice-height");
    };
  }, []);

  // Not on transitionend: it never comes if the window is hidden or motion is off.
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(markPhoneAppSeen, 150);
    return () => clearTimeout(timer);
  }, [leaving]);

  return (
    <section
      ref={card}
      aria-labelledby="phone-app-notice"
      data-leaving={leaving || undefined}
      className="app-no-drag fixed right-4 bottom-4 z-40 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl transition-[translate,opacity] duration-200 ease-drawer data-leaving:translate-y-2 data-leaving:opacity-0 data-leaving:duration-150 data-leaving:ease-out motion-reduce:transition-opacity motion-reduce:data-leaving:translate-y-0 starting:translate-y-4 starting:opacity-0 motion-reduce:starting:translate-y-0"
    >
      <div className="border-b border-border bg-muted/50 short:hidden">
        <PhoneScene />
      </div>
      <div className="flex flex-col gap-1 px-4 pt-3.5">
        <h2 id="phone-app-notice" className="pe-6 font-heading text-xl leading-tight">
          Now on your phone, too
        </h2>
        <p className="text-sm text-pretty text-muted-foreground">
          Start your apps, read their console and fix a file from the new Android app.
        </p>
      </div>
      <div className="flex gap-2 px-4 pt-3 pb-4">
        <Button
          size="sm"
          onClick={() => {
            setLeaving(true);
            openSettings("phone-app");
          }}
        >
          Get the app
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setLeaving(true)}>
          Not now
        </Button>
      </div>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label="Close"
        className="absolute top-2 right-2"
        onClick={() => setLeaving(true)}
      >
        <XIcon />
      </Button>
    </section>
  );
}
