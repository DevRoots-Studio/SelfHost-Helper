/** Ruby minors with a managed build, newest first (ADR-0043). */
export const SUPPORTED_RUBIES = ["3.4", "3.3"] as const;
export const DEFAULT_RUBY = SUPPORTED_RUBIES[0];

/**
 * Gem names an app depends on: the locked specs in Gemfile.lock (every gem, including ones pulled
 * in by others), plus `gem "name"` lines in the Gemfile.
 */
export function gemsOf(opts: { gemfile?: string; lockfile?: string }): Set<string> {
  const gems = new Set<string>();
  if (opts.lockfile) {
    // GEM/PATH/GIT sections list `specs:` (4 spaces: the gems, 6: what they need);
    // DEPENDENCIES lists what the Gemfile asks for (2 spaces).
    let section = "";
    for (const line of opts.lockfile.split(/\r?\n/)) {
      if (/^\S/.test(line)) {
        section = line.trim();
        continue;
      }
      const m =
        section === "DEPENDENCIES"
          ? /^ {2}([A-Za-z0-9_.-]+)/.exec(line)
          : ["GEM", "PATH", "GIT"].includes(section)
            ? /^ {4}([A-Za-z0-9_.-]+) \(/.exec(line)
            : null;
      if (m?.[1]) gems.add(m[1]);
    }
  }
  if (opts.gemfile) {
    for (const m of opts.gemfile.matchAll(/^\s*gem\s*\(?\s*["']([A-Za-z0-9_.-]+)["']/gm)) {
      if (m[1]) gems.add(m[1]);
    }
  }
  return gems;
}

export interface RubyVersion {
  /** "3.4" or "3.3.4": the managed minor, and the `ruby:<version>` image tag. */
  version: string;
  source: ".ruby-version" | ".tool-versions" | "Gemfile" | "Gemfile.lock" | "default";
  /** The Gemfile asks for exactly this version; Bundler refuses any other. */
  exact?: string;
}

const plain = (v: string | undefined) =>
  /^(?:ruby-)?(\d+\.\d+(?:\.\d+)?)/.exec(v?.trim() ?? "")?.[1];

/** `ruby "3.3.4"`, `ruby "~> 3.3"`, `ruby ">= 3.2"`; `ruby file: ".ruby-version"` reads that file. */
function fromGemfile(gemfile: string): { version: string; exact: boolean } | "file" | undefined {
  const line = /^\s*ruby\s*\(?\s*(.+)$/m.exec(gemfile)?.[1];
  if (!line) return undefined;
  if (/file:/.test(line)) return "file";
  const m = /["'](=|~>|>=|>)?\s*(\d+\.\d+(?:\.\d+)?)/.exec(line);
  if (!m?.[2]) return undefined;
  return { version: m[2], exact: !m[1] || m[1] === "=" };
}

/** `>= 3.1` and `> 3.1` allow the newest supported Ruby; `~> 3.3` and exact versions don't move. */
function rangeAllowsNewest(gemfile: string): boolean {
  return /^\s*ruby\s*\(?\s*["'](>=|>)/m.test(gemfile);
}

/** From `.ruby-version`, `.tool-versions`, the Gemfile, then Gemfile.lock; else the newest one. */
export function resolveRubyVersion(opts: {
  rubyVersionFile?: string | undefined;
  toolVersions?: string | undefined;
  gemfile?: string | undefined;
  lockfile?: string | undefined;
}): RubyVersion {
  const gem = opts.gemfile ? fromGemfile(opts.gemfile) : undefined;
  const exact =
    gem && gem !== "file" && gem.exact && gem.version.split(".").length > 2
      ? gem.version
      : undefined;
  const withExact = (v: RubyVersion): RubyVersion => {
    const pinned =
      exact ?? (gem === "file" && v.source === ".ruby-version" ? v.version : undefined);
    return pinned && pinned.split(".").length > 2 ? { ...v, exact: pinned } : v;
  };
  const file = plain(
    opts.rubyVersionFile
      ?.split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("#")),
  );
  if (file) return withExact({ version: file, source: ".ruby-version" });
  const tool = plain(/^ruby\s+(\S+)/m.exec(opts.toolVersions ?? "")?.[1]);
  if (tool) return withExact({ version: tool, source: ".tool-versions" });
  if (gem && gem !== "file" && !rangeAllowsNewest(opts.gemfile ?? "")) {
    return withExact({ version: gem.version, source: "Gemfile" });
  }
  const locked = /^RUBY VERSION\s*\r?\n\s+ruby (\d+\.\d+\.\d+)/m.exec(opts.lockfile ?? "")?.[1];
  if (locked) return { version: locked, source: "Gemfile.lock" };
  return { version: DEFAULT_RUBY, source: "default" };
}
