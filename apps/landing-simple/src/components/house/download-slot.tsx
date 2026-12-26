import { SYSTEMS } from "../../content/systems";
import { LINKS } from "../../content/site";
import type { Platform } from "../../lib/platform";
import { Slot } from "./slot";

/** "Download for <system>", or a plain "Download" where that isn't known. */
export function DownloadSlot({ platform }: { platform: Platform | null }) {
  const system = SYSTEMS.find((s) => s.id === platform);
  return <Slot href={LINKS.releases}>{system ? `Download for ${system.name}` : "Download"}</Slot>;
}
