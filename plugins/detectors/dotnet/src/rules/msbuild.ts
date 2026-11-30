/** What a project file (`.csproj`, `.fsproj`, `.vbproj`) says, as far as running the app goes. */
export interface DotnetProject {
  /** `Microsoft.NET.Sdk.Web`, `Microsoft.NET.Sdk`, … */
  sdk?: string;
  /** Target framework monikers: `net8.0`, `net9.0-windows`, `net48`. */
  targetFrameworks: string[];
  assemblyName?: string;
  /** `Exe`, `WinExe`, `Library`; undefined means MSBuild's default (a library, except Web SDK). */
  outputType?: string;
  packages: Set<string>;
  isTest: boolean;
}

const stripComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, "");
const first = (xml: string, tag: string) =>
  new RegExp(`<${tag}(?:\\s[^>]*)?>\\s*([^<]*?)\\s*</${tag}>`).exec(xml)?.[1];

/** A small reader: MSBuild's own evaluation is far bigger, this takes what detection needs. */
export function parseProject(text: string): DotnetProject {
  const xml = stripComments(text);
  const sdk =
    /<Project\b[^>]*\bSdk\s*=\s*"([^"/]+)/.exec(xml)?.[1] ??
    /<Sdk\b[^>]*\bName\s*=\s*"([^"/]+)"/.exec(xml)?.[1];
  const frameworks = first(xml, "TargetFrameworks") ?? first(xml, "TargetFramework") ?? "";
  const packages = new Set(
    [...xml.matchAll(/<PackageReference\b[^>]*\bInclude\s*=\s*"([^"]+)"/g)].map((m) => m[1]!),
  );
  const assemblyName = first(xml, "AssemblyName");
  const outputType = first(xml, "OutputType");
  return {
    ...(sdk && { sdk: sdk.trim() }),
    targetFrameworks: frameworks
      .split(";")
      .map((f) => f.trim())
      .filter((f) => f && !f.includes("$(")),
    ...(assemblyName && !assemblyName.includes("$(") && { assemblyName }),
    ...(outputType && { outputType }),
    packages,
    isTest:
      /^true$/i.test(first(xml, "IsTestProject") ?? "") ||
      packages.has("Microsoft.NET.Test.Sdk") ||
      sdk === "MSTest.Sdk",
  };
}

export const isWeb = (p: DotnetProject) =>
  p.sdk === "Microsoft.NET.Sdk.Web" || p.sdk === "Microsoft.NET.Sdk.Razor";

/** `net8.0` → `8.0`, `netcoreapp3.1` → `3.1`; undefined for .NET Framework (`net48`) and others. */
export function channelOf(tfm: string): string | undefined {
  const m = /^net(?:coreapp)?(\d+)\.(\d+)(?:-|$)/.exec(tfm.trim().toLowerCase());
  return m ? `${Number(m[1])}.${Number(m[2])}` : undefined;
}

/** The newest .NET channel among a project's target frameworks. */
export function newestChannel(
  tfms: readonly string[],
): { tfm: string; channel: string } | undefined {
  let best: { tfm: string; channel: string } | undefined;
  for (const tfm of tfms) {
    const channel = channelOf(tfm);
    if (!channel) continue;
    if (!best || compareVersions(channel, best.channel) > 0) best = { tfm, channel };
  }
  return best;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** The SDK version `global.json` pins (it may have comments), when it's a plain version. */
export function globalJsonSdk(text: string): string | undefined {
  try {
    const json = JSON.parse(
      text.replace(
        /("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
        (all, str?: string) => str ?? "",
      ),
    ) as { sdk?: { version?: unknown } };
    const version = json.sdk?.version;
    return typeof version === "string" && /^\d+\.\d+\.\d+/.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}
