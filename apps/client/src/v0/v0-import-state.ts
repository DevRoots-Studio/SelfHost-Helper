import fs from "node:fs";
import path from "node:path";

/**
 * What the v0 importer did on this computer (ADR-0017), in `v0-import.json` next to the app's
 * other files: which v0 apps became which V1 apps, and whether the person said not to offer the
 * import again. It makes the import safe to run again: apps already brought over are skipped.
 */

export interface V0ImportState {
  /** v0 app uuid → the V1 app it became. */
  imported: Record<string, { connectionId: string; projectId: string; at: number }>;
  /** v0 group id → the V1 group it became, per connection. */
  categories: Record<string, { connectionId: string; categoryId: string }>;
  /** The person dismissed the offer (it stays in Settings). */
  dismissedAt: number | null;
}

const EMPTY: V0ImportState = { imported: {}, categories: {}, dismissedAt: null };

export class V0ImportStore {
  constructor(private readonly file: string) {}

  read(): V0ImportState {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<V0ImportState>;
      return {
        imported: parsed.imported && typeof parsed.imported === "object" ? parsed.imported : {},
        categories:
          parsed.categories && typeof parsed.categories === "object" ? parsed.categories : {},
        dismissedAt: typeof parsed.dismissedAt === "number" ? parsed.dismissedAt : null,
      };
    } catch {
      return structuredClone(EMPTY);
    }
  }

  update(change: (state: V0ImportState) => void): V0ImportState {
    const state = this.read();
    change(state);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    return state;
  }
}
