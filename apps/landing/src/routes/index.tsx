import { createFileRoute } from "@tanstack/react-router";
import { SmoothScroll } from "../lib/smooth-scroll";
import { Cli } from "../sections/cli";
import { Download } from "../sections/download";
import { Features } from "../sections/features";
import { Footer } from "../sections/footer";
import { Hero } from "../sections/hero";
import { Nav } from "../sections/nav";
import { NoMore } from "../sections/no-more";
import { Runtimes } from "../sections/runtimes";
import { Seam } from "../sections/seam";
import { Showcase } from "../sections/showcase";
import { Statement } from "../sections/statement";
import { Team } from "../sections/team";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <>
      <SmoothScroll />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-full focus:bg-paper focus:px-4 focus:py-2 focus:text-ink"
      >
        Skip to content
      </a>
      <Nav />
      <main id="main">
        <Hero />
        <Statement />
        <NoMore />
        <Runtimes />
        <Seam />
        <Features />
        <Showcase />
        <Team />
        <Cli />
        <Download />
      </main>
      <Footer />
    </>
  );
}
