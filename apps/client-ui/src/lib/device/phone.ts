import { useSyncExternalStore } from "react";
import { platform } from "../platform";

/** Inside the Android app (apps/mobile, ADR-0061): touch, no window controls, no local engine. */
export const isMobileApp = (): boolean => platform() === "android";

/** Android's own line between phones and tablets, in dp. */
export const PHONE_BELOW = 600;

/**
 * Whether screens stack like a phone app's. By the screen's short side, so turning a phone or
 * opening its keyboard doesn't change the layout; by the window too, for a tablet's split screen.
 */
export function isPhoneSize(
  view: Pick<Window, "innerWidth" | "screen">,
  mobile = isMobileApp(),
): boolean {
  return (
    mobile &&
    (view.innerWidth < PHONE_BELOW || Math.min(view.screen.width, view.screen.height) < PHONE_BELOW)
  );
}

/** The phone layout, kept current: screens that stack, sheets instead of dialogs. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => isPhoneSize(window),
    () => false,
  );
}

/**
 * How long a toast about a failure stays: until it's closed on a computer; on a phone, where it
 * covers the screen's own buttons, long enough to read.
 */
export const failureToastTime = (): number => (isMobileApp() ? 10_000 : Infinity);

/** The narrowest screen the layout is made for, in dp: a small phone, or a large display size. */
export const NARROWEST = 320;

/**
 * Before first paint (inline in the HTML shell, after the app's shell made `window.selfhost`), and
 * whenever the window changes:
 * - `data-touch` in the mobile app and `data-phone` on phones, for the `touch:` and `phone:`
 *   variants (styles/device.css).
 * - `--text-scale`, the system's text size. It scales the root size, so buttons and rows grow with
 *   their text; and only as far as leaves the layout its narrowest width, so nothing is squeezed.
 *   Text size in Settings → Appearance goes further, for who wants it.
 */
export const DEVICE_BOOT_SCRIPT = `(function(){var s=window.selfhost;if(!s||s.platform!=="android")return;var r=document.documentElement;r.setAttribute("data-touch","");function f(){var w=Math.min(innerWidth,screen.width,screen.height);r.toggleAttribute("data-phone",w<${PHONE_BELOW});var t=s.textScale?s.textScale():1;r.style.setProperty("--text-scale",String(Math.max(0.85,Math.min(t,w/${NARROWEST}))))}f();addEventListener("resize",f)})()`;
