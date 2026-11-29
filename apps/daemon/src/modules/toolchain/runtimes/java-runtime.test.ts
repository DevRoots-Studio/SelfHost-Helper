import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildToolUrls, gradleLaunch, mavenLaunch, parseBuildTool } from "./java-build-tools.js";
import { featureOf, javaExecutable, parseTemurinAssets, temurinUrl } from "./java-install.js";
import { JavaRuntimeProvider } from "./java-runtime.js";

const silent = { signal: new AbortController().signal, log: () => {} };
const tarCommand =
  process.platform === "win32"
    ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";
const ext = process.platform === "win32" ? "zip" : "tar.gz";

describe("Java downloads", () => {
  it("asks Adoptium for this computer's JDK and reads its answer", () => {
    expect(temurinUrl("https://api.adoptium.net/", "21", "darwin", "arm64")).toBe(
      "https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=aarch64&image_type=jdk&os=mac&vendor=eclipse",
    );
    expect(() => temurinUrl("x", "21", "aix", "ppc64")).toThrow(/aix ppc64/);
    expect(
      parseTemurinAssets([
        {
          release_name: "jdk-21.0.5+11",
          binary: { package: { link: "https://x/j.tar.gz", name: "j.tar.gz", checksum: "ab" } },
        },
      ]),
    ).toEqual({
      releaseName: "jdk-21.0.5+11",
      link: "https://x/j.tar.gz",
      name: "j.tar.gz",
      checksum: "ab",
    });
    expect(parseTemurinAssets({ errorMessage: "nope" })).toBeUndefined();
    expect(featureOf("jdk-21.0.5+11")).toBe("21");
    expect(featureOf("jdk8u432-b06")).toBe("8");
  });

  it("knows where Maven and Gradle come from", () => {
    expect(parseBuildTool("maven@3.9.9")).toEqual({ tool: "maven", version: "3.9.9" });
    expect(parseBuildTool("pnpm@9")).toBeUndefined();
    expect(buildToolUrls("maven", "3.9.9")).toEqual({
      url: "https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.tar.gz",
      checksumUrl:
        "https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.tar.gz.sha512",
      algorithm: "sha512",
    });
    expect(buildToolUrls("gradle", "8.14.3").checksumUrl).toBe(
      "https://services.gradle.org/distributions/gradle-8.14.3-bin.zip.sha256",
    );
  });
});

describe("launching build tools with java", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-java-launch-"));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const gradleHome = (name: string, script: string) => {
    const home = path.join(tmp, name);
    fs.mkdirSync(path.join(home, "bin"), { recursive: true });
    fs.writeFileSync(path.join(home, "bin", "gradle"), script);
    return home;
  };

  it("starts Gradle 8/9 with its agent and cli jar, and Gradle 7 with its main class", () => {
    const g8 = gradleHome(
      "g8",
      [
        `DEFAULT_JVM_OPTS='"-Xmx64m" "-Xms64m"'" \\"-javaagent:$APP_HOME/lib/agents/gradle-instrumentation-agent-8.14.3.jar\\""`,
        `set -- \\`,
        `        "-Dorg.gradle.appname=$APP_BASE_NAME" \\`,
        `        -classpath "$CLASSPATH" \\`,
        `        -jar "$APP_HOME/lib/gradle-gradle-cli-main-8.14.3.jar" \\`,
      ].join("\n"),
    );
    expect(gradleLaunch(g8)).toEqual([
      "-Xmx64m",
      "-Xms64m",
      `-javaagent:${path.join(g8, "lib", "agents", "gradle-instrumentation-agent-8.14.3.jar")}`,
      "-Dorg.gradle.appname=gradle",
      "-jar",
      path.join(g8, "lib", "gradle-gradle-cli-main-8.14.3.jar"),
    ]);
    const g7 = gradleHome(
      "g7",
      `DEFAULT_JVM_OPTS='"-Xmx64m" "-Xms64m"'\nCLASSPATH=$APP_HOME/lib/gradle-launcher-7.6.4.jar\n`,
    );
    expect(gradleLaunch(g7).slice(-3)).toEqual([
      "-classpath",
      path.join(g7, "lib", "gradle-launcher-7.6.4.jar"),
      "org.gradle.launcher.GradleMain",
    ]);
    expect(() => gradleLaunch(gradleHome("odd", "#!/bin/sh\n"))).toThrow(/Don't know how/);
  });

  it("starts Maven through its class loader, with the repository it's given", () => {
    const home = path.join(tmp, "maven");
    fs.mkdirSync(path.join(home, "boot"), { recursive: true });
    fs.writeFileSync(path.join(home, "boot", "plexus-classworlds-2.9.0.jar"), "");
    expect(mavenLaunch(home, { workdir: "/app", repository: "/data/repo" })).toEqual([
      "-classpath",
      path.join(home, "boot", "plexus-classworlds-2.9.0.jar"),
      `-Dclassworlds.conf=${path.join(home, "bin", "m2.conf")}`,
      `-Dmaven.home=${home}`,
      `-Dlibrary.jansi.path=${path.join(home, "lib", "jansi-native")}`,
      "-Dmaven.multiModuleProjectDirectory=/app",
      "-Dmaven.repo.local=/data/repo",
      "org.codehaus.plexus.classworlds.launcher.Launcher",
    ]);
  });
});

/** A local Adoptium API and Maven mirror serving fake releases in the real layouts. */
describe("JavaRuntimeProvider", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-java-rt-"));
  let served: Record<string, Buffer | string> = {};
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? "");
    const body = served[(req.url ?? "").split("?")[0]!];
    if (body === undefined) res.writeHead(404).end();
    else res.end(body);
  });
  let base = "";

  function archive(name: string, top: string, files: Record<string, string>, format = ext) {
    const staging = path.join(tmp, `staging-${name}`);
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(staging, top, file)), { recursive: true });
      fs.writeFileSync(path.join(staging, top, file), content);
    }
    const out = path.join(tmp, `${name}.${format}`);
    const flags = format === "zip" ? ["-a", "-cf"] : ["-czf"];
    execFileSync(tarCommand, [...flags, out, "-C", staging, top]);
    return fs.readFileSync(out);
  }

  function serveJdk(release: string, feature: string, checksum?: string) {
    const jdk = archive(release, release, {
      [path.relative("", javaExecutable("")).split(path.sep).join("/")]: "fake java",
    });
    served[`/v3/assets/latest/${feature}/hotspot`] = JSON.stringify([
      {
        release_name: release,
        binary: {
          package: {
            link: `${base}/jdk/${release}.${ext}`,
            name: `${release}.${ext}`,
            checksum: checksum ?? crypto.hash("sha256", jdk),
          },
        },
      },
    ]);
    served[`/jdk/${release}.${ext}`] = jdk;
  }

  function serveMaven(version: string) {
    const tgz = archive(
      `maven-${version}`,
      `apache-maven-${version}`,
      {
        "boot/plexus-classworlds-2.9.0.jar": "",
        "bin/m2.conf": "main is org.apache.maven.cli.MavenCli from plexus.core\n",
        "lib/maven-core.jar": "",
        "conf/settings.xml":
          '<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0">\n</settings>\n',
      },
      "tar.gz",
    );
    const at = `/maven/org/apache/maven/apache-maven/${version}/apache-maven-${version}-bin.tar.gz`;
    served[at] = tgz;
    served[`${at}.sha512`] = `${crypto.hash("sha512", tgz)}  apache-maven-${version}-bin.tar.gz\n`;
  }

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("installs a JDK and Maven, and runs Maven with that JDK", async () => {
    served = {};
    serveJdk("jdk-21.0.5+11", "21");
    serveMaven("3.9.9");
    const dataDir = path.join(tmp, "data-a");
    const lines: string[] = [];
    const provider = new JavaRuntimeProvider({ dataDir, api: base, mavenMirror: `${base}/maven` });
    const env = await provider.ensure(
      { name: "java", version: "21", source: "managed" },
      { ...silent, log: (l) => lines.push(l), packageManager: "maven@3.9.9", workdir: "/app" },
    );
    const home = path.join(dataDir, "runtimes", "java", "jdk-21.0.5+11");
    expect(env).toMatchObject({ name: "java", version: "21.0.5+11", source: "managed" });
    expect(env.env).toEqual({
      JAVA_HOME: home,
      GRADLE_USER_HOME: path.join(dataDir, "cache", "gradle"),
    });
    expect(lines).toEqual(
      expect.arrayContaining([
        "Getting Java 21…",
        "Installed Java 21.0.5+11",
        "Installed Maven 3.9.9",
      ]),
    );
    const mvn = await env.resolve({ command: "mvn", args: ["-B", "package"] }, silent);
    expect(mvn.command).toBe(javaExecutable(home));
    expect(mvn.args.slice(-3)).toEqual([
      "org.codehaus.plexus.classworlds.launcher.Launcher",
      "-B",
      "package",
    ]);
    expect(mvn.args).toContain(
      `-Dmaven.repo.local=${path.join(dataDir, "cache", "maven", "repository")}`,
    );
    // `mvn` typed in the console finds the same repository through Maven's settings.
    const mavenHome = path.join(dataDir, "tools", "maven", "3.9.9");
    expect(env.pathDirs).toEqual([path.join(home, "bin"), path.join(mavenHome, "bin")]);
    expect(fs.readFileSync(path.join(mavenHome, "conf", "settings.xml"), "utf8")).toContain(
      `<localRepository>${path.join(dataDir, "cache", "maven", "repository")}</localRepository>`,
    );
    // The wrapper script name means the same thing, and Gradle isn't there to run.
    expect((await env.resolve({ command: "./mvnw", args: [] }, silent)).command).toBe(
      javaExecutable(home),
    );
    await expect(env.resolve({ command: "gradle", args: [] }, silent)).rejects.toThrow(
      /isn't built with Gradle/,
    );
    // No Gradle daemon outlives a build.
    expect(
      fs.readFileSync(path.join(dataDir, "cache", "gradle", "gradle.properties"), "utf8"),
    ).toBe("org.gradle.daemon=false\n");
  });

  it("refuses a JDK whose checksum doesn't match", async () => {
    served = {};
    serveJdk("jdk-17.0.13+11", "17", "0".repeat(64));
    const provider = new JavaRuntimeProvider({
      dataDir: path.join(tmp, "data-b"),
      api: base,
      systemJava: () => Promise.resolve(undefined),
    });
    await expect(
      provider.ensure({ name: "java", version: "17", source: "managed" }, silent),
    ).rejects.toThrow(/Java 17 isn't available: .*checksum mismatch/);
  });

  it("works offline with an installed JDK, else the computer's own of that release", async () => {
    served = {};
    serveJdk("jdk-21.0.5+11", "21");
    const dataDir = path.join(tmp, "data-c");
    await new JavaRuntimeProvider({ dataDir, api: base }).ensure(
      { name: "java", version: "21", source: "managed" },
      silent,
    );
    const lines: string[] = [];
    const offline = new JavaRuntimeProvider({
      dataDir,
      api: "http://127.0.0.1:9",
      systemJava: () => Promise.resolve({ home: "/usr/lib/jvm/java-17", feature: "17" }),
    });
    const installed = await offline.ensure(
      { name: "java", version: "21", source: "managed" },
      { ...silent, log: (l) => lines.push(l) },
    );
    expect(installed).toMatchObject({ version: "21.0.5+11", source: "managed" });
    expect(lines[0]).toMatch(/^Using already installed Java 21.0.5\+11/);
    const system = await offline.ensure({ name: "java", version: "17", source: "managed" }, silent);
    expect(system).toMatchObject({ version: "17", source: "system" });
    await expect(
      offline.ensure({ name: "java", version: "11", source: "managed" }, silent),
    ).rejects.toThrow(/Java 11 isn't available/);
  });
});
