import type { Plan } from "@selfhost/domain";

/**
 * A read-only snapshot of a source tree. Detectors are pure over it:
 * no network, no process execution (09-detection-pipeline).
 */
export interface SourceSnapshot {
  /** Relative POSIX paths of all files (ignore rules already applied). */
  files: readonly string[];
  /** Read a small text file (key manifests only); undefined if missing or too large. */
  readText(relativePath: string): Promise<string | undefined>;
  /** The folder's own name, when known (some builds name their output after it). */
  folderName?: string;
}

export interface Detection {
  /** 0..1 — how sure the detector is that this is its stack. */
  confidence: number;
  /** Framework-level detections beat language-level ones at equal confidence. */
  specificity: number;
  plan: Plan;
  /** Plain-language explanation lines shown on the review screen. */
  explanation: readonly string[];
  warnings: readonly string[];
  /** The app's own name from its manifest (e.g. pyproject's `[project].name`), if it has one. */
  suggestedName?: string;
}

export interface Detector {
  id: string;
  ecosystems: readonly string[];
  detect(snapshot: SourceSnapshot): Promise<Detection | null>;
}
