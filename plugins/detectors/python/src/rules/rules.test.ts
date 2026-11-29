import { describe, expect, it } from "vitest";
import { moduleOf } from "./frameworks.js";
import { normalizeName, parseRequirement, parseRequirementsTxt } from "./manifests.js";
import { pickForRange, resolvePythonVersion } from "./python-version.js";

describe("requirements", () => {
  it("normalizes names and reads extras", () => {
    expect(normalizeName("Flask_SQLAlchemy")).toBe("flask-sqlalchemy");
    expect(parseRequirement("uvicorn[standard, Brotli]>=0.30 ; python_version>'3.8'")).toEqual({
      name: "uvicorn",
      extras: ["standard", "brotli"],
    });
  });

  it("skips comments, options, includes and editable installs", () => {
    const text = [
      "# web",
      "--index-url https://example.org/simple",
      "-r base.txt",
      "-e .",
      "Django==5.1  # pinned",
      "",
      "requests",
    ].join("\r\n");
    expect(parseRequirementsTxt(text).map((d) => d.name)).toEqual(["django", "requests"]);
  });
});

describe("python version", () => {
  it("picks the newest supported version a range allows", () => {
    expect(pickForRange(">=3.10")).toBe("3.13");
    expect(pickForRange(">=3.9,<3.12")).toBe("3.11");
    expect(pickForRange("~=3.11")).toBe("3.13");
    expect(pickForRange("~=3.11.4")).toBe("3.11");
    expect(pickForRange("==3.10.*")).toBe("3.10");
    expect(pickForRange(">3.12")).toBe("3.13");
    expect(pickForRange("!=3.13,>=3.11")).toBe("3.12");
    expect(pickForRange("<3.8")).toBeUndefined();
  });

  it("prefers .python-version, ignoring comments and non-CPython pins", () => {
    expect(resolvePythonVersion({ pythonVersionFile: "# pin\n3.11.9\n" })).toEqual({
      version: "3.11.9",
      source: ".python-version",
    });
    expect(
      resolvePythonVersion({ pythonVersionFile: "pypy3.10", requiresPython: ">=3.10,<3.12" }),
    ).toEqual({ version: "3.11", source: "requires-python" });
    expect(resolvePythonVersion({ requiresPython: "<3.8" })).toEqual({
      version: "3.13",
      source: "default",
    });
  });
});

describe("modules", () => {
  it("turns entry files into import paths", () => {
    expect(moduleOf("main.py")).toEqual({ module: "main" });
    expect(moduleOf("app/main.py")).toEqual({ module: "app.main" });
    expect(moduleOf("app/__init__.py")).toEqual({ module: "app" });
    expect(moduleOf("src/main.py")).toEqual({ module: "main", dir: "src" });
  });
});
