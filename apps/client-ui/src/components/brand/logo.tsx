import { useId } from "react";
import { cn } from "../../lib/cn";

/**
 * The SelfHost Helper mark: a house whose body is a small server rack. A plain glyph in the
 * current text color, no tile behind it.
 */
export function Logo({ className }: { className?: string }) {
  const mask = useId();
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-5 shrink-0", className)}>
      <defs>
        <mask id={mask}>
          <path
            d="M16 3.6 4.2 13.2a2 2 0 0 0-.7 1.5V26a2.5 2.5 0 0 0 2.5 2.5h20a2.5 2.5 0 0 0 2.5-2.5V14.7a2 2 0 0 0-.7-1.5Z"
            fill="white"
            stroke="white"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <rect x="8" y="15.5" width="16" height="4" rx="1.4" fill="black" />
          <rect x="8" y="21.5" width="16" height="4" rx="1.4" fill="black" />
          <circle cx="20.6" cy="17.5" r="1" fill="white" />
          <circle cx="20.6" cy="23.5" r="1" fill="white" />
        </mask>
      </defs>
      <rect width="32" height="32" fill="currentColor" mask={`url(#${mask})`} />
    </svg>
  );
}

/** Mark plus name, for headers. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2 font-semibold tracking-tight", className)}>
      <Logo />
      SelfHost Helper
    </span>
  );
}
