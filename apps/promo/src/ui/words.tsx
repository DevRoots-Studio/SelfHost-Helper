import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { BLUE, INK } from "./backdrop";
import { settle } from "./motion";

/** The key word's colour: a blue gradient that keeps sliding across it. */
function useInk(): CSSProperties {
  const frame = useCurrentFrame();
  return {
    backgroundImage: `linear-gradient(100deg, ${BLUE.deep}, ${BLUE.light} 30%, #35a3ff 50%, ${BLUE.light} 70%, ${BLUE.deep})`,
    backgroundSize: "300% 100%",
    backgroundPosition: `${100 - frame * 1.6}% 0`,
    backgroundClip: "text",
    WebkitBackgroundClip: "text",
    color: "transparent",
    // Room for descenders, which the clip would otherwise cut.
    paddingBottom: "0.2em",
    marginBottom: "-0.2em",
  };
}

export const WORDS: CSSProperties = {
  fontFamily: '"Geist Variable"',
  fontWeight: 450,
  fontSize: 168,
  lineHeight: 1.12,
  letterSpacing: "-0.045em",
  color: INK,
  whiteSpace: "pre",
};

/** A line of big words in the middle of the frame. */
export function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <AbsoluteFill className="items-center justify-center" style={style}>
      <div style={WORDS}>{children}</div>
    </AbsoluteFill>
  );
}

/** Typed a letter at a time behind a tall thin caret; `keyword` (the end of it) is in blue. */
export function Typed({
  text,
  keyword = "",
  start,
  perLetter = 1.4,
  caretUntil = Infinity,
}: {
  text: string;
  keyword?: string;
  start: number;
  perLetter?: number;
  caretUntil?: number;
}) {
  const frame = useCurrentFrame();
  const ink = useInk();
  const shown = Math.max(0, Math.min(text.length, Math.floor((frame - start) / perLetter)));
  const split = text.length - keyword.length;
  const done = shown === text.length;
  // Steady while typing, then blinking.
  const on = frame >= start - 6 && frame < caretUntil && (!done || Math.floor(frame / 8) % 2 === 0);
  return (
    <span style={{ display: "inline-flex", alignItems: "center" }}>
      <span>{text.slice(0, Math.min(shown, split))}</span>
      {shown > split && <span style={ink}>{text.slice(split, shown)}</span>}
      <span
        style={{
          width: 6,
          height: "1.08em",
          marginLeft: "0.05em",
          marginRight: "calc(-0.05em - 6px)",
          backgroundColor: INK,
          opacity: on ? 0.75 : 0,
        }}
      />
    </span>
  );
}

/** Word by word, each rising a little into place. Words in `keywords` are in blue. */
export function Rising({
  words,
  keywords = [],
  start,
  step = 4,
}: {
  words: readonly string[];
  keywords?: readonly string[];
  start: number;
  step?: number;
}) {
  const frame = useCurrentFrame();
  const ink = useInk();
  return (
    <span>
      {words.map((word, i) => {
        const t = settle(frame, start + i * step, 16);
        return (
          <span
            key={i}
            style={{
              display: "inline-block",
              marginRight: i < words.length - 1 ? "0.24em" : 0,
              opacity: Math.min(1, t * 2.5),
              translate: `0 ${(1 - t) * 46}px`,
              ...(keywords.includes(word) && ink),
            }}
          >
            {word}
          </span>
        );
      })}
    </span>
  );
}
