/** Launch the interactive terminal dashboard (`selfhost ui` / `selfhost top`). */
import type { CliContext } from "../core/context.js";
import { runTuiApp } from "../tui/app.js";

export async function runUiCommand(ctx: CliContext): Promise<number> {
  return runTuiApp(ctx);
}
