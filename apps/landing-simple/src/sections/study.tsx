import { Room } from "../components/rooms/room";
import { Screen } from "../components/rooms/screen";

/** How it starts, and the window you then look after it from. */
export function Study() {
  return (
    <Room
      name="study"
      tone="pale"
      title="Give it a folder or a Git link"
      text="It works out what the app is, downloads what it needs, and runs it. Live CPU and memory, the console, a code editor, Git and every deployment are then in one window."
    >
      <Screen />
    </Room>
  );
}
