import { Room } from "../components/rooms/room";

/** How it starts, and the window you then look after it from. */
export function Study() {
  return (
    <Room
      name="study"
      tone="pale"
      title="Give it a folder or a Git link"
      text="It works out what the app is, downloads what it needs, and runs it. Live CPU and memory, the console, a code editor, Git and every deployment are then in one window."
    >
      <div className="screen">
        <picture>
          <source
            media="(max-width: 640px)"
            srcSet="/shots/overview-phone.png"
            width={614}
            height={640}
          />
          <img
            src="/shots/overview.png"
            width={1280}
            height={800}
            loading="lazy"
            alt="An app’s Overview in SelfHost Helper: it is running, with live CPU and memory, its setup and its console"
          />
        </picture>
      </div>
    </Room>
  );
}
