import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { goBack } from "../../../lib/device/back";
import { followKeyboard } from "../../../lib/device/keyboard";
import { isMobileApp } from "../../../lib/device/phone";

/**
 * What the page does on a phone, rendered once, in the root. The back button closes what's open,
 * steps back in the screen, goes up to the workspace's home, and leaves the app from there; the
 * field being typed in stays above the keyboard.
 */
export function PhoneBehaviour() {
  const router = useRouter();
  useEffect(() => (isMobileApp() ? followKeyboard() : undefined), []);
  useEffect(() => {
    window.selfhost?.onBack?.(() => {
      if (goBack()) return true;
      const { pathname, search } = router.state.location;
      const app = /^\/w\/([^/]+)\/p\//.exec(pathname);
      if (app) {
        void router.navigate({ to: "/w/$connectionId", params: { connectionId: app[1]! } });
        return true;
      }
      // The workspace picker, opened from a workspace: back to it.
      if (
        pathname === "/" &&
        (search as { choose?: boolean }).choose &&
        router.history.canGoBack()
      ) {
        router.history.back();
        return true;
      }
      return false;
    });
  }, [router]);
  return null;
}
