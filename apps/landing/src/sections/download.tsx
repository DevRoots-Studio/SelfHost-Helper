import { useRef, type ReactNode } from "react";
import { DOWNLOADS, LINKS, type Platform } from "../content/site";
import { SplitText, gsap, useMotion } from "../lib/motion";
import { usePlatform } from "../lib/platform";

const WINDOWS_NOTE = (
  <>
    Windows will say it protected your PC, because the installer isn't code-signed yet. Choose{" "}
    <b>More info</b>, then <b>Run anyway</b>.
  </>
);
const MAC_NOTE = (
  <>
    macOS will block the first launch, because the app isn't code-signed yet. Open{" "}
    <b>System Settings, Privacy &amp; Security</b> and click <b>Open Anyway</b>.
  </>
);
/** What to expect on the first launch, for the visitor's own system only. */
const FIRST_LAUNCH: Record<Platform, ReactNode> = {
  windows: WINDOWS_NOTE,
  mac: MAC_NOTE,
  linux:
    "The AppImage updates itself. With .deb and .rpm, the app tells you when there's a new version.",
};

/** One download, for the system you're on, as big as the promise above it. */
export function Download() {
  const ref = useRef<HTMLElement>(null);
  const platform = usePlatform();
  const yours = DOWNLOADS.find((d) => d.id === platform);
  const others = DOWNLOADS.filter((d) => d !== yours);

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    const split = SplitText.create(q("[data-line]"), { type: "chars" });
    gsap.from(split.chars, {
      yPercent: 150,
      stagger: 0.025,
      ease: "none",
      scrollTrigger: { trigger: root, start: "top 80%", end: "top 20%", scrub: 0.6 },
    });
  }, ref);

  return (
    <section
      ref={ref}
      id="download"
      aria-labelledby="download-title"
      className="pt-24 pb-28 md:pt-36 md:pb-40"
    >
      <div className="wrap">
        <h2 id="download-title" className="display text-[clamp(3.2rem,12.5vw,12rem)]">
          <span data-line className="clip-line block">
            Your computer
          </span>
          <span data-line className="clip-line block">
            is enough.
          </span>
        </h2>

        <a
          href={LINKS.releases}
          className="mt-16 flex flex-wrap items-baseline justify-between gap-x-10 gap-y-3 rounded-[clamp(18px,2.4vw,34px)] bg-brand px-[clamp(1.4rem,3.4vw,3.2rem)] py-[clamp(1.8rem,3.6vw,3.4rem)] text-white transition-colors duration-300 hover:bg-white hover:text-ink md:mt-24"
        >
          <span className="title text-[clamp(2rem,5.4vw,5rem)]">
            {yours ? `Download for ${yours.name}` : "Get the latest release"}
          </span>
          <span className="text-[1.15rem]">
            {yours ? `${yours.files}, ${yours.system}` : "Windows, macOS and Linux"}
          </span>
        </a>

        <div className="mt-10 grid gap-8 text-[1.1rem] leading-normal text-dim md:grid-cols-2 md:gap-16 [&_b]:font-medium [&_b]:text-paper">
          <p className="max-w-[52ch]">
            {platform
              ? FIRST_LAUNCH[platform]
              : "The desktop app runs on your computer, so open this page there."}
          </p>
          <ul className="space-y-1.5">
            {others.map((os) => (
              <li key={os.id}>
                <a
                  href={LINKS.releases}
                  className="text-paper underline decoration-faint underline-offset-4 transition-colors hover:decoration-paper"
                >
                  {os.name}
                </a>{" "}
                {os.files}, {os.system}
              </li>
            ))}
            <li>
              For a Linux server, take <b>selfhost-…-linux-x64</b> from the same release, make it
              executable and run it with{" "}
              <code className="mono text-[0.92em] text-paper">install</code>.
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}
