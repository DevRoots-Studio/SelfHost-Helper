import { useEffect } from "react";

/**
 * Switches off the rooms still below the screen, and each one's light on when you get there. Only
 * scripts ever switch a room off, so without them, or with reduced motion, the house is simply lit.
 */
export function useLights() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rooms = [...document.querySelectorAll<HTMLElement>("[data-room]")].filter(
      (room) => room.getBoundingClientRect().top > innerHeight,
    );
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          (target as HTMLElement).dataset.light = "on";
          observer.unobserve(target);
        }
      },
      { rootMargin: "0px 0px -30% 0px" },
    );
    for (const room of rooms) {
      room.dataset.light = "off";
      observer.observe(room);
    }
    return () => {
      observer.disconnect();
      for (const room of rooms) delete room.dataset.light;
    };
  }, []);
}
