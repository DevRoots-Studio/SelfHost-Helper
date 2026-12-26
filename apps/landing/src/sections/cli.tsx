import { useRef } from "react";
import { gsap, useMotion } from "../lib/motion";

/** Real commands; the full usage is in apps/cli's help.ts. */
const COMMANDS = [
  { verb: "install", usage: "selfhost install", note: "Sets it up to start when you log in." },
  { verb: "login", usage: "selfhost login", note: "Makes you its owner." },
  { verb: "deploy", usage: "selfhost deploy hello-app --wait", note: "Builds and starts an app." },
  { verb: "logs", usage: "selfhost logs hello-app -f", note: "Follows what it prints." },
  {
    verb: "tunnel",
    usage: "selfhost tunnel start hello-app --quick",
    note: "Gives it a public https link.",
  },
  { verb: "backups", usage: "selfhost backups create", note: "Saves the whole workspace." },
  { verb: "ui", usage: "selfhost ui", note: "Opens a full-screen dashboard in the terminal." },
];

/** "selfhost" holds still in the middle of the screen while its commands scroll past it. */
export function Cli() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    gsap.utils.toArray<HTMLElement>("[data-command]", root).forEach((row, i, all) => {
      const tl = gsap.timeline({
        defaults: { ease: "none" },
        scrollTrigger: { trigger: row, start: "top 67%", end: "top 17%", scrub: true },
      });
      tl.fromTo(row, { opacity: 0.16 }, { opacity: 1, duration: 0.3 }).to(row, { duration: 0.35 });
      if (i < all.length - 1) tl.to(row, { opacity: 0.16, duration: 0.3 });
    });
  }, ref);

  return (
    <section ref={ref} id="cli" aria-labelledby="cli-title" className="py-24 md:py-36">
      <div className="wrap">
        <div className="grid gap-6 md:grid-cols-2 md:gap-16">
          <h2 id="cli-title" className="title text-[clamp(2.2rem,4.4vw,4rem)]">
            Or skip the window and type.
          </h2>
          <p className="max-w-[44ch] text-[1.2rem] leading-normal text-dim md:pt-2">
            The command line comes inside the engine, one file, so a server needs nothing else.
          </p>
        </div>

        <div className="mt-24 flex items-start gap-[0.24em] text-[clamp(2.3rem,9.6vw,9.4rem)] md:mt-32">
          <span aria-hidden className="display sticky top-[calc(50svh-0.5em)] text-brand-soft">
            selfhost
          </span>
          <ul className="min-w-0 flex-1">
            {COMMANDS.map((command) => (
              <li key={command.verb} data-command className="pb-[0.62em] last:pb-0">
                <span aria-hidden className="display block">
                  {command.verb}
                </span>
                <span className="mt-4 block text-[clamp(0.95rem,1.3vw,1.2rem)] leading-normal">
                  <code className="mono block text-[0.9em] break-words">{command.usage}</code>
                  <span className="text-dim">{command.note}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
