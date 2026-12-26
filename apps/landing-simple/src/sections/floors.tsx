import { Bookshelf } from "../components/rooms/bookshelf";
import { Jars } from "../components/rooms/jars";
import { Keys } from "../components/rooms/keys";
import { Letterbox } from "../components/rooms/letterbox";
import { Room } from "../components/rooms/room";
import { Shutters } from "../components/rooms/shutters";
import { Get } from "./get";

/** The floors above ground: a wide room and a narrow one, changing sides on the way down. */
export function Floors() {
  return (
    <>
      <div className="floor" id="does">
        <Room
          name="library"
          tone="cobalt"
          title="Runs almost anything"
          text="Each app gets the runtime it asks for, downloaded for it. For anything it doesn’t know, you say how to start it."
        >
          <Bookshelf />
        </Room>
        <Room
          name="view"
          tone="tint"
          title="Puts it online"
          text="Your own domain with automatic HTTPS, or a Cloudflare tunnel when you can’t open ports."
        >
          <Shutters />
        </Room>
      </div>
      <div className="floor turned">
        <Room
          name="hall"
          tone="pale"
          title="Lets your team in"
          text="Invite people with a link and give each of them a role. The activity log shows what changed."
        >
          <Keys />
        </Room>
        <Room
          name="pantry"
          tone="pale"
          title="Adds a database"
          text="One click, and it’s connected to your app for you."
        >
          <Jars />
        </Room>
      </div>
      <div className="floor">
        <Get />
        <Room
          name="porch"
          tone="cobalt"
          title="Stays up to date"
          text="Deploy on every push from GitHub, GitLab, Gitea, Forgejo or Bitbucket, or on a schedule."
        >
          <Letterbox />
        </Room>
      </div>
    </>
  );
}
