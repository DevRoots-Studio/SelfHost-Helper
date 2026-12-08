/**
 * Plain-words explanations for step failures we can recognise from their output, added to the
 * deployment's error so people don't have to read the logs to know what to do.
 */

/** How many of a failed step's last output lines are kept to recognise its failure. */
export const HINT_LINES = 80;

/** A hint ends without a full stop: the engine adds "The logs show what went wrong." after it. */
export function stepHint(opts: {
  runtime: string | undefined;
  platform: NodeJS.Platform;
  lines: readonly string[];
}): string | undefined {
  // The managed Ruby on Windows is RubyInstaller's archive without its DevKit: gems with C code
  // (Puma, so most Sinatra and Rails apps) can't compile.
  if (
    opts.runtime === "ruby" &&
    opts.platform === "win32" &&
    opts.lines.some((l) =>
      /Failed to build gem native extension|MSYS2 could not be found|ridk install|'make' is not recognized|make: not found/i.test(
        l,
      ),
    )
  ) {
    return (
      "A gem this app uses has C code, and Ruby on Windows needs MSYS2's compiler to build it. " +
      "Install MSYS2 (msys2.org) in C:\\msys64, run `pacman -S mingw-w64-ucrt-x86_64-toolchain` in " +
      "its terminal, then deploy again, or run this app with Docker"
    );
  }
  return undefined;
}
