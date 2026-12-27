import { useState } from "react";
import { Note } from "./note";

/** The safe: turn the dial and the door swings open on the one file inside. */
export function Safe() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Note>
        {open ? (
          <>
            One <code>.selfhost-backup</code> file, with your team in it too. Only your passphrase
            opens it.
          </>
        ) : (
          "Turn the dial to look inside."
        )}
      </Note>
      <button
        type="button"
        className="safe"
        aria-expanded={open}
        aria-label={open ? "Close the safe" : "Open the safe"}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <svg viewBox="0 0 240 230" aria-hidden>
          <path d="M40 206h34v24H40zM166 206h34v24h-34z" className="body" />
          <rect x="10" y="4" width="220" height="210" rx="26" className="body" />
          <rect x="34" y="28" width="172" height="162" rx="14" className="inside" />
          <g className="file">
            <path d="M92 76a8 8 0 0 1 8-8h36l22 22v70a8 8 0 0 1-8 8h-50a8 8 0 0 1-8-8Z" />
            <rect x="107" y="122" width="36" height="26" rx="6" className="lock" />
            <path d="M115 122v-8a10 10 0 0 1 20 0v8" className="shackle" />
          </g>
          <g className="door">
            <rect x="34" y="28" width="172" height="162" rx="14" />
            {Array.from({ length: 12 }, (_, i) => (
              <rect
                key={i}
                x="117"
                y="46"
                width="6"
                height="12"
                rx="3"
                className="tick"
                transform={`rotate(${i * 30} 120 109)`}
              />
            ))}
            <g className="dial">
              <circle cx="120" cy="109" r="42" />
              <rect x="115" y="74" width="10" height="30" rx="5" />
            </g>
          </g>
        </svg>
      </button>
    </>
  );
}
