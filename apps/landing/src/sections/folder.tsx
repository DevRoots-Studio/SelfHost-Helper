import { useRef } from "react";
import { asset } from "../lib/asset";
import { gsap, useMotion } from "../lib/motion";

/**
 * Pinned: a folder opens, and the app that was in it comes out and grows to fill the screen.
 * The stage's two layouts (stacked, or one pinned screen) are in styles/app.css.
 */
export function Folder() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    const stage = q("[data-stage]")[0] as HTMLElement;
    const app = q("[data-window]")[0] as HTMLElement;
    const back = q("[data-back]")[0] as HTMLElement;

    // Where the window sits while it is still in the folder, from the layout (not transforms).
    const scale = () => (back.offsetWidth * 0.86) / app.offsetWidth;
    const inside = () =>
      back.offsetTop +
      back.offsetHeight * 0.05 -
      app.offsetTop -
      (app.offsetHeight * (1 - scale())) / 2;

    gsap
      .timeline({
        defaults: { ease: "none" },
        scrollTrigger: {
          trigger: stage,
          start: "top top",
          end: "+=170%",
          pin: true,
          scrub: 0.6,
          invalidateOnRefresh: true,
        },
      })
      .to(q("[data-front]"), { rotateX: -32, duration: 0.3, ease: "power1.out" })
      .fromTo(
        app,
        { scale, y: inside },
        { y: () => inside() - back.offsetHeight * 0.42, duration: 0.35, ease: "power1.in" },
        0.08,
      )
      .to(q("[data-heading]"), { yPercent: -60, autoAlpha: 0, duration: 0.25 }, 0.2)
      .to(app, { scale: 1, y: 0, duration: 0.5, ease: "power2.out" })
      .to(
        q("[data-folder-part]"),
        { y: () => window.innerHeight, duration: 0.45, ease: "power1.in" },
        "<",
      )
      .from(q("[data-caption]"), { autoAlpha: 0, y: 24, duration: 0.15 }, "-=0.1")
      .to({}, { duration: 0.2 });
  }, ref);

  return (
    <section ref={ref} id="how" aria-labelledby="folder" className="bg-fog text-ink">
      <div data-stage className="folder-stage py-24">
        <h2
          id="folder"
          data-heading
          className="display px-4 text-center text-[clamp(2.7rem,min(8.4vw,13svh),8rem)]"
        >
          From a folder
          <br />
          to a running app.
        </h2>

        <div data-folder-part data-back aria-hidden>
          <svg viewBox="0 0 100 68" className="size-full">
            <path
              d="M0 5a5 5 0 0 1 5-5h25a6 6 0 0 1 4.6 2.2L38 6.3A5 5 0 0 0 41.800 8H95a5 5 0 0 1 5 5v50a5 5 0 0 1-5 5H5a5 5 0 0 1-5-5Z"
              fill="var(--color-brand-deep)"
            />
          </svg>
        </div>

        <div data-window className="mx-auto mt-14 w-[min(92vw,70rem)]">
          <img
            src={asset("shots/overview.png")}
            width={1280}
            height={800}
            alt="hello-app running in SelfHost Helper, with who can reach it, its CPU and memory, and its last versions"
            className="block h-auto w-full rounded-[clamp(6px,1vw,14px)]"
          />
        </div>

        <div data-folder-part data-front aria-hidden style={{ transformOrigin: "50% 100%" }}>
          <div className="absolute inset-x-0 bottom-0 flex h-[74%] items-end rounded-[clamp(12px,2.4vw,30px)] bg-brand p-[6%]">
            <span className="title text-[clamp(1.4rem,3.4vw,3.2rem)] text-white">hello-app</span>
          </div>
        </div>

        <p
          data-caption
          className="mx-auto mt-10 max-w-[62ch] px-4 text-center text-[clamp(1rem,1.35vw,1.25rem)] leading-snug text-balance"
        >
          It found Node and the start command by itself, and gave the app a port. Its stats,
          console, code, Git and deployments are all in this one window.
        </p>
      </div>
    </section>
  );
}
