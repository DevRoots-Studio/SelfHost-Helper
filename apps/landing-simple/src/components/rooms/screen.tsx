import { useState } from "react";
import { SCREENS } from "../../content/things";
import { Choice } from "./choice";

/** The monitor on the desk, showing real screenshots of the app's own tabs. */
export function Screen() {
  const [id, setId] = useState<(typeof SCREENS)[number]["id"]>("overview");
  const shot = SCREENS.find((s) => s.id === id)!;
  return (
    <>
      <Choice label="Tab on the screen" options={SCREENS} value={id} onChange={setId} />
      <div className="screen">
        <picture>
          <source
            media="(max-width: 640px)"
            srcSet={`/shots/${id}-phone.webp`}
            width={1120}
            height={1168}
          />
          <img src={`/shots/${id}.webp`} width={2720} height={1700} loading="lazy" alt={shot.alt} />
        </picture>
      </div>
    </>
  );
}
