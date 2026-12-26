import { DOWNLOADS, LINKS } from "../../content/site";
import { usePlatform } from "../../lib/platform";
import { ArrowDown } from "./icons";

/** "Download for <your system>" once the browser says which; a plain "Download" before that. */
export function DownloadButton({ className = "" }: { className?: string }) {
  const platform = usePlatform();
  const name = DOWNLOADS.find((d) => d.id === platform)?.name;
  return (
    <a href={LINKS.releases} className={`btn btn-primary ${className}`}>
      {name ? `Download for ${name}` : "Download"}
      <ArrowDown className="size-5" />
    </a>
  );
}
