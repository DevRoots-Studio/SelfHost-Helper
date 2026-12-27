import type { Platform } from "../lib/platform";

/** What each system downloads, and what it says the first time the app opens. */
export const SYSTEMS: { id: Platform; name: string; files: string; firstLaunch: string }[] = [
  {
    id: "windows",
    name: "Windows",
    files: "Windows 10 or 11 (x64), an .exe installer.",
    firstLaunch:
      "The installer isn’t code-signed yet, so Windows says it protected your PC. Choose More info, then Run anyway.",
  },
  {
    id: "mac",
    name: "macOS",
    files: "macOS on Apple Silicon or Intel, a .dmg for each.",
    firstLaunch:
      "The app isn’t code-signed yet, so macOS stops the first launch. In System Settings, open Privacy & Security and click Open Anyway.",
  },
  {
    id: "linux",
    name: "Linux",
    files: "Linux (x64), an .AppImage, .deb or .rpm.",
    firstLaunch:
      "The AppImage updates itself. With the .deb and .rpm, the app tells you when a new version is out.",
  },
];
