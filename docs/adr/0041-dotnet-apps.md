# ADR-0041: .NET apps are published with a managed .NET SDK

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

.NET is the fourth language after Python, Go and Java (status "More languages"). A .NET app is
built from a project file (`.csproj`, `.fsproj`, `.vbproj`), often inside a solution with
libraries and test projects next to it. The SDK version may be pinned in `global.json`. Building
starts MSBuild worker nodes and a compiler server, which by default keep running after the build
ends. We only ever stop processes we started (06-security), so nothing may be left behind.

## Decision

- **SDK: Microsoft's own builds**, listed with their SHA-512 in the release metadata
  (`builds.dotnet.microsoft.com/dotnet/release-metadata/<channel>/releases.json`).
  - **Version:** the SDK `global.json` pins, else the newest SDK of the project's target
    framework's channel (`net8.0` → 8.0), else the newest 10.0 SDK. For a pinned version that
    isn't published, a later patch of the same feature band is used (`8.0.105` → `8.0.110`),
    because global.json's default roll-forward stays in the band.
  - **Download:** checked against its SHA-512 and kept at `<dataDir>/runtimes/dotnet/<version>`.
  - **Offline:** an installed SDK that fits. The computer's own `dotnet` isn't used: its
    workloads and NuGet setup can differ from what we test.
- **Environment:** `DOTNET_ROOT` is the managed SDK, with no multi-level lookup.
  - **Data folder:** NuGet's packages (`NUGET_PACKAGES`) and the CLI's home (`DOTNET_CLI_HOME`)
    live in `<dataDir>/cache`.
  - **Quiet:** no telemetry, no first-run text, no dev certificate.
  - **Nothing left running:** `MSBUILDDISABLENODEREUSE=1`, `DOTNET_CLI_USE_MSBUILD_SERVER=0` and
    `UseSharedCompilation=false`, so no MSBuild node or compiler server outlives the build.
  - **Roll forward:** `DOTNET_ROLL_FORWARD=Major`, so an app for an older .NET still runs on the
    SDK's runtime when global.json pins a newer SDK.
- **Detection** (`@selfhost/detector-dotnet`) reads every project file outside `bin/`, `obj/`
  and dot folders:
  - **Which project:** Web SDK projects first, then `OutputType` `Exe`; the shallowest wins.
    Test projects (`Microsoft.NET.Test.Sdk`, `IsTestProject`, a `tests/` folder) and libraries
    don't run. Other runnable projects are named in a warning.
  - **Commands:** `dotnet restore <project>`, then
    `dotnet publish <project> -c Release [-f <tfm>] -o .selfhost/publish --no-restore`, then
    `dotnet .selfhost/publish/<AssemblyName>.dll`. Web apps add `--urls http://${HOST}:${PORT}`,
    which `WebApplication.CreateBuilder(args)` reads as configuration.
  - **Not run:** .NET Framework projects (`net48`). The review screen says why.
- **Docker:** builds use `mcr.microsoft.com/dotnet/sdk:<channel or pinned version>`. The default
  `.dockerignore` leaves out `**/obj`, whose restore state names the host's paths.
- **Editor:** C# is highlighted with CodeMirror's legacy `clike` mode (there is no Lezer grammar),
  and project files and other XML with `@codemirror/lang-xml`.

## Consequences

- .NET apps build and run the same on Windows, macOS and Linux without the user installing .NET.
  The first build downloads an SDK (about 200 MB) plus the app's packages, which are cached.
- A user's own `NuGet.Config` in the app folder still applies (private feeds work). Machine-wide
  NuGet settings still come from the user's profile.
- `bin/` and `obj/` appear in the app folder as with any .NET build.
- Desktop workloads (WinForms, WPF, MAUI) aren't detected as runnable apps: they have no web port.
