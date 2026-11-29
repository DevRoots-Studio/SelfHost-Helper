/** What a `pom.xml` says, as far as building and running the app goes. */
export interface Pom {
  artifactId?: string;
  version?: string;
  packaging: string;
  finalName?: string;
  /** `<properties>`, plus `project.*` values used in `${…}` references. */
  properties: Record<string, string>;
  /** artifactIds of dependencies and plugins, and of the parent. */
  artifacts: Set<string>;
  parentArtifactId?: string;
  /** `<modules>`: a multi-module build. */
  modules: string[];
}

const stripComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, "");
/** Remove whole elements (and what's inside them). */
const without = (xml: string, ...tags: string[]) =>
  tags.reduce((s, tag) => s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`, "g"), ""), xml);
const first = (xml: string, tag: string) =>
  new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`).exec(xml)?.[1];
const block = (xml: string, tag: string) =>
  new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1];

/** A small, forgiving reader: Maven's own model is far bigger, this takes what detection needs. */
export function parsePom(text: string): Pom {
  const xml = stripComments(text);
  const parent = block(xml, "parent") ?? "";
  // The project's own coordinates: not the parent's, a dependency's or a plugin's.
  const top = without(
    xml,
    "parent",
    "dependencies",
    "dependencyManagement",
    "build",
    "profiles",
    "reporting",
    "properties",
    "modules",
  );
  const properties: Record<string, string> = {};
  for (const m of (block(xml, "properties") ?? "").matchAll(/<([\w.-]+)>\s*([^<]*?)\s*<\/\1>/g)) {
    properties[m[1]!] = m[2]!;
  }
  const artifactId = first(top, "artifactId");
  const version = first(top, "version") ?? first(parent, "version");
  if (artifactId) properties["project.artifactId"] = artifactId;
  if (version) properties["project.version"] = version;
  const artifacts = new Set(
    [...without(xml, "parent").matchAll(/<artifactId>\s*([^<]+?)\s*<\/artifactId>/g)].map(
      (m) => m[1]!,
    ),
  );
  const parentArtifactId = first(parent, "artifactId");
  if (parentArtifactId) artifacts.add(parentArtifactId);
  return {
    ...(artifactId && { artifactId }),
    ...(version && { version }),
    packaging: first(top, "packaging") ?? "jar",
    ...(block(xml, "build") && { finalName: first(block(xml, "build")!, "finalName") }),
    properties,
    artifacts,
    ...(parentArtifactId && { parentArtifactId }),
    modules: [...(block(xml, "modules") ?? "").matchAll(/<module>\s*([^<]+?)\s*<\/module>/g)].map(
      (m) => m[1]!,
    ),
  };
}

/** Fill `${name}` references from the POM's properties; undefined if one can't be resolved. */
export function resolveProperties(value: string, properties: Record<string, string>) {
  let out = value;
  for (let i = 0; i < 5 && out.includes("${"); i++) {
    out = out.replace(/\$\{([^}]+)\}/g, (all, name: string) => properties[name] ?? all);
  }
  return out.includes("${") ? undefined : out;
}

/** The jar `mvn package` leaves in `target/`, when the POM says enough to know its name. */
export function mavenJar(pom: Pom): string | undefined {
  const name =
    pom.finalName ??
    (pom.artifactId && pom.version ? `${pom.artifactId}-${pom.version}` : pom.artifactId);
  const resolved = name && resolveProperties(name, pom.properties);
  return resolved ? `target/${resolved}.jar` : undefined;
}

/** The Java release the POM compiles for (`17`, or `8` for `1.8`). */
export function pomJavaVersion(pom: Pom): string | undefined {
  for (const key of [
    "maven.compiler.release",
    "java.version",
    "maven.compiler.target",
    "maven.compiler.source",
  ]) {
    const value = pom.properties[key];
    const resolved = value && resolveProperties(value, pom.properties);
    if (resolved) return normalizeJava(resolved);
  }
  return undefined;
}

/** `1.8` → `8`, `17.0.2` → `17`; undefined when it isn't a version. */
export function normalizeJava(version: string): string | undefined {
  const m = /^(?:1\.)?(\d+)/.exec(version.trim());
  return m ? String(Number(m[1])) : undefined;
}

/** The version a Maven or Gradle wrapper asks for, from its `distributionUrl`. */
export function wrapperVersion(properties: string, tool: "maven" | "gradle"): string | undefined {
  const url = /^\s*distributionUrl\s*=\s*(.+)$/m.exec(properties)?.[1] ?? "";
  const pattern =
    tool === "maven"
      ? /apache-maven-([\w.-]+?)-bin\.(?:zip|tar\.gz)/
      : /gradle-([\w.-]+?)-(?:bin|all)\.zip/;
  return pattern.exec(url)?.[1];
}
