import Lenis from "lenis";
import { useEffect } from "react";
import { gsap, ScrollTrigger } from "./motion";

/**
 * Smooth, momentum-y scrolling driven by GSAP's ticker so ScrollTrigger reads the same position
 * every frame. Off for reduced motion: native scrolling, keys and touch stay as they are.
 */
export function SmoothScroll() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lenis = new Lenis({ lerp: 0.11, wheelMultiplier: 1, anchors: { offset: -72 } });
    lenis.on("scroll", ScrollTrigger.update);
    const tick = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, []);
  return null;
}
