import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { dotnetDetector } from "./dotnet-detector.js";
import { channelOf, globalJsonSdk, newestChannel, parseProject } from "./rules/msbuild.js";

const detect = (files: Record<string, string>) => dotnetDetector.detect(memorySnapshot(files));
const tcp = { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 };

const WEB = (tfm = "net8.0", extra = "") => `<Project Sdk="Microsoft.NET.Sdk.Web">
  <!-- <TargetFramework>net6.0</TargetFramework> -->
  <PropertyGroup>
    <TargetFramework>${tfm}</TargetFramework>
    <Nullable>enable</Nullable>${extra}
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Swashbuckle.AspNetCore" Version="6.6.2" />
  </ItemGroup>
</Project>
`;
const CONSOLE = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFrameworks>net8.0;net9.0</TargetFrameworks>
  </PropertyGroup>
</Project>
`;
const LIBRARY = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup>
</Project>
`;
const TESTS = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType></PropertyGroup>
  <ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.11.1" /></ItemGroup>
</Project>
`;

describe("project files", () => {
  it("reads the SDK, frameworks, assembly name and packages", () => {
    const web = parseProject(WEB("net8.0", "\n    <AssemblyName>Orders.Api</AssemblyName>"));
    expect(web).toMatchObject({
      sdk: "Microsoft.NET.Sdk.Web",
      targetFrameworks: ["net8.0"],
      assemblyName: "Orders.Api",
      isTest: false,
    });
    expect(web.packages.has("Swashbuckle.AspNetCore")).toBe(true);
    expect(parseProject(CONSOLE)).toMatchObject({
      sdk: "Microsoft.NET.Sdk",
      outputType: "Exe",
      targetFrameworks: ["net8.0", "net9.0"],
    });
    expect(parseProject(TESTS).isTest).toBe(true);
    expect(parseProject('<Project><Sdk Name="Microsoft.NET.Sdk.Web" /></Project>').sdk).toBe(
      "Microsoft.NET.Sdk.Web",
    );
    // MSBuild properties we can't evaluate are left out.
    expect(parseProject(WEB("$(AppFramework)")).targetFrameworks).toEqual([]);
  });

  it("maps target frameworks to channels", () => {
    expect(channelOf("net8.0")).toBe("8.0");
    expect(channelOf("net10.0")).toBe("10.0");
    expect(channelOf("netcoreapp3.1")).toBe("3.1");
    expect(channelOf("net9.0-windows")).toBe("9.0");
    expect(channelOf("net48")).toBeUndefined();
    expect(channelOf("netstandard2.0")).toBeUndefined();
    expect(newestChannel(["net8.0", "net10.0", "net9.0"])).toEqual({
      tfm: "net10.0",
      channel: "10.0",
    });
  });

  it("reads global.json, comments and all", () => {
    expect(
      globalJsonSdk(`{
        // pinned for CI
        "sdk": { "version": "8.0.404", "rollForward": "latestFeature" } /* "x": "//" */
      }`),
    ).toBe("8.0.404");
    expect(globalJsonSdk('{ "msbuild-sdks": {} }')).toBeUndefined();
    expect(globalJsonSdk("not json")).toBeUndefined();
  });
});

describe("dotnetDetector", () => {
  it("ignores folders without a project file", async () => {
    expect(await detect({ "Program.cs": "" })).toBeNull();
  });

  it("publishes an ASP.NET Core app and starts it on the app's address", async () => {
    const d = await detect({ "Api.csproj": WEB(), "Program.cs": "", "global.json": "{}" });
    expect(d?.plan).toMatchObject({
      detector: "dotnet",
      runtime: { name: "dotnet", version: "8.0", source: "managed" },
      install: [{ command: "dotnet", args: ["restore", "Api.csproj"] }],
      build: [
        {
          command: "dotnet",
          args: [
            "publish",
            "Api.csproj",
            "-c",
            "Release",
            "-o",
            ".selfhost/publish",
            "--no-restore",
          ],
        },
      ],
      start: {
        command: "dotnet",
        args: [".selfhost/publish/Api.dll", "--urls", "http://${HOST}:${PORT}"],
      },
      healthCheck: tcp,
    });
    expect(d?.plan.runtime?.flexible).toBeUndefined();
    expect(d?.confidence).toBe(0.9);
    expect(d?.suggestedName).toBe("api");
    expect(d?.warnings).toEqual([]);
    expect(d?.explanation[0]).toBe("This is an ASP.NET Core app (Api.csproj).");
  });

  it("finds the web app in a solution and uses the SDK global.json pins", async () => {
    const d = await detect({
      "Shop.sln": "",
      "global.json": '{ "sdk": { "version": "9.0.100" } }',
      "src/Shop.Core/Shop.Core.csproj": LIBRARY,
      "src/Shop.Web/Shop.Web.csproj": WEB("net9.0", "\n    <AssemblyName>ShopWeb</AssemblyName>"),
      "src/Shop.Worker/Shop.Worker.csproj": CONSOLE,
      "tests/Shop.Tests/Shop.Tests.csproj": TESTS,
      "src/Shop.Web/bin/Debug/net9.0/Old.csproj": WEB(),
    });
    expect(d?.plan.runtime).toEqual({ name: "dotnet", version: "9.0.100", source: "managed" });
    expect(d?.plan.start?.args[0]).toBe(".selfhost/publish/ShopWeb.dll");
    expect(d?.plan.build[0]?.args[1]).toBe("src/Shop.Web/Shop.Web.csproj");
    expect(d?.suggestedName).toBe("shop-web");
    expect(d?.warnings).toEqual([
      "There are other apps here too (src/Shop.Worker/Shop.Worker.csproj); this runs src/Shop.Web/Shop.Web.csproj. Change the commands to run another.",
    ]);
    expect(d?.explanation).toContain(
      "It's built with the .NET SDK 9.0.100 that global.json asks for.",
    );
  });

  it("runs a console app on its newest framework", async () => {
    const d = await detect({ "Tool.csproj": CONSOLE });
    expect(d?.plan.runtime?.version).toBe("9.0");
    expect(d?.plan.build[0]?.args).toContain("net9.0");
    expect(d?.plan.start).toEqual({ command: "dotnet", args: [".selfhost/publish/Tool.dll"] });
    expect(d?.confidence).toBe(0.75);
    expect(d?.warnings).toEqual(["Make sure the app listens on the port in the PORT setting."]);
  });

  it("explains what it can't run", async () => {
    const framework = await detect({
      "Legacy.csproj": `<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net48</TargetFramework></PropertyGroup></Project>`,
    });
    expect(framework?.plan.start).toBeUndefined();
    expect(framework?.confidence).toBe(0.3);
    expect(framework?.warnings[0]).toContain(".NET Framework app (net48)");

    const library = await detect({ "Lib.csproj": LIBRARY, "Lib.Tests/Lib.Tests.csproj": TESTS });
    expect(library?.plan.start).toBeUndefined();
    expect(library?.plan.runtime).toMatchObject({ version: "10.0", flexible: true });
    expect(library?.warnings[0]).toContain("only libraries or tests");
  });

  it("keeps the app's own settings, not the address ones", async () => {
    const d = await detect({
      "Api.csproj": WEB(),
      ".env.example": "ASPNETCORE_URLS=http://localhost:5000\nConnectionStrings__Db=\nPORT=1\n",
    });
    expect(d?.plan.env.map((v) => v.key)).toEqual(["ConnectionStrings__Db"]);
  });
});
