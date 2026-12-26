/** Links and facts. Every claim comes from the README or `selfhost help`. */
const REPO = "https://github.com/DevRoots-Studio/SelfHost-Helper";

export const SITE = {
  title: "SelfHost Helper: host your apps at home",
  description:
    "Run your apps on your own computer, keep them running, and share them. Free for Windows, macOS and Linux.",
};

export const LINKS = {
  /** The big, animated page (apps/landing), which `build:site` puts under this one. */
  show: "/show/",
  repo: REPO,
  releases: `${REPO}/releases/latest`,
  status: `${REPO}/blob/main/docs/status.md`,
  license: `${REPO}/blob/main/LICENSE.md`,
  issues: `${REPO}/issues`,
};
