import type { ReactNode } from "react";

/**
 * One of the icon's two server bars, as a link: on this page, a bar with a light in it is
 * something you can press. The light turns into an arrow under the pointer.
 */
export function Slot({
  href,
  quiet = false,
  children,
}: {
  href: string;
  quiet?: boolean;
  children: ReactNode;
}) {
  return (
    <a href={href} className={quiet ? "slot slot-quiet" : "slot"}>
      <span>{children}</span>
      <span className="light" aria-hidden>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d={quiet ? "M7.5 16.5 16.5 7.5M9 7.5h7.5V15" : "M12 6v11.5M7 12.5l5 5 5-5"} />
        </svg>
      </span>
    </a>
  );
}
