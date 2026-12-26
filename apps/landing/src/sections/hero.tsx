import { useRef } from "react";
import { LogoTile } from "../components/brand/logo";
import { DownloadButton } from "../components/ui/download-button";
import { LINKS } from "../content/site";
import { SplitText, gsap, useMotion } from "../lib/motion";

/** The words the slot rolls through before it settles. Colors follow the feature palette. */
const ROLL = [
  { word: "Node.js", color: "var(--color-run)" },
  { word: "Python", color: "var(--color-link)" },
  { word: "Go", color: "var(--color-seal)" },
  { word: "Rust", color: "var(--color-db)" },
  { word: ".NET", color: "var(--color-link)" },
  { word: "Java", color: "var(--color-deploy)" },
  { word: "PHP", color: "var(--color-seal)" },
  { word: "Ruby", color: "var(--color-db)" },
  { word: "anything.", color: "var(--color-paper)" },
];

export function Hero() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    gsap.set(q("[data-intro]"), { visibility: "visible" });

    const split = SplitText.create(q("[data-host]"), { type: "chars", mask: "chars" });
    const slot = q("[data-slot]")[0] as HTMLElement;
    const words = q("[data-roll]") as HTMLElement[];
    // Without scripts the reel rests on its last word; the intro starts it from the first.
    gsap.set(q("[data-reel]"), { y: 0 });
    const tl = gsap.timeline({ delay: 0.15 });

    tl.from(split.chars, { yPercent: 115, rotate: 10, duration: 1.1, stagger: 0.06 })
      .from(
        q("[data-tile]"),
        { scale: 0, rotate: -160, duration: 1.4, ease: "elastic.out(1, 0.55)" },
        0.35,
      )
      .from(slot, { yPercent: 115, duration: 1 }, 0.3);

    // Roll through the runtimes: each one holds for a beat, the slot resizes to fit it.
    words.forEach((word, i) => {
      if (i === 0) {
        tl.set(slot, { width: word.offsetWidth }, 0);
        return;
      }
      const at = 0.9 + i * 0.42;
      tl.to(q("[data-reel]"), { y: -word.offsetTop, duration: 0.55, ease: "expo.inOut" }, at);
      tl.to(slot, { width: word.offsetWidth, duration: 0.55, ease: "expo.inOut" }, at);
    });
    tl.set(slot, { width: "auto" });

    tl.from(q("[data-rise]"), { y: 40, autoAlpha: 0, duration: 1.1, stagger: 0.1 }, 1.2).from(
      q("[data-rule]"),
      { scaleX: 0, transformOrigin: "left", duration: 1.6, ease: "expo.inOut" },
      1.1,
    );

    // The tile keeps bobbing, gently, once it has landed.
    gsap.to(q("[data-tile]"), {
      y: -10,
      rotate: 6,
      duration: 2.4,
      ease: "sine.inOut",
      yoyo: true,
      repeat: -1,
      delay: 1.8,
    });

    // Leaving the hero: the headline drifts up and apart.
    gsap.to(q("[data-headline]"), {
      yPercent: -18,
      opacity: 0.25,
      ease: "none",
      scrollTrigger: { trigger: root, start: "top top", end: "bottom top", scrub: true },
    });
  }, ref);

  return (
    <section ref={ref} id="top" className="relative pt-[8.5rem] pb-16 md:pt-44 md:pb-24">
      <div className="wrap">
        <h1 className="sr-only">Host anything on your own computer with SelfHost Helper</h1>
        <div data-headline aria-hidden className="display text-[clamp(4.6rem,21vw,17rem)]">
          <div className="flex items-center gap-[0.06em]">
            <span data-host data-intro>
              Host
            </span>
            <span data-tile data-intro className="inline-block w-[0.72em] translate-y-[0.04em]">
              <LogoTile className="block w-full drop-shadow-[0_24px_30px_rgba(0,0,0,0.5)]" />
            </span>
          </div>
          <div className="-mt-[0.1em] overflow-hidden">
            <span
              data-slot
              data-intro
              className="relative inline-block h-[1.08em] overflow-hidden align-top whitespace-nowrap"
            >
              <span
                data-reel
                className="flex flex-col gap-[0.4em]"
                style={{ transform: `translateY(${-(ROLL.length - 1) * 1.48}em)` }}
              >
                {ROLL.map(({ word, color }) => (
                  <span
                    key={word}
                    data-roll
                    className="block h-[1.08em] w-max leading-[1.08]"
                    style={{ color }}
                  >
                    {word}
                  </span>
                ))}
              </span>
            </span>
          </div>
        </div>

        <div data-rule data-intro className="mt-12 h-px bg-line md:mt-16" />

        <div className="mt-8 grid gap-8 md:mt-10 md:grid-cols-[1fr_auto] md:items-end">
          <p
            data-rise
            data-intro
            className="max-w-[34ch] text-[clamp(1.25rem,2vw,1.6rem)] leading-[1.3] text-paper"
          >
            Run your apps on your own computer, keep them running, and share them, without becoming
            a sysadmin first.
          </p>
          <div data-rise data-intro className="flex flex-wrap gap-3">
            <DownloadButton />
            <a href={LINKS.repo} className="btn btn-ghost">
              View on GitHub
            </a>
          </div>
        </div>
        <p data-rise data-intro className="mt-6 text-[0.95rem] text-dim">
          Free for Windows, macOS and Linux. Source-available.
        </p>
      </div>
    </section>
  );
}
