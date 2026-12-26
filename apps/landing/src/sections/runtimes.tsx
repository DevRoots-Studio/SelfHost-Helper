import { useRef } from "react";
import { AND_THE_REST, RUNTIMES } from "../content/features";
import { ScrollTrigger, gsap, useMotion } from "../lib/motion";

function Row({ items, outline }: { items: string[]; outline?: boolean }) {
  // Two copies side by side, so moving by half the row loops without a seam.
  const all = [...items, ...items];
  return (
    <div data-row className="flex w-max">
      {all.map((item, i) => (
        <span
          key={`${item}-${i}`}
          className={`display flex items-center px-[0.35em] text-[clamp(3rem,8vw,7.5rem)] whitespace-nowrap ${
            outline ? "text-transparent [-webkit-text-stroke:1.5px_var(--color-dim)]" : ""
          }`}
        >
          {item}
          <span className="ml-[0.7em] inline-block size-[0.16em] rounded-full bg-current opacity-40" />
        </span>
      ))}
    </div>
  );
}

/** What it recognises, as two rows that drift in opposite directions and speed up with scrolling. */
export function Runtimes() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    const rows = gsap.utils.toArray<HTMLElement>("[data-row]", root);
    const loops = rows.map((row, i) =>
      gsap.fromTo(
        row,
        { xPercent: i % 2 ? -50 : 0 },
        { xPercent: i % 2 ? 0 : -50, duration: 38 + i * 8, ease: "none", repeat: -1 },
      ),
    );
    // Scrolling fast pushes the rows along, then they ease back to their own pace.
    ScrollTrigger.create({
      trigger: root,
      start: "top bottom",
      end: "bottom top",
      onUpdate: (self) => {
        const boost = 1 + Math.min(Math.abs(self.getVelocity()) / 400, 6);
        loops.forEach((loop) => {
          gsap.killTweensOf(loop, "timeScale");
          gsap.fromTo(
            loop,
            { timeScale: boost },
            { timeScale: 1, duration: 1.2, ease: "power2.out" },
          );
        });
      },
    });
    gsap.from(root.querySelectorAll("[data-copy] > *"), {
      y: 30,
      opacity: 0,
      stagger: 0.1,
      scrollTrigger: { trigger: root, start: "top 75%" },
    });
  }, ref);

  return (
    <section ref={ref} aria-labelledby="runtimes" className="overflow-hidden py-28 md:py-40">
      <div data-copy className="wrap grid gap-6 md:grid-cols-2 md:gap-16">
        <h2 id="runtimes" className="title text-[clamp(2.2rem,4.4vw,4rem)]">
          It knows what your app is.
        </h2>
        <p className="max-w-[44ch] text-[1.2rem] leading-[1.5] text-dim md:pt-3">
          It recognises Node.js, Python, Go, Java, .NET, Ruby, PHP, Rust and static sites, with
          their common frameworks. Each app gets the runtime it asks for, downloaded for it, so
          nothing needs installing on your computer first.
        </p>
      </div>
      <div className="mt-16 space-y-2 md:mt-24" aria-hidden>
        <Row items={RUNTIMES} />
        <Row items={AND_THE_REST} outline />
      </div>
      <p className="wrap mt-10 text-[1.05rem] text-dim">
        For a game server, a bot or your own tool, you say what it needs and how to start it.
      </p>
    </section>
  );
}
