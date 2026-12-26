import { Safe } from "../components/rooms/furniture";
import { Room } from "../components/rooms/room";
import { Rack } from "../components/rooms/shelves";

/** Below ground: the engine that everything above runs on, and the safe. */
export function Basement() {
  return (
    <div className="under">
      <div className="house cellar">
        <div className="floor">
          <Room
            name="engine"
            tone="night"
            title="Keeps it running"
            text={
              <>
                The engine restarts an app when it crashes, and starts it again when the computer
                does. Close the window and it carries on. It runs on a server too, from the{" "}
                <code>selfhost</code> command line.
              </>
            }
          >
            <Rack />
          </Room>
          <Room
            name="vault"
            tone="tint"
            title="Backs it all up"
            text="Every app’s settings and secrets, in one file sealed with your passphrase. Restore it anywhere."
          >
            <Safe />
          </Room>
        </div>
      </div>
    </div>
  );
}
