import { DownloadSlot } from "../components/house/download-slot";
import { SYSTEMS } from "../content/systems";
import { usePlatform } from "../lib/platform";

/** The download again, with what to expect from it on the visitor's own system. */
export function Get() {
  const platform = usePlatform();
  const yours = SYSTEMS.filter((s) => s.id === platform);
  const shown = yours.length ? yours : SYSTEMS;
  return (
    <section id="get" className="get" aria-labelledby="get-title">
      <h2 id="get-title">Move your apps in.</h2>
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
          <b>On a server, or without the window.</b> The <code>selfhost</code> command does the same
          job. It comes inside the engine, the single file named <code>selfhost</code> in the same
          release. Run that file with <code>install</code> to set it up, then{" "}
          <code>selfhost ui</code> opens a dashboard in the terminal.
        </p>
      </div>
    </section>
  );
}
