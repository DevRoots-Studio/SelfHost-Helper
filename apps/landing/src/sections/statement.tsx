import { useRef, type ReactNode } from "react";
import { SplitText, gsap, useMotion } from "../lib/motion";

/** A highlighted phrase: its letters take on the color as you scroll past. */
function Mark({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span data-mark style={{ "--mark": color, color } as React.CSSProperties}>
      {children}
    </span>
  );
}

/** The whole product in one sentence, read word by word as the page scrolls. */
export function Statement() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    const text = q("[data-text]")[0] as HTMLElement;
    const split = SplitText.create(text, { type: "words, chars" });
    const trigger = { trigger: text, start: "top 80%", end: "bottom 45%", scrub: 0.6 };

    gsap.fromTo(
      split.words,
      { opacity: 0.16 },
      { opacity: 1, ease: "none", stagger: 0.1, scrollTrigger: trigger },
    );
    q("[data-mark]").forEach((mark) => {
      const chars = split.chars.filter((c) => mark.contains(c));
      gsap.fromTo(
        chars,
        { color: "var(--color-paper)" },
        {
          color: "var(--mark)",
          ease: "none",
          stagger: 0.05,
          scrollTrigger: { trigger: mark, start: "top 75%", end: "top 50%", scrub: 0.6 },
        },
      );
    });
  }, ref);

  return (
    <section ref={ref} className="py-28 md:py-44">
      <div className="wrap">
        <h2 className="sr-only">What it does</h2>
        <p
          data-text
          className="title max-w-[22ch] text-[clamp(2.1rem,5.6vw,5.4rem)] leading-[1.04]"
        >
          Point it at <Mark color="var(--color-brand-soft)">a folder</Mark> or{" "}
          <Mark color="var(--color-brand-soft)">a Git link</Mark>. It works out what the app is,
          downloads what it needs, <Mark color="var(--color-brand-soft)">runs it</Mark>,{" "}
          <Mark color="var(--color-brand-soft)">brings it back</Mark> when it crashes, and helps you
          put it <Mark color="var(--color-brand-soft)">on the internet</Mark>.
        </p>
      </div>
    </section>
  );
}
