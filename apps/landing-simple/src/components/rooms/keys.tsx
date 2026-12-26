import { useState } from "react";
import { KEYS, type Thing } from "../../content/things";
import { Note } from "./note";

/** A key per role: the more a role may do, the more teeth. Take one to see what it opens. */
export function Keys() {
  const [taken, setTaken] = useState<Thing | null>(null);
  return (
    <>
      <Note>
        {taken ? (
          <>
            <b>{taken.name}.</b> {taken.says}
          </>
        ) : (
          "Take a key to see what it opens."
        )}
      </Note>
      <ul className="keys">
        {KEYS.map((role, i) => (
          <li key={role.name}>
            <button
              type="button"
              aria-pressed={role === taken}
              onClick={() => {
                setTaken(role === taken ? null : role);
              }}
            >
              <svg viewBox="0 0 60 150" aria-hidden>
                <circle cx="30" cy="6" r="6" className="hook" />
                <g className="key">
                  <path
                    fillRule="evenodd"
                    d="M30 6a25 25 0 1 0 0 50 25 25 0 0 0 0-50Zm0 11a14 14 0 1 1 0 28 14 14 0 0 1 0-28Z"
                  />
                  <rect x="25" y="52" width="10" height="94" rx="4" />
                  {Array.from({ length: i + 1 }, (_, tooth) => (
                    <rect key={tooth} x="31" y={132 - tooth * 15} width="17" height="9" rx="3" />
                  ))}
                </g>
              </svg>
              {role.name}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
