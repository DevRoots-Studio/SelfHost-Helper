import { useRef } from "react";
import { Wordmark } from "../components/brand/logo";
import { DownloadButton } from "../components/ui/download-button";
import { GitHub } from "../components/ui/icons";
import { LINKS } from "../content/site";
import { ScrollTrigger, gsap, useMotion } from "../lib/motion";

const ITEMS = [
  { href: "#features", label: "Features" },
  { href: "#how", label: "How it works" },
  { href: "#cli", label: "CLI" },
  { href: "#download", label: "Download" },
];

/** Slides away while you read down the page and comes back as soon as you scroll up. */
export function Nav() {
  const ref = useRef<HTMLElement>(null);
  useMotion(({ root }) => {
    const hide = gsap
      .to(root, { yPercent: -110, duration: 0.45, ease: "power3.inOut", paused: true })
      .progress(0);
    ScrollTrigger.create({
      start: 120,
      end: "max",
      onUpdate: (self) =>
        self.direction === 1 && !root.querySelector(":focus-visible")
          ? hide.play()
          : hide.reverse(),
      onLeaveBack: () => hide.reverse(),
    });
    // Tabbing into the header brings it back.
    const show = () => hide.reverse();
    root.addEventListener("focusin", show);
    return () => root.removeEventListener("focusin", show);
  }, ref);

  return (
    <header ref={ref} className="fixed inset-x-0 top-0 z-50 bg-ink/80 backdrop-blur-md">
      <div className="wrap flex h-[4.5rem] items-center justify-between gap-6 border-b border-line">
        <a href="#top" aria-label="SelfHost Helper, back to top">
          <Wordmark />
        </a>
        <nav aria-label="Sections" className="hidden md:block">
          <ul className="flex gap-8 text-[1.02rem] text-dim">
            {ITEMS.map((item) => (
              <li key={item.href}>
                <a href={item.href} className="transition-colors hover:text-paper">
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex items-center gap-2">
          <a
            href={LINKS.repo}
            className="grid size-10 place-items-center rounded-full text-dim transition-colors hover:text-paper"
            aria-label="SelfHost Helper on GitHub"
          >
            <GitHub className="size-5" />
          </a>
          <DownloadButton className="btn-sm hidden sm:inline-flex" />
        </div>
      </div>
    </header>
  );
}
