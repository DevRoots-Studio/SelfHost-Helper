import { DownloadSlot } from "../components/house/download-slot";
import { SYSTEMS } from "../content/systems";
import { usePlatform } from "../lib/platform";

/** The ground floor: the download again, with what to expect from it on the visitor's system. */
export function Get() {
  const platform = usePlatform();
  const yours = SYSTEMS.filter((s) => s.id === platform);
  const shown = yours.length ? yours : SYSTEMS;
  return (
    <section id="get" className="room white get" aria-labelledby="get-title">
      <h2 id="get-title">Move your apps in</h2>
      <div className="slots">
        <DownloadSlot />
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
    </section>
  );
}
