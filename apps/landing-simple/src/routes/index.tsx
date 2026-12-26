import { createFileRoute } from "@tanstack/react-router";
import { Roof } from "../components/house/roof";
import { Does } from "../sections/does";
import { Get } from "../sections/get";
import { Ground } from "../sections/ground";
import { Hero } from "../sections/hero";
import { Sky } from "../sections/sky";
import { Window } from "../sections/window";

export const Route = createFileRoute("/")({ component: Home });

/** The whole page is the app icon: a white house on cobalt, with everything inside it. */
function Home() {
  return (
    <div id="top" className="page">
      <a href="#main" className="skip">
        Skip to content
      </a>
      <Sky />
      <main id="main" tabIndex={-1}>
        <Roof />
        <div className="house">
          <Hero />
          <Window />
          <Does />
          <Get />
        </div>
      </main>
      <Ground />
    </div>
  );
}
