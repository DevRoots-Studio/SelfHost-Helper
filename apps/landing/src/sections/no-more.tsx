import { useRef } from "react";
import { gsap, useMotion } from "../lib/motion";

const GONE = ["terminals", "process managers", "Dockerfiles", "reverse proxies"];

/**
 * Pinned: the page moves sideways through what you no longer have to learn, crossing each one
 * out as it passes the middle, and stops on the app running.
 */
export function NoMore() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    const track = q("[data-track]")[0] as HTMLElement;
    const distance = () => track.scrollWidth - window.innerWidth;

    const move = gsap.to(track, {
      x: () => -distance(),
      ease: "none",
      scrollTrigger: {
        trigger: root,
        start: "top top",
        end: () => `+=${distance()}`,
        pin: true,
        scrub: 0.8,
        invalidateOnRefresh: true,
      },
    });

    q("[data-gone]").forEach((item) => {
      const line = item.querySelector("[data-strike]");
      gsap
        .timeline({
          scrollTrigger: {
            trigger: item,
            containerAnimation: move,
            start: "center 62%",
            end: "center 38%",
            scrub: true,
          },
        })
        .fromTo(line, { scaleX: 0 }, { scaleX: 1, ease: "none" })
        .to(item, { opacity: 0.28, ease: "none" }, 0.3);
    });

    gsap.from(q("[data-final] > *"), {
      yPercent: 60,
      opacity: 0,
      stagger: 0.12,
      scrollTrigger: {
        trigger: q("[data-final]")[0],
        containerAnimation: move,
        start: "left 85%",
        end: "left 45%",
        scrub: true,
      },
    });
  }, ref);

  return (
    <section ref={ref} aria-labelledby="no-more" className="overflow-hidden border-y border-line">
      <h2 id="no-more" className="sr-only">
        No terminals, process managers, Dockerfiles or reverse proxies to learn
      </h2>
      <div className="flex h-svh items-center">
        <div
          data-track
          aria-hidden
          className="display flex w-max items-center gap-[0.45em] pr-[6vw] pl-[clamp(1rem,4vw,3rem)] text-[clamp(3.6rem,10vw,10rem)] whitespace-nowrap"
        >
          {GONE.map((word) => (
            <span key={word} data-gone className="relative inline-flex items-baseline gap-[0.22em]">
              <span className="text-dim">No</span>
              <span>{word}.</span>
              <span
                data-strike
                className="absolute top-[54%] -right-[0.1em] -left-[0.1em] h-[0.09em] origin-left rounded-full bg-db"
              />
            </span>
          ))}
          <span data-final className="inline-flex items-baseline gap-[0.22em] pl-[0.3em]">
            <span>Just</span>
            <span>your</span>
            <span>app,</span>
            <span className="inline-flex items-center gap-[0.18em] text-run">
              running
              <span className="relative inline-block size-[0.28em]">
                <span className="absolute inset-0 animate-ping rounded-full bg-run opacity-60" />
                <span className="absolute inset-0 rounded-full bg-run" />
              </span>
            </span>
          </span>
        </div>
      </div>
    </section>
  );
}
