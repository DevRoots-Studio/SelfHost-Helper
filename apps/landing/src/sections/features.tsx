import { useId, useRef } from "react";
import { FEATURES, type Feature } from "../content/features";
import { gsap, useMotion } from "../lib/motion";

/** Each shape is two paths of the same idea; scrolling the row in morphs one into the other. */
const SHAPES: Record<Feature["shape"], [string, string]> = {
  // A pill that rounds into a full circle: something that keeps going round.
  pill: [
    "M60 62h80a38 38 0 0 1 0 76H60a38 38 0 0 1 0-76Z",
    "M100 22a78 78 0 1 1 0 156a78 78 0 0 1 0-156Z",
  ],
  // A door that opens into a dome: a way out to the world.
  arch: ["M50 182V100a50 50 0 0 1 100 0v82Z", "M18 182V112a82 82 0 0 1 164 0v70Z"],
  // Three releases stacked, then slid into a staircase.
  stack: [
    "M40 40h120a14 14 0 0 1 0 28H40a14 14 0 0 1 0-28ZM40 86h120a14 14 0 0 1 0 28H40a14 14 0 0 1 0-28ZM40 132h120a14 14 0 0 1 0 28H40a14 14 0 0 1 0-28Z",
    "M80 40h100a14 14 0 0 1 0 28H80a14 14 0 0 1 0-28ZM50 86h100a14 14 0 0 1 0 28H50a14 14 0 0 1 0-28ZM20 132h100a14 14 0 0 1 0 28H20a14 14 0 0 1 0-28Z",
  ],
  // A database cylinder that grows taller.
  drop: [
    "M30 80c0-14 31-24 70-24s70 10 70 24v50c0 14-31 24-70 24s-70-10-70-24Z",
    "M40 44c0-13 27-22 60-22s60 9 60 22v112c0 13-27 22-60 22s-60-9-60-22Z",
  ],
  // A rounded square that becomes a shield.
  seal: [
    "M60 36h80a24 24 0 0 1 24 24v80a24 24 0 0 1-24 24H60a24 24 0 0 1-24-24V60a24 24 0 0 1 24-24Z",
    "M100 18l70 26v58c0 42-30 70-70 82c-40-12-70-40-70-82V44Z",
  ],
};

function Shape({ feature }: { feature: Feature }) {
  const id = useId();
  const [from] = SHAPES[feature.shape];
  const [a, b] = feature.colors;
  return (
    <svg viewBox="0 0 200 200" aria-hidden className="w-full overflow-visible">
      <defs>
        <linearGradient id={`${id}f`} x1="0.1" y1="0" x2="0.9" y2="1">
          <stop offset="0" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
        <radialGradient id={`${id}l`} cx="0.25" cy="0.2" r="0.7">
          <stop offset="0" stopColor="#fff" stopOpacity="0.45" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g data-spin style={{ transformOrigin: "100px 100px" }}>
        <path data-morph d={from} fill={`url(#${id}f)`} />
        <path data-morph d={from} fill={`url(#${id}l)`} />
      </g>
    </svg>
  );
}

/** The feature list: one row each, a shape on the left, the promise in big type on the right. */
export function Features() {
  const ref = useRef<HTMLElement>(null);

  useMotion(({ root }) => {
    gsap.utils.toArray<HTMLElement>("[data-feature]", root).forEach((row) => {
      const feature = FEATURES.find((f) => f.id === row.dataset.feature);
      if (!feature) return;
      const [, to] = SHAPES[feature.shape];
      const q = gsap.utils.selector(row);
      gsap
        .timeline({
          scrollTrigger: { trigger: row, start: "top 85%", end: "center 45%", scrub: 0.8 },
        })
        .to(q("[data-morph]"), { morphSVG: to, ease: "power2.inOut" })
        .fromTo(
          q("[data-spin]"),
          { rotate: -30, scale: 0.6 },
          { rotate: 0, scale: 1, ease: "power2.out" },
          0,
        );
      gsap.from(q("[data-rise]"), {
        y: 50,
        opacity: 0,
        stagger: 0.08,
        duration: 1.2,
        scrollTrigger: { trigger: row, start: "top 75%" },
      });
    });
  }, ref);

  return (
    <section ref={ref} id="features" aria-labelledby="features-title" className="py-24 md:py-36">
      <div className="wrap">
        <h2 id="features-title" className="title max-w-[18ch] text-[clamp(2.2rem,4.4vw,4rem)]">
          What it takes care of, so you don't have to.
        </h2>
        <ul className="mt-16 md:mt-24">
          {FEATURES.map((feature) => (
            <li
              key={feature.id}
              data-feature={feature.id}
              className="grid gap-8 border-t border-line py-14 md:grid-cols-[minmax(0,0.36fr)_minmax(0,1fr)] md:gap-16 md:py-20"
            >
              <div className="w-[min(60%,16rem)] md:w-full md:max-w-[17rem]">
                <Shape feature={feature} />
              </div>
              <div>
                <h3 data-rise className="title text-[clamp(1.9rem,3vw,2.8rem)] text-brand-soft">
                  {feature.name}
                </h3>
                <p
                  data-rise
                  className="title mt-5 max-w-[30ch] text-[clamp(1.6rem,2.9vw,2.8rem)] leading-[1.1]"
                >
                  {feature.line}
                </p>
                <p data-rise className="mt-6 max-w-[46ch] text-[1.15rem] leading-normal text-dim">
                  {feature.detail}
                </p>
                {feature.shot && (
                  <img
                    data-rise
                    src={feature.shot.src}
                    width={feature.shot.width}
                    height={feature.shot.height}
                    alt={feature.shot.alt}
                    loading="lazy"
                    className="shot mt-10 h-auto w-full max-w-[34rem]"
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
