import { createFileRoute } from "@tanstack/react-router";
import { Clouds } from "../components/clouds/clouds";
import { Roof } from "../components/house/roof";
import { useLights } from "../lib/lights";
import { Basement } from "../sections/basement";
import { Floors } from "../sections/floors";
import { Ground } from "../sections/ground";
import { Hero } from "../sections/hero";
import { Sky } from "../sections/sky";
import { Study } from "../sections/study";

export const Route = createFileRoute("/")({ component: Home });

/** The whole page is the app icon: a white house on cobalt, cut open so you can see the rooms. */
function Home() {
  useLights();
  return (
    <div id="top" className="page">
      <a href="#main" className="skip">
        Skip to content
      </a>
      <Clouds />
      <Sky />
      <main id="main" tabIndex={-1}>
        <Roof />
        <div className="house">
          <Hero />
          <Study />
          <Floors />
        </div>
        <Basement />
      </main>
      <Ground />
    </div>
  );
}
