import type { Detection, Detector, SourceSnapshot } from "@selfhost/plugin-sdk";

/** Folders where a ready-made site commonly lives, in order of preference. */
const SITE_DIRS = ["public", "dist", "build", "site", "docs", "www", "_site"];

/**
 * Plain static websites (09-detection-pipeline): an `index.html` with no build system. Built sites
 * (Vite, Astro …) are planned by their own detector, which outranks this one.
 */
export const staticDetector: Detector = {
  id: "static",
  ecosystems: ["html"],

  detect(snapshot: SourceSnapshot): Promise<Detection | null> {
    const files = new Set(snapshot.files);
    const root = files.has("index.html")
      ? "."
      : SITE_DIRS.find((d) => files.has(`${d}/index.html`));
    if (!root) return Promise.resolve(null);

    // With a package.json there is probably a build; the node detector knows better.
    const confidence = files.has("package.json") ? 0.2 : root === "." ? 0.9 : 0.6;
    const where = root === "." ? "the project folder" : `the "${root}" folder`;
    const explanation = [
      "This is a static website (HTML, CSS and JavaScript files).",
      `The files in ${where} are served as they are; nothing needs to be built.`,
    ];
    return Promise.resolve({
      confidence,
      specificity: 1,
      explanation,
      warnings: [],
      plan: {
        detector: "static",
        confidence,
        install: [],
        build: [],
        staticOutput: root,
        workdir: ".",
        ports: [],
        env: [],
        notes: explanation,
      },
    });
  },
};
