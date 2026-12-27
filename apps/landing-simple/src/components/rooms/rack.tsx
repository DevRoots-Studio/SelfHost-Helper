import { useState } from "react";
import { APPS } from "../../content/things";
import { restartDelay } from "../../lib/crashes";
import { useLater } from "../../lib/later";
import { Note } from "./note";

type State = "Running" | "Crashed" | "Starting";
type App = { name: string; state: State; crashes: number[]; stopped: boolean };

/**
 * The engine: the logo's bars, one per app. Press one to crash it and watch the engine do its job,
 * by the same rules as the real one.
 */
export function Rack() {
  const later = useLater();
  const [says, setSays] = useState("Press an app to crash it.");
  const [apps, setApps] = useState<App[]>(() =>
    APPS.map((name) => ({ name, state: "Running", crashes: [], stopped: false })),
  );

  const change = (name: string, to: Partial<App>) => {
    setApps((all) => all.map((app) => (app.name === name ? { ...app, ...to } : app)));
  };
  const start = (name: string, then: string) => {
    change(name, { state: "Starting", stopped: false });
    later(() => {
      change(name, { state: "Running" });
      setSays(then);
    }, 900);
  };

  const press = ({ name, state, crashes, stopped }: App) => {
    if (stopped) {
      change(name, { crashes: [] });
      setSays(`Starting ${name}.`);
      start(name, `${name} is running.`);
      return;
    }
    if (state !== "Running") return;
    const all = [...crashes, Date.now()];
    const delay = restartDelay(all, Date.now());
    change(name, { state: "Crashed", crashes: all, stopped: delay === null });
    if (delay === null) {
      setSays(
        `${name} crashed five times in a minute, so the engine stops trying. Press it to start it.`,
      );
      return;
    }
    setSays(`${name} crashed. The engine starts it again in ${delay}\u00a0s.`);
    later(() => {
      start(name, `${name} is running again, and you didn’t have to do anything.`);
    }, delay * 1000);
  };

  return (
    <>
      <Note>{says}</Note>
      <ul className="rack">
        {apps.map((app) => (
          <li key={app.name}>
            <button
              type="button"
              data-state={app.state}
              onClick={() => {
                press(app);
              }}
            >
              {app.name}
              <span>{app.state}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
