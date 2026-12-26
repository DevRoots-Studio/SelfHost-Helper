import { useRef } from "react";
import { Logo } from "../components/brand/logo";
import { gsap, useMotion } from "../lib/motion";

const CLIENTS = [
  { label: "Desktop app", y: 70 },
  { label: "selfhost CLI", y: 230 },
];
const ENGINES = [
  { label: "This computer", y: 50 },
  { label: "A home server", y: 150 },
  { label: "A cloud server", y: 250 },
];

/** Clients on the left, engines on the right, each line drawn straight between them. */
function Diagram() {
  return (
    <svg viewBox="0 0 560 300" className="w-full" role="img" aria-labelledby="team-diagram">
      <title id="team-diagram">
        The desktop app and the selfhost CLI each connect straight to engines on this computer, a
        home server or a VPS, with no relay in between.
      </title>
      <g fill="none" stroke="var(--color-line)" strokeWidth="1.5">
        {CLIENTS.flatMap((c) =>
          ENGINES.map((e) => (
            <path
              key={`${c.label}${e.label}`}
              d={`M150 ${c.y} C 280 ${c.y}, 280 ${e.y}, 400 ${e.y}`}
            />
          )),
        )}
      </g>
      <g fill="none" stroke="var(--color-link)" strokeWidth="2" strokeLinecap="round">
        {CLIENTS.flatMap((c) =>
          ENGINES.map((e) => (
            <path
              key={`${c.label}${e.label}`}
              data-wire
              d={`M150 ${c.y} C 280 ${c.y}, 280 ${e.y}, 400 ${e.y}`}
            />
          )),
        )}
      </g>
      {CLIENTS.map((c) => (
        <g key={c.label} data-node transform={`translate(10 ${c.y - 24})`}>
          <rect
            width="140"
            height="48"
            rx="12"
            fill="var(--color-ink-3)"
            stroke="var(--color-line)"
          />
          <text
            x="70"
            y="30"
            textAnchor="middle"
            fill="var(--color-paper)"
            fontSize="16"
            fontFamily="var(--font-sans)"
          >
            {c.label}
          </text>
        </g>
      ))}
      {ENGINES.map((e) => (
        <g key={e.label} data-node transform={`translate(400 ${e.y - 24})`}>
          <rect
            width="150"
            height="48"
            rx="12"
            fill="var(--color-ink-3)"
            stroke="var(--color-line)"
          />
          <circle cx="20" cy="24" r="4" fill="var(--color-run)" />
          <text x="34" y="30" fill="var(--color-paper)" fontSize="16" fontFamily="var(--font-sans)">
            {e.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

export function Team() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    const tl = gsap.timeline({ scrollTrigger: { trigger: root, start: "top 65%" } });
    tl.from(q("[data-node]"), {
      opacity: 0,
      scale: 0.9,
      transformOrigin: "center",
      stagger: 0.08,
      duration: 0.8,
    })
      .from(
        q("[data-wire]"),
        { drawSVG: 0, stagger: 0.06, duration: 1.2, ease: "power2.inOut" },
        0.2,
      )
      .from(q("[data-copy] > *"), { y: 30, opacity: 0, stagger: 0.08 }, 0);
  }, ref);

  return (
    <section
      ref={ref}
      aria-labelledby="team"
      className="border-y border-line bg-ink-2 py-24 md:py-36"
    >
      <div className="wrap grid items-center gap-14 lg:grid-cols-2 lg:gap-20">
        <div data-copy>
          <Logo className="size-10 text-link" />
          <h2 id="team" className="title mt-8 text-[clamp(2.2rem,4.4vw,4rem)]">
            Works with your team.
          </h2>
          <p className="mt-6 max-w-[42ch] text-[1.2rem] leading-normal text-dim">
            Each engine is a workspace. Invite people with a link, give them a role, and see what
            changed in the activity log.
          </p>
          <p className="mt-4 max-w-[42ch] text-[1.2rem] leading-normal text-dim">
            The app connects to one engine or many, local or remote, and reaches each one directly,
            with no relay in between.
          </p>
        </div>
        <Diagram />
      </div>
    </section>
  );
}
