import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "./download.js";

/** Official downloads: Maven from Maven Central (`.sha512`), Gradle from gradle.org (`.sha256`). */
export const MAVEN_CENTRAL = "https://repo.maven.apache.org/maven2";
export const GRADLE_DISTRIBUTIONS = "https://services.gradle.org/distributions";

export type BuildTool = "maven" | "gradle";

/** `maven@3.9.9` → { tool, version }; undefined for anything else. */
export function parseBuildTool(
  packageManager: string | undefined,
): { tool: BuildTool; version: string } | undefined {
  const m = /^(maven|gradle)@([\w.-]+)$/.exec(packageManager ?? "");
  return m ? { tool: m[1] as BuildTool, version: m[2]! } : undefined;
}

export function buildToolUrls(tool: BuildTool, version: string, mirror?: string) {
  if (tool === "maven") {
    const base = (mirror ?? MAVEN_CENTRAL).replace(/\/+$/, "");
    const url = `${base}/org/apache/maven/apache-maven/${version}/apache-maven-${version}-bin.tar.gz`;
    return { url, checksumUrl: `${url}.sha512`, algorithm: "sha512" as const };
  }
  const base = (mirror ?? GRADLE_DISTRIBUTIONS).replace(/\/+$/, "");
  const url = `${base}/gradle-${version}-bin.zip`;
  return { url, checksumUrl: `${url}.sha256`, algorithm: "sha256" as const };
}

/** Unzip with the JDK's own `jar` tool: Linux's tar can't read zip files. */
function unzipWithJar(jar: string, archive: string, into: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    execFile(jar, ["xf", archive], { cwd: into, signal, windowsHide: true }, (error) =>
      error
        ? reject(new Error(`Couldn't unpack Gradle: ${error.message}`, { cause: error }))
        : resolve(),
    );
  });
}

/**
 * Download Maven or Gradle, verify it against the checksum published next to it, and keep it at
 * `<dir>/<tool>/<version>` (10-toolchain "managed downloads"). Idempotent.
 */
export async function installBuildTool(opts: {
  /** `<dataDir>/tools` */
  dir: string;
  tool: BuildTool;
  version: string;
  /** The JDK whose `jar` unpacks Gradle's zip. */
  javaHome: string;
  /** Maven's local repository, written into its settings so `bin/mvn` in the console uses it too. */
  repository?: string;
  mirror?: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<string> {
  const target = path.join(opts.dir, opts.tool, opts.version);
  if (fs.existsSync(path.join(target, INSTALL_MARKER))) return target;
  const name = `${opts.tool === "maven" ? "Maven" : "Gradle"} ${opts.version}`;
  const { url, checksumUrl, algorithm } = buildToolUrls(opts.tool, opts.version, opts.mirror);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const work = fs.mkdtempSync(path.join(path.dirname(target), ".download-"));
  try {
    const sums = await opts.fetch(checksumUrl, { signal: opts.signal });
    if (!sums.ok) throw new Error(`Couldn't get the checksum for ${name} (HTTP ${sums.status})`);
    const digest = /^([a-f0-9]{64,128})\b/i.exec((await sums.text()).trim())?.[1];
    if (!digest) throw new Error(`No checksum published for ${name}`);
    const archive = path.join(work, path.basename(url));
    await downloadVerified({
      url,
      digest,
      algorithm,
      file: archive,
      what: name,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    if (opts.tool === "gradle") {
      const jar = path.join(opts.javaHome, "bin", process.platform === "win32" ? "jar.exe" : "jar");
      await unzipWithJar(jar, archive, unpacked, opts.signal);
    } else {
      await unpack(archive, unpacked, name, opts.signal);
    }
    const [top] = fs.readdirSync(unpacked);
    if (!top || !fs.existsSync(path.join(unpacked, top, "lib"))) {
      throw new Error(`Unexpected ${name} archive layout (lib missing)`);
    }
    const home = path.join(unpacked, top);
    if (opts.tool === "maven" && opts.repository) setMavenRepository(home, opts.repository);
    // `jar` doesn't keep file modes: the console runs bin/gradle as a script.
    if (opts.tool === "gradle" && process.platform !== "win32") {
      fs.chmodSync(path.join(home, "bin", "gradle"), 0o755);
    }
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(home, target);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed ${name}`);
    return target;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

const xmlText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Point Maven's global settings at the engine's repository (a user's own settings still win). */
export function setMavenRepository(home: string, repository: string): void {
  const file = path.join(home, "conf", "settings.xml");
  const settings = fs.readFileSync(file, "utf8");
  const line = `<localRepository>${xmlText(repository)}</localRepository>`;
  fs.writeFileSync(
    file,
    settings.replace(/<settings\b[^>]*>/, (open) => `${open}\n  ${line}`),
  );
}

/**
 * The `java` arguments that start Maven, as `bin/mvn` would: its class loader, configuration and
 * home, with the local repository in the engine's data folder.
 */
export function mavenLaunch(home: string, opts: { workdir: string; repository: string }): string[] {
  const boot = path.join(home, "boot");
  const classworlds = fs.readdirSync(boot).find((f) => /^plexus-classworlds-.*\.jar$/.test(f));
  if (!classworlds) throw new Error(`Maven at ${home} has no plexus-classworlds jar`);
  return [
    "-classpath",
    path.join(boot, classworlds),
    `-Dclassworlds.conf=${path.join(home, "bin", "m2.conf")}`,
    `-Dmaven.home=${home}`,
    `-Dlibrary.jansi.path=${path.join(home, "lib", "jansi-native")}`,
    `-Dmaven.multiModuleProjectDirectory=${opts.workdir}`,
    `-Dmaven.repo.local=${opts.repository}`,
    "org.codehaus.plexus.classworlds.launcher.Launcher",
  ];
}

/**
 * The `java` arguments that start Gradle, read from its own `bin/gradle` script so they follow
 * each release: newer ones run a jar (`-jar lib/gradle-gradle-cli-main-*.jar`) with an agent,
 * older ones a main class from `lib/gradle-launcher-*.jar`.
 */
export function gradleLaunch(home: string): string[] {
  const script = fs.readFileSync(path.join(home, "bin", "gradle"), "utf8");
  const resolve = (p: string) => path.join(home, ...p.split("/"));
  const jvmLine = /^DEFAULT_JVM_OPTS=(.*)$/m.exec(script)?.[1] ?? "";
  const jvm = [...jvmLine.matchAll(/(-X[\w]+|-javaagent:\$APP_HOME\/([^"\\]+))/g)].map((m) =>
    m[2] ? `-javaagent:${resolve(m[2])}` : m[1]!,
  );
  const launch = [`-Dorg.gradle.appname=gradle`];
  const jar = /-jar\s+"\$APP_HOME\/(lib\/[^"]+\.jar)"/.exec(script)?.[1];
  if (jar) return [...jvm, ...launch, "-jar", resolve(jar)];
  const classpath = /^CLASSPATH=\$APP_HOME\/(lib\/[^\s"]+\.jar)/m.exec(script)?.[1];
  if (classpath) {
    return [...jvm, ...launch, "-classpath", resolve(classpath), "org.gradle.launcher.GradleMain"];
  }
  throw new Error(`Don't know how to start the Gradle at ${home}`);
}
