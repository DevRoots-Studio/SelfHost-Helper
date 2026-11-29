# ADR-0040: Java apps run on a managed Temurin JDK, built by a managed Maven or Gradle

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Java is the third language after Python and Go (status "More languages"). A Java app needs a
JDK and a build tool, Maven or Gradle. Projects usually pin the build tool's version with a
wrapper (`mvnw`, `gradlew`) that downloads it on first use. On Windows, though, the wrappers and
the tools' own launchers are `.cmd`/`.bat` scripts, and Node refuses to start those without a
shell (the fix for CVE-2024-27980). We don't run commands through a shell (06-security). The
JDK version is written in several places: `.java-version`, `.sdkmanrc`, the POM's properties,
and Gradle's toolchain or `sourceCompatibility`.

## Decision

- **JDK: Eclipse Temurin**, in the feature release the app asks for.
  - **Version:** `.java-version`, then `.sdkmanrc`, then `pom.xml`
    (`maven.compiler.release`, `java.version`, `maven.compiler.target/source`), then Gradle
    (`JavaLanguageVersion.of`, `jvmToolchain`, `sourceCompatibility`). Otherwise 21.
  - **Download:** the Adoptium API names the newest build of that release with its SHA-256.
    The download is checked against it and kept at `<dataDir>/runtimes/java/<release>`.
  - **Offline:** an installed build of that release. An app that names no version takes any
    installed JDK. Failing both, the computer's `java` if it's the same release.
- **Maven and Gradle are managed too**, at the version the project's wrapper names in
  `distributionUrl`. Without a wrapper: Maven 3.9.11, and Gradle 8.14.3 (9.2.1 for Java 25 and
  newer, which Gradle 8 can't run on).
  - Maven comes from Maven Central and is checked against its `.sha512`. Gradle comes from
    services.gradle.org and is checked against its `.sha256`.
  - Both are kept under `<dataDir>/tools`. Gradle's zip is unpacked with the JDK's own `jar`,
    because Linux's `tar` can't read zip files.
- **They are started with `java`, never a script.**
  - Maven runs through its class loader (`plexus-classworlds` with `bin/m2.conf`), with its
    repository at `<dataDir>/cache/maven/repository`.
  - Gradle's `java` arguments (memory, agent, launcher jar or main class) are read from its own
    `bin/gradle` for each release. They follow Gradle 7, 8 and 9 as they changed.
  - `mvn`, `./mvnw`, `gradle` and `./gradlew` in a plan all mean the managed tool.
  - `GRADLE_USER_HOME` is `<dataDir>/cache/gradle`, with `org.gradle.daemon=false`, so no Gradle
    daemon outlives a build.
  - The console's shell gets the JDK's and the tool's `bin` on `PATH`, plus `JAVA_HOME`. Maven's
    global settings point at the same repository, so `mvn` typed there behaves the same.
- **Detection** (`@selfhost/detector-java`) reads `pom.xml` or `build.gradle[.kts]` with
  `settings.gradle[.kts]`. It works out the jar's path itself:
  - **Maven:** `target/<finalName or artifactId-version>.jar`, with `${…}` properties resolved.
  - **Gradle:** `build/libs/<rootProject.name or folder>-<version>.jar`.
  - **Spring Boot** runs with `--server.port=${PORT} --server.address=${HOST}`.
  - **Quarkus** runs `quarkus-app/quarkus-run.jar` with `-Dquarkus.http.port/host`.
  - **Gradle's `application` plugin** runs `installDist`'s `lib/*` with its main class.
  - **Any other jar** is run directly, and the review screen asks that it be runnable.
  - **Not run:** WAR packaging and multi-module builds. The review screen says why.
- **Docker:** builds use the official image for the tool and JDK
  (`maven:<v>-eclipse-temurin-<jdk>`, `gradle:<v>-jdk<jdk>`, else `eclipse-temurin:<jdk>-jdk`),
  under their full `docker.io/library/` names. Podman only resolves short names it has an alias
  for, and these have none.

## Consequences

- Java apps build and run the same on Windows, macOS and Linux without the user installing a JDK,
  Maven or Gradle.
  - **First Maven build:** a JDK (about 200 MB) plus Maven (10 MB).
  - **First Gradle build:** a JDK plus Gradle (about 140 MB).
  - **Every first build:** the app's libraries, which are cached afterwards.
- A wrapper's own download settings (custom URLs, checksums in the properties) aren't used. We
  take its version and fetch the official distribution ourselves.
- Reading Gradle's launcher arguments from its script is a small dependency on that script's
  layout. If it changes, the deployment fails with a clear "Don't know how to start Gradle", and
  tests cover the layouts known today.
- Snapshots now carry the folder's name (`SourceSnapshot.folderName`), because Gradle names
  output after it.
