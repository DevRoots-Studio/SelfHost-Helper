import { useRef } from "react";
import { gsap, useMotion } from "../lib/motion";

/** The folder you start with: the same hello-app the screenshot shows running. */
function Source() {
  return (
    <div className="mono flex h-full flex-col justify-center gap-8 bg-ink-2 p-[clamp(1.25rem,4vw,3.5rem)] text-[clamp(0.8rem,1.15vw,1.05rem)] leading-[1.7]">
      <div>
        <p className="text-paper">hello-app/</p>
        <p className="text-dim">├─ package.json</p>
        <p className="text-dim">├─ server.js</p>
        <p className="text-dim">└─ public/</p>
      </div>
      <div className="max-w-[36ch] rounded-xl border border-line bg-ink p-5">
        <p className="mb-2 text-faint">package.json</p>
        <p>{"{"}</p>
        <p className="pl-4">
          <span className="text-link">"name"</span>: <span className="text-run">"hello-app"</span>,
        </p>
        <p className="pl-4">
          <span className="text-link">"scripts"</span>: {"{"}
        </p>
        <p className="pl-8">
          <span className="text-link">"start"</span>:{" "}
          <span className="text-run">"node server.js"</span>
        </p>
        <p className="pl-4">{"}"}</p>
        <p>{"}"}</p>
      </div>
    </div>
  );
}

/**
 * Pinned on wide screens: a seam slides across one frame, from the folder you point it at to
 * the same app running. On phones the two views stack, with the same captions.
 */
export function Seam() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    const mm = gsap.matchMedia();
    mm.add("(min-width: 768px)", () => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: q("[data-stage]")[0],
          start: "center center",
          end: "+=140%",
          pin: root,
          scrub: 0.8,
        },
      });
      tl.fromTo(
        q("[data-result]"),
        { clipPath: "inset(0 0 0 100%)" },
        { clipPath: "inset(0 0 0 0%)", ease: "none" },
      )
        .fromTo(q("[data-line]"), { left: "100%" }, { left: "0%", ease: "none" }, 0)
        .fromTo(q("[data-result] img"), { scale: 1.12 }, { scale: 1, ease: "none" }, 0)
        .to(q("[data-cap-before]"), { opacity: 0.35, ease: "none" }, 0.5)
        .fromTo(q("[data-cap-after]"), { opacity: 0.35 }, { opacity: 1, ease: "none" }, 0.5);
    });
  }, ref);

  return (
    <section
      ref={ref}
      id="how"
      aria-labelledby="seam"
      className="py-24 md:flex md:min-h-svh md:flex-col md:justify-center md:py-16"
    >
      <div className="wrap">
        <div className="mb-10 grid gap-4 md:mb-12 md:grid-cols-[1fr_auto] md:items-end">
          <h2 id="seam" className="title text-[clamp(2.2rem,4.4vw,4rem)]">
            From a folder to a running app.
          </h2>
          <p className="max-w-[38ch] text-[1.1rem] leading-normal text-dim">
            No config file to write. It reads the project, picks the runtime and the start command,
            and keeps it up.
          </p>
        </div>

        <div className="flex justify-between pb-3 text-[1rem] md:text-[1.1rem]">
          <span data-cap-before>What you point it at</span>
          <span data-cap-after className="text-run">
            What you get
          </span>
        </div>

        {/* Wide screens: one frame, two layers. */}
        <div
          data-stage
          className="shot relative hidden aspect-[16/10] w-full md:block"
          role="img"
          aria-label="Left: a hello-app folder with a package.json whose start script is node server.js. Right: the same app in SelfHost Helper, running on Node, restarting if it crashes."
        >
          <div className="absolute inset-0">
            <Source />
          </div>
          <div data-result className="absolute inset-0 [clip-path:inset(0_0_0_50%)]">
            <img
              src="/shots/overview.png"
              alt=""
              className="size-full object-cover object-left-top"
            />
          </div>
          <div
            data-line
            aria-hidden
            className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-run shadow-[0_0_0_6px_rgba(79,220,140,0.12)]"
          >
            <span className="absolute top-1/2 left-1/2 grid size-11 -translate-1/2 place-items-center rounded-full bg-run text-ink">
              <svg
                viewBox="0 0 24 24"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m9 6-6 6 6 6M15 6l6 6-6 6" />
              </svg>
            </span>
          </div>
        </div>

        {/* Phones: the two views stacked. */}
        <div className="grid gap-4 md:hidden">
          <div className="shot">
            <Source />
          </div>
          <img
            src="/shots/overview.png"
            alt="hello-app running in SelfHost Helper: Node, its start command, port, and restarts if it crashes"
            className="shot w-full"
          />
        </div>
      </div>
    </section>
  );
}
