import fs from "node:fs";
import path from "node:path";
import { PlanSchema, type DetectionResult } from "@selfhost/contracts";
import { goDetector } from "@selfhost/detector-go";
import { dotnetDetector } from "@selfhost/detector-dotnet";
import { javaDetector } from "@selfhost/detector-java";
import { nodeDetector } from "@selfhost/detector-node";
import { phpDetector } from "@selfhost/detector-php";
import { pythonDetector } from "@selfhost/detector-python";
import { rubyDetector } from "@selfhost/detector-ruby";
import { rustDetector } from "@selfhost/detector-rust";
import { staticDetector } from "@selfhost/detector-static";
import { readJson, type Detection, type Detector } from "@selfhost/plugin-sdk";
import { folderSnapshot } from "./folder-snapshot.js";

/** Built-in detectors (ADR-0011). More ecosystems arrive as plugins. */
export const DETECTORS: readonly Detector[] = [
  nodeDetector,
  pythonDetector,
  goDetector,
  javaDetector,
  dotnetDetector,
  rubyDetector,
  phpDetector,
  rustDetector,
  staticDetector,
];

export class FolderError extends Error {}

/** An existing folder, as an absolute path. */
export function checkFolder(folder: string): string {
  const absolute = path.resolve(folder);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(absolute);
  } catch {
    throw new FolderError(`There's no folder at ${absolute}`);
  }
  if (!stat.isDirectory()) throw new FolderError(`${absolute} is a file, not a folder`);
  return absolute;
}

/** Rank by confidence, then specificity (framework beats language). */
export function rank(detections: readonly { detector: string; detection: Detection }[]) {
  return [...detections].sort(
    (a, b) =>
      b.detection.confidence - a.detection.confidence ||
      b.detection.specificity - a.detection.specificity,
  );
}

/** Run every detector over a folder and propose a plan (09-detection-pipeline). */
export async function detectFolder(
  folder: string,
  detectors: readonly Detector[] = DETECTORS,
): Promise<DetectionResult> {
  const root = checkFolder(folder);
  const snapshot = folderSnapshot(root);
  const found: { detector: string; detection: Detection }[] = [];
  for (const detector of detectors) {
    const detection = await detector.detect(snapshot);
    if (detection) found.push({ detector: detector.id, detection });
  }
  const ranked = rank(found);
  const best = ranked[0];
  const pkg = await readJson<{ name?: unknown }>(snapshot, "package.json");
  const packageName =
    best?.detection.suggestedName ??
    (typeof pkg?.name === "string" ? pkg.name.replace(/^@[^/]+\//, "") : "");

  return {
    suggestedName: packageName || path.basename(root) || "My app",
    plan: best ? PlanSchema.parse(best.detection.plan) : null,
    explanation: best?.detection.explanation.slice() ?? [],
    warnings: best
      ? best.detection.warnings.slice()
      : ["We couldn't tell what kind of app this is. You can still run it with your own command."],
    alternatives: ranked
      .slice(1)
      .map((r) => ({ detector: r.detector, confidence: r.detection.confidence })),
  };
}
