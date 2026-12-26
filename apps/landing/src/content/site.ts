/** Links and copy shared across the page. Every claim here comes from the README. */
export const REPO = "https://github.com/DevRoots-Studio/SelfHost-Helper";

export const SITE = {
  title: "SelfHost Helper — run your apps on your own computer",
  description:
    "Point it at a folder or a Git link. SelfHost Helper works out what the app is, runs it, brings it back when it crashes, and helps you put it on the internet.",
};

export const LINKS = {
  repo: REPO,
  releases: `${REPO}/releases/latest`,
  status: `${REPO}/blob/main/docs/status.md`,
  architecture: `${REPO}/blob/main/docs/architecture/00-overview.md`,
  license: `${REPO}/blob/main/LICENSE.md`,
  issues: `${REPO}/issues`,
};

export type Platform = "windows" | "mac" | "linux";

export const DOWNLOADS: { id: Platform; name: string; system: string; files: string }[] = [
  { id: "windows", name: "Windows", system: "Windows 10/11 (x64)", files: ".exe installer" },
  { id: "mac", name: "macOS", system: "Apple Silicon or Intel", files: ".dmg" },
  { id: "linux", name: "Linux", system: "x64", files: ".AppImage, .deb or .rpm" },
];
