import { useState } from "react";
import { JARS } from "../../content/things";
import { Note } from "./note";

/** The usual drawing of a database is a jar, so here they are. Under the lid: what your app gets. */
export function Jars() {
  const [open, setOpen] = useState<(typeof JARS)[number] | null>(null);
  return (
    <>
      <Note>
        {open ? (
          <>
            <b>{open.name}.</b> {open.says} <code>{open.setting}</code>.
          </>
        ) : (
          "Each one runs in Docker. Lift a lid to see what your app gets."
        )}
      </Note>
      <ul className="jars">
        {JARS.map((jar) => (
          <li key={jar.name}>
            <button
              type="button"
              aria-pressed={jar === open}
              onClick={() => {
                setOpen(jar === open ? null : jar);
              }}
            >
              {jar.name}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
