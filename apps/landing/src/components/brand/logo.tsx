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

/** The mark on the app icon's blue tile, for the hero. */
export function LogoTile({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={className}>
      <defs>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#8aa2ff" />
          <stop offset="0.45" stopColor="#5b7bff" />
          <stop offset="1" stopColor="#2639c9" />
        </linearGradient>
        <radialGradient id={`${id}s`} cx="0.3" cy="0.2" r="0.8">
          <stop offset="0" stopColor="#fff" stopOpacity="0.35" />
          <stop offset="0.6" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="100" height="100" rx="24" fill={`url(#${id}t)`} />
      <rect width="100" height="100" rx="24" fill={`url(#${id}s)`} />
      <g transform="translate(18 17) scale(2)" fill="#fff">
        <path d="M16 3.6 4.2 13.2a2 2 0 0 0-.7 1.5V26a2.5 2.5 0 0 0 2.5 2.5h20a2.5 2.5 0 0 0 2.5-2.5V14.7a2 2 0 0 0-.7-1.5Z" />
        <rect x="8" y="15.5" width="16" height="4" rx="1.4" fill="#3d5bea" />
        <rect x="8" y="21.5" width="16" height="4" rx="1.4" fill="#3350dd" />
        <circle cx="20.6" cy="17.5" r="1" />
        <circle cx="20.6" cy="23.5" r="1" />
      </g>
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5 text-[1.15rem] font-semibold tracking-[-0.03em]">
      <Logo className="size-6" />
      SelfHost Helper
    </span>
  );
}
