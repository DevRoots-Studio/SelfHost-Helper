import { normalizeJava } from "./maven.js";

/** What a Gradle build script (Groovy or Kotlin) says, as far as detection needs. */
export interface GradleBuild {
  plugins: Set<string>;
  version?: string;
  /** From a toolchain, `jvmToolchain`, or `sourceCompatibility`. */
  java?: string;
  /** Dependency coordinates, for spotting frameworks. */
  dependencies: string[];
}

const stripComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

export function parseGradleBuild(text: string): GradleBuild {
  const src = stripComments(text);
  const plugins = new Set<string>();
  for (const m of src.matchAll(/\bid\s*\(?\s*["']([\w.-]+)["']/g)) plugins.add(m[1]!);
  for (const m of src.matchAll(/apply\s+plugin\s*:\s*["']([\w.-]+)["']/g)) plugins.add(m[1]!);
  // Kotlin DSL shorthands: `application`, `java`, `` `java-library` ``.
  for (const m of src.matchAll(/^\s*`?(application|java|java-library)`?\s*$/gm)) plugins.add(m[1]!);
  const version = /^\s*version\s*=?\s*["']([^"']+)["']/m.exec(src)?.[1];
  const java =
    /JavaLanguageVersion\.of\(\s*["']?(\d+)/.exec(src)?.[1] ??
    /jvmToolchain\(\s*(\d+)/.exec(src)?.[1] ??
    /sourceCompatibility\s*=\s*(?:JavaVersion\.VERSION_(?:1_)?(\d+)|["']?([\d.]+))/
      .exec(src)
      ?.slice(1)
      .find(Boolean);
  const dependencies = [...src.matchAll(/["']([\w.-]+:[\w.-]+)(?::[^"']*)?["']/g)].map(
    (m) => m[1]!,
  );
  return {
    plugins,
    ...(version && { version }),
    ...(java && { java: normalizeJava(java) }),
    dependencies,
  };
}

/** `rootProject.name` from settings.gradle(.kts). */
export function gradleProjectName(settings: string): string | undefined {
  return /rootProject\.name\s*=\s*["']([^"']+)["']/.exec(stripComments(settings))?.[1];
}

/**
 * The jar a Gradle build leaves in `build/libs/`: `<name>-<version>.jar`, or `<name>.jar` while
 * the version is unspecified (Spring Boot's bootJar and the plain jar task name them alike).
 */
export function gradleJar(name: string, version: string | undefined): string {
  return `build/libs/${name}${version ? `-${version}` : ""}.jar`;
}
