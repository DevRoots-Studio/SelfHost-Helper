import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { javaDetector } from "./java-detector.js";
import { gradleProjectName, parseGradleBuild } from "./rules/gradle.js";
import {
  mavenJar,
  normalizeJava,
  parsePom,
  pomJavaVersion,
  wrapperVersion,
} from "./rules/maven.js";

const detect = (files: Record<string, string>, folder?: string) =>
  javaDetector.detect(memorySnapshot(files, folder));
const tcp = { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 };

const SPRING_POM = `<?xml version="1.0" encoding="UTF-8"?>
<project>
  <modelVersion>4.0.0</modelVersion>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.4.1</version>
  </parent>
  <groupId>com.example</groupId>
  <artifactId>orders</artifactId>
  <version>\${revision}</version>
  <!-- <artifactId>not-this</artifactId> -->
  <properties>
    <revision>1.2.0</revision>
    <java.version>17</java.version>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-web</artifactId>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-maven-plugin</artifactId>
      </plugin>
    </plugins>
  </build>
</project>
`;

describe("pom.xml", () => {
  it("reads the project's own coordinates and resolves properties", () => {
    const pom = parsePom(SPRING_POM);
    expect(pom).toMatchObject({ artifactId: "orders", version: "${revision}", packaging: "jar" });
    expect(pom.parentArtifactId).toBe("spring-boot-starter-parent");
    expect(mavenJar(pom)).toBe("target/orders-1.2.0.jar");
    expect(pomJavaVersion(pom)).toBe("17");
    expect(pom.artifacts.has("not-this")).toBe(false);
  });

  it("prefers finalName, reads 1.8 as 8, and gives up on unknown properties", () => {
    const pom = parsePom(
      "<project><artifactId>x</artifactId><version>1</version><properties><maven.compiler.source>1.8</maven.compiler.source></properties><build><finalName>app-${env.BUILD}</finalName></build></project>",
    );
    expect(pomJavaVersion(pom)).toBe("8");
    expect(mavenJar(pom)).toBeUndefined();
    expect(normalizeJava("21.0.2")).toBe("21");
  });

  it("reads wrapper versions", () => {
    expect(
      wrapperVersion(
        "distributionUrl=https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.zip\n",
        "maven",
      ),
    ).toBe("3.9.9");
    expect(
      wrapperVersion(
        "distributionUrl=https\\://services.gradle.org/distributions/gradle-8.10.2-all.zip\n",
        "gradle",
      ),
    ).toBe("8.10.2");
  });
});

describe("Gradle scripts", () => {
  it("reads plugins, version, Java and dependencies from Groovy and Kotlin", () => {
    expect(
      parseGradleBuild(`plugins {
  id 'java'
  id 'org.springframework.boot' version '3.4.1'
}
version = '0.0.1-SNAPSHOT'
java { toolchain { languageVersion = JavaLanguageVersion.of(21) } }
dependencies { implementation 'org.springframework.boot:spring-boot-starter-web' }
`),
    ).toMatchObject({
      plugins: new Set(["java", "org.springframework.boot"]),
      version: "0.0.1-SNAPSHOT",
      java: "21",
      dependencies: ["org.springframework.boot:spring-boot-starter-web"],
    });
    expect(
      parseGradleBuild(
        `plugins {\n    application\n    id("io.quarkus")\n}\nkotlin { jvmToolchain(17) }\n`,
      ),
    ).toMatchObject({ plugins: new Set(["application", "io.quarkus"]), java: "17" });
    expect(parseGradleBuild("sourceCompatibility = JavaVersion.VERSION_1_8").java).toBe("8");
    expect(gradleProjectName(`rootProject.name = "shop" // the shop`)).toBe("shop");
  });
});

describe("java detector", () => {
  it("ignores folders without Maven or Gradle", async () => {
    expect(await detect({ "Main.java": "class Main {}" })).toBeNull();
  });

  it("plans a Spring Boot app built with Maven", async () => {
    const detection = await detect({
      "pom.xml": SPRING_POM,
      ".mvn/wrapper/maven-wrapper.properties":
        "distributionUrl=https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.zip\n",
      "src/main/java/com/example/App.java": "",
      ".env.example": "SERVER_PORT=8080\nDB_URL=\n",
    });
    expect(detection).toMatchObject({
      confidence: 0.9,
      specificity: 2,
      warnings: [],
      suggestedName: "orders",
    });
    expect(detection?.plan).toEqual({
      detector: "java",
      confidence: 0.9,
      runtime: { name: "java", version: "17", source: "managed" },
      packageManager: "maven@3.9.9",
      install: [],
      build: [{ command: "mvn", args: ["-B", "-DskipTests", "package"] }],
      start: {
        command: "java",
        args: [
          "-jar",
          "target/orders-1.2.0.jar",
          "--server.port=${PORT}",
          "--server.address=${HOST}",
        ],
      },
      workdir: ".",
      ports: [{ name: "web", protocol: "http" }],
      env: [{ key: "DB_URL", required: true, secret: false }],
      healthCheck: tcp,
      notes: detection?.explanation,
    });
    expect(detection?.explanation[0]).toBe("This is a Spring Boot app, built with Maven 3.9.9.");
  });

  it("plans a Spring Boot app built with Gradle, named from settings.gradle", async () => {
    const detection = await detect({
      "build.gradle": `plugins { id 'org.springframework.boot' version '3.4.1' }\nversion = '0.0.1-SNAPSHOT'\n`,
      "settings.gradle": "rootProject.name = 'demo'\n",
      ".java-version": "21.0.5\n",
    });
    expect(detection?.plan).toMatchObject({
      runtime: { name: "java", version: "21", source: "managed" },
      packageManager: "gradle@8.14.3",
      build: [{ command: "gradle", args: ["--no-daemon", "-x", "test", "bootJar"] }],
      start: {
        command: "java",
        args: [
          "-jar",
          "build/libs/demo-0.0.1-SNAPSHOT.jar",
          "--server.port=${PORT}",
          "--server.address=${HOST}",
        ],
      },
    });
  });

  it("runs an application-plugin app from installDist, named after its folder", async () => {
    const detection = await detect(
      {
        "build.gradle.kts": `plugins {\n    application\n}\napplication {\n    mainClass.set("com.acme.Server")\n}\n`,
      },
      "tiny-server",
    );
    expect(detection?.plan.build).toEqual([
      { command: "gradle", args: ["--no-daemon", "-x", "test", "installDist"] },
    ]);
    expect(detection?.plan.start).toEqual({
      command: "java",
      args: ["-cp", "build/install/tiny-server/lib/*", "com.acme.Server"],
    });
    expect(detection?.plan.runtime).toEqual({
      name: "java",
      version: "21",
      source: "managed",
      flexible: true,
    });
    expect(detection?.confidence).toBe(0.75);
    expect(detection?.warnings).toEqual([
      "Make sure the app listens on the port in the PORT setting.",
    ]);
  });

  it("plans Quarkus with its fast-jar, and picks Gradle 9 for Java 25", async () => {
    const quarkus = await detect({
      "pom.xml":
        "<project><artifactId>q</artifactId><version>1</version><dependencies><dependency><artifactId>quarkus-rest</artifactId></dependency></dependencies></project>",
    });
    expect(quarkus?.plan.start).toEqual({
      command: "java",
      args: [
        "-Dquarkus.http.port=${PORT}",
        "-Dquarkus.http.host=${HOST}",
        "-jar",
        "target/quarkus-app/quarkus-run.jar",
      ],
    });
    const newJava = await detect(
      {
        "build.gradle":
          "plugins { id 'io.quarkus' }\njava { toolchain { languageVersion = JavaLanguageVersion.of(25) } }\n",
      },
      "q",
    );
    expect(newJava?.plan.packageManager).toBe("gradle@9.2.1");
  });

  it("explains what it can't run", async () => {
    const war = await detect({
      "pom.xml":
        "<project><artifactId>legacy</artifactId><version>1</version><packaging>war</packaging></project>",
    });
    expect(war?.confidence).toBe(0.3);
    expect(war?.warnings).toEqual([
      "It's packaged as a war, which needs an application server to run.",
    ]);
    const modules = await detect({
      "pom.xml":
        "<project><artifactId>p</artifactId><version>1</version><modules><module>api</module><module>web</module></modules></project>",
    });
    expect(modules?.plan.start).toBeUndefined();
    expect(modules?.warnings[0]).toMatch(/multi-module build \(api, web\)/);
  });
});
