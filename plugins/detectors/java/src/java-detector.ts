import type { Plan, PlanEnvVar, Step } from "@selfhost/domain";
import {
  ENV_EXAMPLE_FILES,
  HOST_PLACEHOLDER,
  PORT_PLACEHOLDER,
  parseEnvExample,
  usesPlaceholders,
  type Detection,
  type Detector,
  type SourceSnapshot,
} from "@selfhost/plugin-sdk";
import { gradleJar, gradleProjectName, parseGradleBuild } from "./rules/gradle.js";
import {
  mavenJar,
  normalizeJava,
  parsePom,
  pomJavaVersion,
  wrapperVersion,
} from "./rules/maven.js";

/** Settings the daemon provides itself; never ask the user for them. */
const MANAGED_ENV = new Set(["PORT", "SERVER_PORT"]);
/** The JDK when the app doesn't name one: the newest LTS that today's build tools all run on. */
export const DEFAULT_JAVA = "21";
/** Maven and Gradle when the project has no wrapper saying which (ADR-0040). */
export const DEFAULT_MAVEN = "3.9.11";
export const DEFAULT_GRADLE = "8.14.3";
/** Gradle 8 doesn't run on Java 25 and newer; Gradle 9 does. */
export const DEFAULT_GRADLE_FOR_NEW_JAVA = "9.2.1";

type Framework = "spring-boot" | "quarkus" | undefined;

const MAVEN_BUILD: Step = { command: "mvn", args: ["-B", "-DskipTests", "package"] };
const gradleBuild = (task: string): Step => ({
  command: "gradle",
  args: ["--no-daemon", "-x", "test", task],
});

/** How the built app starts, with the address it listens on as arguments where we know them. */
function startFor(framework: Framework, jar: string, quarkusDir: string): Step {
  if (framework === "spring-boot") {
    return {
      command: "java",
      args: [
        "-jar",
        jar,
        `--server.port=${PORT_PLACEHOLDER}`,
        `--server.address=${HOST_PLACEHOLDER}`,
      ],
    };
  }
  if (framework === "quarkus") {
    return {
      command: "java",
      args: [
        `-Dquarkus.http.port=${PORT_PLACEHOLDER}`,
        `-Dquarkus.http.host=${HOST_PLACEHOLDER}`,
        "-jar",
        `${quarkusDir}/quarkus-app/quarkus-run.jar`,
      ],
    };
  }
  return { command: "java", args: ["-jar", jar] };
}

/** `.java-version` (`17`, `21.0.2`) or `.sdkmanrc` (`java=21.0.2-tem`). */
async function pinnedJava(snapshot: SourceSnapshot): Promise<string | undefined> {
  const file = (await snapshot.readText(".java-version"))?.trim();
  if (file) return normalizeJava(file);
  const sdkman = /^\s*java\s*=\s*([\d.]+)/m.exec((await snapshot.readText(".sdkmanrc")) ?? "")?.[1];
  return sdkman ? normalizeJava(sdkman) : undefined;
}

interface BuildPlan {
  tool: "maven" | "gradle";
  toolVersion: string;
  /** The project's wrapper names the version. */
  pinnedTool: boolean;
  framework: Framework;
  java?: string;
  build: Step;
  start?: Step;
  name?: string;
  warnings: string[];
}

async function mavenPlan(snapshot: SourceSnapshot, files: Set<string>): Promise<BuildPlan> {
  const pom = parsePom((await snapshot.readText("pom.xml")) ?? "");
  const has = (id: string | RegExp) =>
    [...pom.artifacts].some((a) => (typeof id === "string" ? a === id : id.test(a)));
  const framework: Framework =
    has("spring-boot-starter-parent") ||
    has("spring-boot-maven-plugin") ||
    has(/^spring-boot-starter/)
      ? "spring-boot"
      : has(/^quarkus-/)
        ? "quarkus"
        : undefined;
  const wrapper = files.has(".mvn/wrapper/maven-wrapper.properties")
    ? wrapperVersion(
        (await snapshot.readText(".mvn/wrapper/maven-wrapper.properties")) ?? "",
        "maven",
      )
    : undefined;
  const warnings: string[] = [];
  const jar = mavenJar(pom);
  let start: Step | undefined;
  if (pom.modules.length) {
    warnings.push(
      `This is a multi-module build (${pom.modules.join(", ")}). Set the start command to the module that runs.`,
    );
  } else if (pom.packaging !== "jar") {
    warnings.push(`It's packaged as a ${pom.packaging}, which needs an application server to run.`);
  } else if (framework === "quarkus" || jar) {
    start = startFor(framework, jar ?? "", "target");
  } else {
    warnings.push("Couldn't work out the jar's name from pom.xml. Set the start command by hand.");
  }
  if (start && !framework) {
    warnings.push(
      "Make sure the jar runs on its own (it names a Main-Class and bundles its libraries).",
    );
  }
  return {
    tool: "maven",
    toolVersion: wrapper ?? DEFAULT_MAVEN,
    pinnedTool: wrapper !== undefined,
    framework,
    ...(pomJavaVersion(pom) && { java: pomJavaVersion(pom) }),
    build: MAVEN_BUILD,
    ...(start && { start }),
    ...(pom.artifactId && { name: pom.artifactId }),
    warnings,
  };
}

async function gradlePlan(snapshot: SourceSnapshot, files: Set<string>): Promise<BuildPlan> {
  const script = files.has("build.gradle.kts") ? "build.gradle.kts" : "build.gradle";
  const text = (await snapshot.readText(script)) ?? "";
  const gradle = parseGradleBuild(text);
  const settings =
    (await snapshot.readText("settings.gradle.kts")) ??
    (await snapshot.readText("settings.gradle"));
  const name = (settings && gradleProjectName(settings)) ?? snapshot.folderName;
  const props = (await snapshot.readText("gradle.properties")) ?? "";
  const version = gradle.version ?? /^\s*version\s*=\s*(\S+)/m.exec(props)?.[1];
  const framework: Framework = gradle.plugins.has("org.springframework.boot")
    ? "spring-boot"
    : gradle.plugins.has("io.quarkus")
      ? "quarkus"
      : undefined;
  const wrapper = files.has("gradle/wrapper/gradle-wrapper.properties")
    ? wrapperVersion(
        (await snapshot.readText("gradle/wrapper/gradle-wrapper.properties")) ?? "",
        "gradle",
      )
    : undefined;
  const warnings: string[] = [];
  const multi = /^\s*include\b/m.test(settings ?? "");
  const mainClass = /mainClass(?:Name)?\s*(?:\.set\()?\s*=?\s*["']([\w.$]+)["']/.exec(text)?.[1];

  let build: Step;
  let start: Step | undefined;
  if (framework === "spring-boot") {
    build = gradleBuild("bootJar");
    if (name) start = startFor(framework, gradleJar(name, version), "build");
  } else if (framework === "quarkus") {
    build = gradleBuild("quarkusBuild");
    start = startFor(framework, "", "build");
  } else if (gradle.plugins.has("application") && mainClass && name) {
    // installDist puts the app and every library in build/install/<name>/lib; `java` expands the `*`.
    build = gradleBuild("installDist");
    start = { command: "java", args: ["-cp", `build/install/${name}/lib/*`, mainClass] };
  } else {
    build = gradleBuild("assemble");
    if (name) {
      start = startFor(undefined, gradleJar(name, version), "build");
      warnings.push(
        "Make sure the jar runs on its own (it names a Main-Class and bundles its libraries).",
      );
    }
  }
  if (multi && !framework) {
    warnings.push(
      "This is a multi-project build. Check that the start command runs the right project.",
    );
  }
  if (!start) warnings.push("Couldn't work out what to run. Set the start command by hand.");
  return {
    tool: "gradle",
    toolVersion: wrapper ?? DEFAULT_GRADLE,
    pinnedTool: wrapper !== undefined,
    framework,
    ...(gradle.java && { java: gradle.java }),
    build,
    ...(start && { start }),
    ...(name && { name }),
    warnings,
  };
}

/**
 * Java apps (09-detection-pipeline, ADR-0040): Maven (`pom.xml`) or Gradle (`build.gradle[.kts]`),
 * built with a managed JDK and the Maven/Gradle version the project's wrapper names. Spring Boot
 * and Quarkus get the port and address as arguments; other apps run their jar.
 */
export const javaDetector: Detector = {
  id: "java",
  ecosystems: ["java"],

  async detect(snapshot: SourceSnapshot): Promise<Detection | null> {
    const files = new Set(snapshot.files);
    const maven = files.has("pom.xml");
    const gradle = files.has("build.gradle") || files.has("build.gradle.kts");
    if (!maven && !gradle) return null;
    const p = maven ? await mavenPlan(snapshot, files) : await gradlePlan(snapshot, files);

    const pinned = await pinnedJava(snapshot);
    const java = pinned ?? p.java;
    const version = java ?? DEFAULT_JAVA;
    if (p.tool === "gradle" && !p.pinnedTool && Number(version) >= 25) {
      p.toolVersion = DEFAULT_GRADLE_FOR_NEW_JAVA;
    }
    const what =
      p.framework === "spring-boot"
        ? "a Spring Boot app"
        : p.framework === "quarkus"
          ? "a Quarkus app"
          : "a Java app";
    const toolName = p.tool === "maven" ? "Maven" : "Gradle";
    const explanation = [
      `This is ${what}, built with ${toolName} ${p.toolVersion}.`,
      java
        ? `It runs on Java ${version} (Eclipse Temurin).`
        : `It runs on Java ${version} (Eclipse Temurin; the app doesn't name a version).`,
      p.start ? `It starts with: ${[p.start.command, ...p.start.args].join(" ")}` : "",
    ].filter(Boolean);

    const warnings = [...p.warnings];
    if (p.start && !usesPlaceholders(p.start.args)) {
      warnings.push("Make sure the app listens on the port in the PORT setting.");
    }

    const plan: Plan = {
      detector: "java",
      confidence: 0,
      runtime: { name: "java", version, source: "managed", ...(!java && { flexible: true }) },
      packageManager: `${p.tool}@${p.toolVersion}`,
      install: [],
      build: [p.build],
      ...(p.start && { start: p.start }),
      workdir: ".",
      ports: [{ name: "web", protocol: "http" }],
      env: await envFromExamples(snapshot, files),
      ...(p.start && {
        // Spring Boot and Quarkus take several seconds to start; the first checks wait for them.
        healthCheck: { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 },
      }),
      notes: explanation,
    };
    plan.confidence = !p.start ? 0.3 : p.framework ? 0.9 : 0.75;

    return {
      confidence: plan.confidence,
      specificity: p.framework ? 2 : 1,
      plan,
      explanation,
      warnings,
      ...(p.name && { suggestedName: p.name }),
    };
  },
};

async function envFromExamples(
  snapshot: SourceSnapshot,
  files: ReadonlySet<string>,
): Promise<PlanEnvVar[]> {
  const file = ENV_EXAMPLE_FILES.find((f) => files.has(f));
  const text = file ? await snapshot.readText(file) : undefined;
  return text ? parseEnvExample(text).filter((v) => !MANAGED_ENV.has(v.key)) : [];
}
