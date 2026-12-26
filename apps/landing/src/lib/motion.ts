import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import { MorphSVGPlugin } from "gsap/MorphSVGPlugin";
import { ScrambleTextPlugin } from "gsap/ScrambleTextPlugin";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

// Plugins only exist in the browser; prerendering imports this module on the server too.
if (typeof window !== "undefined") {
  gsap.registerPlugin(
    useGSAP,
    ScrollTrigger,
    SplitText,
    DrawSVGPlugin,
    MorphSVGPlugin,
    ScrambleTextPlugin,
  );
  gsap.defaults({ ease: "expo.out", duration: 1 });
  // Tells the inline script in routes/__root.tsx that the bundle arrived, however late.
  document.documentElement.classList.add("js");
  document.documentElement.dataset.motion = "ready";
}

export { gsap, ScrollTrigger, SplitText, useGSAP };

/**
 * Runs `build` only for people who are fine with motion. Everyone else gets the finished page:
 * whatever started hidden for the intro ([data-intro]) is shown as it is.
 */
export function useMotion(
  build: (context: { root: HTMLElement }) => void | (() => void),
  scope: React.RefObject<HTMLElement | null>,
) {
  useGSAP(
    () => {
      const root = scope.current;
      if (!root) return;
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => build({ root }));
      mm.add("(prefers-reduced-motion: reduce)", () => {
        const hidden = root.querySelectorAll("[data-intro]");
        if (hidden.length) gsap.set(hidden, { visibility: "visible" });
      });
      return () => mm.revert();
    },
    { scope },
  );
}
