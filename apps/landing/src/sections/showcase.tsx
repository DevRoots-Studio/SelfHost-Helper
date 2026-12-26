import { useRef } from "react";
import { gsap, useMotion } from "../lib/motion";

const PARTS = [
  "Live CPU and memory, with history",
  "The console",
  "A code editor with search",
  "Git",
  "Every deployment, with its errors in plain words",
];

/** The app itself: the screenshot tilts up and opens out to full width as you reach it. */
export function Showcase() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    gsap.fromTo(
      q("[data-frame]"),
      { rotateX: 28, scale: 0.78, y: 60 },
      {
        rotateX: 0,
        scale: 1,
        y: 0,
        ease: "none",
        scrollTrigger: {
          trigger: q("[data-frame]")[0],
          start: "top 95%",
          end: "top 20%",
          scrub: 0.8,
        },
      },
    );
    gsap.from(q("[data-part]"), {
      y: 24,
      opacity: 0,
      stagger: 0.08,
      scrollTrigger: { trigger: q("[data-parts]")[0], start: "top 85%" },
    });
  }, ref);

  return (
    <section ref={ref} aria-labelledby="showcase" className="py-24 md:py-36">
      <div className="wrap">
        <h2
          id="showcase"
          className="title mx-auto max-w-[16ch] text-center text-[clamp(2.2rem,5vw,4.6rem)]"
        >
          Your whole app in one window.
        </h2>
        <div className="mt-14 [perspective:1600px] md:mt-20">
          <div data-frame className="shot origin-top will-change-transform">
            <img
              src="/shots/overview.png"
              alt="An app's Overview in SelfHost Helper: live CPU and memory charts, its setup, recent deployments and the console"
              className="w-full"
            />
          </div>
        </div>
        <ul data-parts className="mt-12 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-5">
          {PARTS.map((part) => (
            <li
              key={part}
              data-part
              className="border-t border-line pt-4 text-[1.1rem] leading-snug"
            >
              {part}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
