import type { ReactNode } from "react";

/**
 * One room: words on the wall, and one thing standing on the floor that shows them. Its light
 * comes on when you scroll to it (lib/lights.ts).
 */
export function Room({
  name,
  tone,
  title,
  text,
  children,
}: {
  /** Names the room's own styles, and what moves in it when the light comes on. */
  name: string;
  tone: "pale" | "tint" | "cobalt" | "night";
  title: string;
  text: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className={`room ${tone} ${name}`} data-room aria-labelledby={`${name}-title`}>
      <div className="wall">
        <h2 id={`${name}-title`}>{title}</h2>
        <p>{text}</p>
      </div>
      {children}
    </section>
  );
}
