import { useState } from "react";
import { VIEWS } from "../../content/things";
import { Choice } from "./choice";
import { Note } from "./note";

/** The window onto the sky. Closed, the app is yours alone; open, the sign says where it lives. */
export function Shutters() {
  const [id, setId] = useState<(typeof VIEWS)[number]["id"]>("domain");
  const view = VIEWS.find((v) => v.id === id)!;
  const closed = id === "closed";
  return (
    <>
      <Choice label="Who can open the app" options={VIEWS} value={id} onChange={setId} />
      <Note>{view.says}</Note>
      <div className={closed ? "lookout closed" : "lookout"}>
        <button
          type="button"
          aria-label={closed ? "Open the shutters" : "Close the shutters"}
          onClick={() => {
            setId(closed ? "domain" : "closed");
          }}
        >
          <svg viewBox="0 0 240 250" aria-hidden>
            <defs>
              <clipPath id="arch">
                <path d="M20 250V108a100 100 0 0 1 200 0v142Z" />
              </clipPath>
            </defs>
            <g clipPath="url(#arch)">
              <rect width="240" height="250" className="sky-fill" />
              <g className="passing">
                <rect x="92" y="104" width="62" height="19" rx="7" />
                <rect x="66" y="128" width="112" height="19" rx="7" />
                <rect x="46" y="152" width="154" height="19" rx="7" />
                <circle cx="143" cy="113.5" r="3.5" />
                <circle cx="167" cy="137.5" r="3.5" />
                <circle cx="189" cy="161.5" r="3.5" />
              </g>
              <g className="shutter left">
                <rect x="20" width="100" height="250" />
                <circle cx="106" cy="140" r="5" />
              </g>
              <g className="shutter right">
                <rect x="120" width="100" height="250" />
                <rect x="119" width="2" height="250" className="edge" />
                <circle cx="134" cy="140" r="5" />
              </g>
            </g>
          </svg>
        </button>
        <p>{view.sign}</p>
      </div>
    </>
  );
}
