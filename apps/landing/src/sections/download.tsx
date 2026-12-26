import { useRef } from "react";
import { DOWNLOADS, LINKS } from "../content/site";
import { usePlatform } from "../lib/platform";
import { SplitText, gsap, useMotion } from "../lib/motion";
import { ArrowDown } from "../components/ui/icons";

export function Download() {
  const ref = useRef<HTMLElement>(null);
  const platform = usePlatform();

  useMotion(({ root }) => {
    const q = gsap.utils.selector(root);
    const split = SplitText.create(q("[data-big]"), { type: "chars", mask: "chars" });
    gsap.from(split.chars, {
      yPercent: 110,
      stagger: 0.025,
      ease: "none",
      scrollTrigger: { trigger: root, start: "top 85%", end: "top 25%", scrub: 0.6 },
    });
    gsap.from(q("[data-os]"), {
      y: 50,
      opacity: 0,
      stagger: 0.1,
      duration: 1.1,
      scrollTrigger: { trigger: q("[data-oses]")[0], start: "top 85%" },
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
        <h2 id="download-title" data-big className="display text-[clamp(3.6rem,12.5vw,12rem)]">
          Your computer
          <br />
          <span className="text-run">is enough.</span>
        </h2>
        <ul data-oses className="mt-16 grid gap-4 md:mt-24 md:grid-cols-3">
          {DOWNLOADS.map((os) => {
            const yours = os.id === platform;
            return (
              <li key={os.id} data-os>
                <a
                  href={LINKS.releases}
                  className={`group flex h-full flex-col justify-between gap-12 rounded-2xl border p-7 transition-colors duration-300 ${
                    yours ? "border-run bg-run text-ink" : "border-line bg-ink-2 hover:border-paper"
                  }`}
                >
                  <span className="flex items-start justify-between gap-4">
                    <span>
                      <span className="title block text-[2rem]">{os.name}</span>
                      <span className={`mt-1 block ${yours ? "text-ink/70" : "text-dim"}`}>
                        {os.system}
                      </span>
                    </span>
                    <ArrowDown className="size-7 shrink-0 transition-transform duration-300 group-hover:translate-y-1" />
                  </span>
                  <span className={`mono text-[0.9rem] ${yours ? "text-ink/70" : "text-dim"}`}>
                    {yours ? "Your system · " : ""}
                    {os.files}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
        <div className="mt-10 grid gap-6 text-[1.02rem] leading-normal text-dim md:grid-cols-2 md:gap-16">
          <p>
            The installers aren't code-signed yet, so the first launch shows a warning. On Windows
            choose <span className="text-paper">More info → Run anyway</span>; on macOS, open{" "}
            <span className="text-paper">Privacy &amp; Security</span> and click{" "}
            <span className="text-paper">Open Anyway</span>. Windows and AppImage installs update
            themselves.
          </p>
          <p>
            On a server, download{" "}
            <code className="mono text-paper">selfhost-&lt;version&gt;-&lt;system&gt;</code> from
            the same release and run <code className="mono text-paper">selfhost install</code>. It
            starts when you log in and needs no administrator. Every release has a{" "}
            <code className="mono text-paper">SHA256SUMS.txt</code>.
          </p>
        </div>
      </div>
    </section>
  );
}
