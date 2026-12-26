import { useId } from "react";

/**
 * The SelfHost Helper mark (same drawing as client-ui's brand/logo.tsx): a house whose body is a
 * small server rack, in the current text color.
 */
export function Logo({ className }: { className?: string }) {
  const mask = useId();
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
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
