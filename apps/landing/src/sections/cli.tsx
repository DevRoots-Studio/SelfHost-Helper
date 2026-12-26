import { useRef } from "react";
import { gsap, useMotion } from "../lib/motion";

/** Real commands from `selfhost help`; each note is that command's own help line. */
const SESSION = [
  { cmd: "selfhost install", note: "Install it for you: starts at login, no administrator needed" },
  { cmd: "selfhost apps add ./hello-app --wait", note: "Works out what it is, then deploys it" },
  {
    cmd: "selfhost tunnel start hello-app --quick",
    note: "A public https link, no account needed",
  },
  { cmd: "selfhost logs hello-app -f", note: "Follow what it prints" },
  { cmd: "selfhost ui", note: "The full-screen terminal dashboard" },
];

export function Cli() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    const tl = gsap.timeline({ scrollTrigger: { trigger: q("[data-term]")[0], start: "top 70%" } });
    tl.from(q("[data-term]"), { y: 60, opacity: 0, duration: 1 });
    q("[data-line]").forEach((line) => {
      const cmd = line.querySelector<HTMLElement>("[data-cmd]");
      const note = line.querySelector("[data-note]");
      if (!cmd) return;
      tl.set(line, { opacity: 1 })
        .from(cmd, {
          scrambleText: { text: "", chars: "lowerCase", speed: 0.6 },
          duration: 0.7,
          ease: "none",
        })
        .from(note, { opacity: 0, x: -8, duration: 0.4 }, "+=0.05");
    });
    tl.from(q("[data-copy] > *"), { y: 30, opacity: 0, stagger: 0.08 }, 0);
  }, ref);

  return (
    <section ref={ref} id="cli" aria-labelledby="cli-title" className="py-24 md:py-36">
      <div className="wrap grid gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-center lg:gap-20">
        <div data-copy>
          <h2 id="cli-title" className="title text-[clamp(2.2rem,4.4vw,4rem)]">
            Rather type it?
          </h2>
          <p className="mt-6 max-w-[40ch] text-[1.2rem] leading-normal text-dim">
            <code className="mono text-paper">selfhost</code> does everything the app does, from the
            command line. <code className="mono text-paper">selfhost ui</code> opens a full-screen
            dashboard in your terminal. It comes inside the single-file engine, so a server needs
            nothing else.
          </p>
        </div>
        <div data-term className="shot bg-ink-2">
          <div className="flex items-center gap-2 border-b border-line px-5 py-3.5">
            <span className="size-3 rounded-full bg-db/80" />
            <span className="size-3 rounded-full bg-deploy/80" />
            <span className="size-3 rounded-full bg-run/80" />
            <span className="mono ml-3 text-[0.85rem] text-faint">~</span>
          </div>
          <div className="mono space-y-4 overflow-x-auto p-6 text-[clamp(0.82rem,1.1vw,1rem)] leading-relaxed md:p-8">
            {SESSION.map((step) => (
              <div
                key={step.cmd}
                data-line
                className="[.js_&]:opacity-0 motion-reduce:!opacity-100"
              >
                <p className="whitespace-nowrap">
                  <span className="text-run select-none">$ </span>
                  <span data-cmd>{step.cmd}</span>
                </p>
                <p data-note className="pl-4 -indent-4 text-faint md:whitespace-nowrap">
                  # {step.note}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
