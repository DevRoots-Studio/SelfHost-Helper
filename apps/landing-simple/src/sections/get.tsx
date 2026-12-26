import { useState } from "react";
import { DownloadSlot } from "../components/house/download-slot";
import { Choice } from "../components/rooms/choice";
import { FrontDoor } from "../components/rooms/front-door";
import { SYSTEMS } from "../content/systems";
import { usePlatform, type Platform } from "../lib/platform";

/** The ground floor: the download again, with what to expect from it on the system you pick. */
export function Get() {
  const yours = usePlatform();
  const [picked, setPicked] = useState<Platform | null>(null);
  const platform = picked ?? yours;
  const shown = platform ? SYSTEMS.filter((s) => s.id === platform) : SYSTEMS;
  return (
    <section id="get" className="room white get" aria-labelledby="get-title">
      <h2 id="get-title">Move your apps in</h2>
      <Choice label="Your system" options={SYSTEMS} value={platform} onChange={setPicked} />
      <div className="slots">
        <DownloadSlot platform={platform} />
      </div>
      <div className="notes">
        {shown.map((s) => (
          <p key={s.id}>
            <b>{s.files}</b> {s.firstLaunch}
          </p>
        ))}
        <p>
          <b>For a server,</b> take the file named <code>selfhost</code> from the same release and
          run it with <code>install</code>. Then <code>selfhost ui</code> opens a dashboard in the
          terminal.
        </p>
      </div>
      <FrontDoor />
    </section>
  );
}
