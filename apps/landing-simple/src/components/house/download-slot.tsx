import { SYSTEMS } from "../../content/systems";
import { LINKS } from "../../content/site";
import { usePlatform } from "../../lib/platform";
import { Slot } from "./slot";

/** "Download for <your system>", or a plain "Download" where that isn't known. */
export function DownloadSlot() {
  const platform = usePlatform();
  const system = SYSTEMS.find((s) => s.id === platform);
  return <Slot href={LINKS.releases}>{system ? `Download for ${system.name}` : "Download"}</Slot>;
}
