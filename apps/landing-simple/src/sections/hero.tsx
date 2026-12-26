import { DownloadSlot } from "../components/house/download-slot";
import { Slot } from "../components/house/slot";
import { LINKS } from "../content/site";
import { usePlatform } from "../lib/platform";

/** The icon itself: words in the gable, and the two server bars as the two things to do. */
export function Hero() {
  return (
    <section className="hero" aria-labelledby="title">
      <h1 id="title">
        Host <br />
        your apps <br />
        at home
      </h1>
      <p>
        SelfHost Helper runs your apps on your own computer, keeps them running, and helps you share
        them.
      </p>
      <div className="slots">
        <DownloadSlot platform={usePlatform()} />
        <Slot href={LINKS.repo} quiet>
          View on GitHub
        </Slot>
      </div>
      <p className="small">Free for Windows, macOS and Linux</p>
    </section>
  );
}
