/**
 * How an update gets installed (docs/architecture/13):
 * - "auto": Windows (NSIS) and Linux AppImage download in the background and restart into it.
 * - "manual": macOS (unsigned, so Squirrel.Mac can't install) and deb/rpm installs; the person
 *   downloads the new version from the release page.
 */
export type InstallMode = "auto" | "manual";

export function installMode(
  platform: string,
  env: Record<string, string | undefined>,
): InstallMode {
  if (platform === "win32") return "auto";
  if (platform === "linux" && env.APPIMAGE) return "auto";
  return "manual";
}

const RELEASES = "https://github.com/DevRoots-Studio/SelfHost-Helper/releases/tag/v";

/** The release page for a version; the version comes from the update feed, so keep it plain. */
export function releaseUrl(version: string): string | null {
  return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version) ? `${RELEASES}${version}` : null;
}
