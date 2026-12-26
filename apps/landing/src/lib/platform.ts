import { useEffect, useState } from "react";
import type { Platform } from "../content/site";

/** The visitor's desktop system, guessed from the browser after it loads (null on phones). */
export function usePlatform(): Platform | null {
  const [platform, setPlatform] = useState<Platform | null>(null);
  useEffect(() => {
    const ua = navigator.userAgent;
    if (/Android|iPhone|iPad|iPod/i.test(ua)) return;
    // An iPad asks for desktop pages by calling itself a Mac, but no Mac has a touch screen.
    if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return;
    if (/Windows/i.test(ua)) setPlatform("windows");
    else if (/Mac OS X|Macintosh/i.test(ua)) setPlatform("mac");
    else if (/Linux|X11/i.test(ua)) setPlatform("linux");
  }, []);
  return platform;
}
