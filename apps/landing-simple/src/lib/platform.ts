import { useSyncExternalStore } from "react";

export type Platform = "windows" | "mac" | "linux";

/** The desktop system a browser runs on, or null on phones, tablets and anything unknown. */
export function detectPlatform(userAgent: string, touchPoints: number): Platform | null {
  if (/Android|iPhone|iPad|iPod/i.test(userAgent)) return null;
  // An iPad asks for desktop pages by calling itself a Mac, but no Mac has a touch screen.
  if (/Macintosh/i.test(userAgent)) return touchPoints > 1 ? null : "mac";
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Linux|X11/i.test(userAgent)) return "linux";
  return null;
}

const never = () => () => {};

/** The visitor's system. Null in the prerendered page, so the HTML suits everyone. */
export function usePlatform(): Platform | null {
  return useSyncExternalStore(
    never,
    () => detectPlatform(navigator.userAgent, navigator.maxTouchPoints),
    () => null,
  );
}
