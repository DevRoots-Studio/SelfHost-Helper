import { readFileSync } from "node:fs";
import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { pythonDetector } from "./python-detector.js";

const detect = (files: Record<string, string>) => pythonDetector.detect(memorySnapshot(files));
/** The plan schema's limits (packages/contracts deploy/plan.ts): 20 steps, 200 args of 4000. */
const fitsPlanLimits = (steps: { args: string[] }[] | undefined) =>
  !!steps && steps.length <= 20 && steps.every((s) => s.args.length <= 200);
const tcp = { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 };

describe("python detector", () => {
  it("runs a chat bot in the background, with no port; one with a web framework keeps it", async () => {
    const bot = await detect({ "requirements.txt": "discord.py==2.7.1\n", "main.py": "" });
    expect(bot!.plan.ports).toEqual([]);
    expect(bot!.plan.healthCheck).toBeUndefined();
    expect(bot!.warnings ?? []).not.toContainEqual(expect.stringMatching(/PORT/));
    const telegram = await detect({
      "requirements.txt": "python-telegram-bot==22.8\n",
      "main.py": "",
    });
    expect(telegram!.plan.ports).toEqual([]);
    const withWeb = await detect({
      "requirements.txt": "fastapi==0.163.0\nuvicorn==0.54.0\naiogram==3.0.0\n",
      "main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
    });
    expect(withWeb!.plan.ports).toHaveLength(1);
  });

  it("ignores folders with no Python manifest or entry script", async () => {
    expect(await detect({ "index.html": "<h1>hi</h1>" })).toBeNull();
    expect(await detect({ "package.json": "{}", "tools/x.py": "" })).toBeNull();
  });

  it("plans a FastAPI app from requirements.txt", async () => {
    const detection = await detect({
      "requirements.txt": "fastapi==0.115.0\nuvicorn[standard]>=0.30  # server\n",
      "main.py": "from fastapi import FastAPI\n\napp = FastAPI()\n",
      ".python-version": "3.12\n",
      ".env.example": "PORT=8000\nDATABASE_URL=\n",
    });
    expect(detection).toMatchObject({ confidence: 0.9, specificity: 2, warnings: [] });
    expect(detection?.plan).toEqual({
      detector: "python",
      confidence: 0.9,
      runtime: { name: "python", version: "3.12", source: "managed" },
      packageManager: "uv",
      install: [
        { command: "uv", args: ["venv", "--allow-existing", ".venv"] },
        { command: "uv", args: ["pip", "install", "-r", "requirements.txt"] },
      ],
      build: [],
      start: {
        command: "uvicorn",
        args: ["main:app", "--host", "${HOST}", "--port", "${PORT}"],
      },
      workdir: ".",
      ports: [{ name: "web", protocol: "http" }],
      env: [{ key: "DATABASE_URL", required: true, secret: false }],
      healthCheck: tcp,
      notes: detection?.explanation,
    });
    expect(detection?.explanation).toEqual([
      "This is a FastAPI app.",
      "Its packages are installed with uv (from requirements.txt) into a .venv folder inside the app.",
      "It runs on Python 3.12 (from .python-version).",
      "It starts with: uvicorn main:app --host ${HOST} --port ${PORT}",
    ]);
  });

  it("follows uv.lock exactly and names the app from pyproject.toml", async () => {
    const detection = await detect({
      "pyproject.toml": [
        "[project]",
        'name = "notes-api"',
        'requires-python = ">=3.11,<3.13"',
        'dependencies = ["fastapi[standard]>=0.115"]',
      ].join("\n"),
      "uv.lock": "version = 1\n",
      "src/app.py": "import fastapi\napi: fastapi.FastAPI = None\napp = FastAPI(title='x')\n",
    });
    expect(detection?.suggestedName).toBe("notes-api");
    expect(detection?.plan.runtime).toEqual({
      name: "python",
      version: "3.12",
      source: "managed",
    });
    expect(detection?.plan.install).toEqual([
      { command: "uv", args: ["sync", "--frozen", "--no-dev"] },
    ]);
    // fastapi[standard] ships uvicorn; the module lives under src/.
    expect(detection?.plan.start).toEqual({
      command: "uvicorn",
      args: ["app:app", "--host", "${HOST}", "--port", "${PORT}", "--app-dir", "src"],
    });
  });

  it("adds uvicorn when a FastAPI app doesn't list a server", async () => {
    const detection = await detect({
      "requirements.txt": "fastapi\n",
      "app/main.py": "application = FastAPI()\n",
    });
    expect(detection?.plan.install.at(-1)).toEqual({
      command: "uv",
      args: ["pip", "install", "uvicorn"],
    });
    expect(detection?.plan.start?.args[0]).toBe("app.main:application");
  });

  it("plans Django with gunicorn when it's there, else the development server", async () => {
    const files = {
      "manage.py": "os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mysite.settings')\n",
      "mysite/settings.py": "",
      "mysite/wsgi.py": "",
    };
    const prod = await detect({ ...files, "requirements.txt": "Django>=5\ngunicorn\n" });
    expect(prod?.plan.start).toEqual({
      command: "gunicorn",
      args: ["mysite.wsgi", "--bind", "${HOST}:${PORT}"],
    });
    const dev = await detect({ ...files, "requirements.txt": "django\n" });
    expect(dev?.plan.start).toEqual({
      command: "python",
      args: ["manage.py", "runserver", "${HOST}:${PORT}", "--noreload"],
    });
    expect(dev?.warnings.join(" ")).toContain("development server");
  });

  it("plans Flask apps and app factories", async () => {
    const plain = await detect({
      "requirements.txt": "Flask\n",
      "app.py": "from flask import Flask\nserver = Flask(__name__)\n",
    });
    expect(plain?.plan.start).toEqual({
      command: "flask",
      args: ["--app", "app:server", "run", "--host", "${HOST}", "--port", "${PORT}"],
    });
    const factory = await detect({
      "requirements.txt": "flask\ngunicorn\n",
      "blog/__init__.py": "def create_app(test_config=None):\n    pass\n",
    });
    expect(factory?.plan.start).toEqual({
      command: "gunicorn",
      args: ["blog:create_app()", "--bind", "${HOST}:${PORT}"],
    });
  });

  it("plans Streamlit scripts", async () => {
    const detection = await detect({
      "requirements.txt": "streamlit\npandas\n",
      "dashboard.py": "import streamlit as st\n",
    });
    expect(detection?.plan.start).toEqual({
      command: "streamlit",
      args: [
        "run",
        "dashboard.py",
        "--server.address",
        "${HOST}",
        "--server.port",
        "${PORT}",
        "--server.headless",
        "true",
      ],
    });
  });

  it("runs a plain script, or a project script, and asks it to use PORT", async () => {
    const script = await detect({ "requirements.txt": "requests\n", "main.py": "print(1)\n" });
    expect(script).toMatchObject({ confidence: 0.75, specificity: 1 });
    expect(script?.plan.start).toEqual({ command: "python", args: ["main.py"] });
    expect(script?.warnings).toContain(
      "Make sure the app listens on the port in the PORT setting.",
    );
    expect(script?.plan.runtime).toMatchObject({ version: "3.13", flexible: true });

    const project = await detect({
      "pyproject.toml": '[project]\nname = "bot"\n[project.scripts]\nbot = "bot:main"\n',
    });
    expect(project?.plan.start).toEqual({ command: "bot", args: [] });
  });

  it("is unsure when it can't tell how to start the app", async () => {
    const detection = await detect({ "requirements.txt": "numpy\n" });
    expect(detection?.confidence).toBe(0.3);
    expect(detection?.plan.start).toBeUndefined();
    expect(detection?.plan.healthCheck).toBeUndefined();
  });

  const POETRY_LOCK = [
    "[[package]]",
    'name = "Flask"',
    'version = "3.0.3"',
    'groups = ["main"]',
    "",
    "[[package]]",
    'name = "colorama"',
    'version = "0.4.6"',
    'groups = ["main"]',
    'markers = "platform_system == \\"Windows\\""',
    "",
    "[[package]]",
    'name = "pytest"',
    'version = "8.0.0"',
    'groups = ["dev"]',
    "",
    "[[package]]",
    'name = "extra-only"',
    'version = "1.0"',
    'groups = ["main"]',
    "optional = true",
    "",
    "[[package]]",
    'name = "mylib"',
    'version = "0.1"',
    'groups = ["main"]',
    "[package.source]",
    'type = "git"',
    'url = "https://example.org/mylib.git"',
    'reference = "main"',
    'resolved_reference = "abc123"',
  ].join("\n");

  const POETRY_PYPROJECT = [
    "[tool.poetry]",
    'name = "shop"',
    "[tool.poetry.dependencies]",
    'python = "^3.11"',
    'flask = "^3"',
    "[build-system]",
    'requires = ["poetry-core"]',
  ].join("\n");

  it("installs the exact versions in poetry.lock, main group only", async () => {
    const poetry = await detect({
      "pyproject.toml": POETRY_PYPROJECT,
      "poetry.lock": POETRY_LOCK,
      "app.py": "app = Flask(__name__)\n",
    });
    expect(poetry?.suggestedName).toBe("shop");
    expect(poetry?.plan.install).toEqual([
      { command: "uv", args: ["venv", "--allow-existing", ".venv"] },
      {
        command: "uv",
        args: [
          "pip",
          "install",
          "--no-deps",
          "flask==3.0.3",
          'colorama==0.4.6 ; platform_system == "Windows"',
          "mylib @ git+https://example.org/mylib.git@abc123",
        ],
      },
      { command: "uv", args: ["pip", "install", "--no-deps", "."] },
    ]);
    expect(poetry?.plan.runtime?.version).toBe("3.13"); // ^3.11 allows the newest supported
    expect(poetry?.plan.start?.command).toBe("flask");
    expect(poetry?.explanation[1]).toContain("exact versions in poetry.lock");
    expect(fitsPlanLimits(poetry?.plan.install)).toBe(true);
  });

  const fixture = (dir: string, file: string) =>
    readFileSync(new URL(`./fixtures/${dir}/${file}`, import.meta.url), "utf8");
  const realPoetry = async (dir: string) =>
    (
      await detect({
        "pyproject.toml": fixture(dir, "pyproject.toml"),
        "poetry.lock": fixture(dir, "poetry.lock"),
        "app.py": "from flask import Flask\napp = Flask(__name__)\n",
      })
    )?.plan.install[1]?.args.slice(3);

  it("reads the main set from real Poetry 1.8.5 and 2.1.3 locks alike", async () => {
    // Real files from `poetry lock` for the same pyproject (flask, portalocker; pytest in dev).
    const old = await realPoetry("poetry-1.8.5");
    const current = await realPoetry("poetry-2.1.3");
    expect(old).toEqual(current);
    expect(old).toContain('pywin32==312 ; platform_system == "Windows"');
    expect(old).toContain("flask==3.0.3");
    expect(old?.some((s) => s.startsWith("pytest") || s.startsWith("pluggy"))).toBe(false);
    // colorama is only pytest's (dev) dependency on Windows, so it isn't installed either.
    expect(old?.some((s) => s.startsWith("colorama"))).toBe(false);
  });

  const OLD_PYPROJECT = [
    "[tool.poetry]",
    'name = "x"',
    "package-mode = false",
    "[tool.poetry.dependencies]",
    'python = "^3.11"',
    'a = "^1"',
    'd = {version = "*", markers = "sys_platform == \'linux\'"}',
    "[tool.poetry.dev-dependencies]",
    'devtool = "*"',
  ].join("\n");
  const pkg = (name: string, deps = "", extras = "") =>
    `[[package]]\nname = "${name}"\nversion = "1.0"\n${deps ? `[package.dependencies]\n${deps}\n` : ""}${extras ? `[package.extras]\n${extras}\n` : ""}\n`;

  it("walks an older lock: markers combine over paths, optional edges need an extra", async () => {
    const lock = [
      pkg(
        "a",
        'b = "*"\nc = {version = "*", markers = "os_name == \'nt\'"}\nopt = {version = "*", optional = true}',
        'fast = ["opt (>=1)"]',
      ),
      pkg("b", 'c = {version = "*", markers = "sys_platform == \'darwin\'"}\na = "*"'),
      pkg("c"),
      pkg("d", 'c = "*"'),
      pkg("opt"),
      pkg("devtool"),
    ].join("");
    const out = await detect({
      "pyproject.toml": OLD_PYPROJECT,
      "poetry.lock": lock,
      "app.py": "",
    });
    const specs = out?.plan.install[1]?.args.slice(3);
    expect(specs).toEqual([
      "a==1.0",
      "b==1.0",
      "c==1.0 ; (os_name == 'nt') or (sys_platform == 'darwin') or (sys_platform == 'linux')",
      "d==1.0 ; sys_platform == 'linux'",
    ]);
  });

  it("enables an optional dependency when the parent asked for its extra", async () => {
    const lock = [
      pkg("a", 'opt = {version = "*", optional = true}', 'fast = ["opt (>=1)"]'),
      pkg("opt"),
    ].join("");
    const out = await detect({
      "pyproject.toml": OLD_PYPROJECT.replace(
        'a = "^1"',
        'a = {version = "^1", extras = ["fast"]}',
      ).replace(/d = .*\n/, ""),
      "poetry.lock": lock,
      "app.py": "",
    });
    expect(out?.plan.install[1]?.args.slice(3)).toEqual(["a==1.0", "opt==1.0"]);
  });

  it("falls back, with a warning, when an older lock can't be worked out", async () => {
    // `missing` is a dependency that the lock doesn't contain.
    const lock = pkg("a", 'missing = "*"');
    const out = await detect({
      "pyproject.toml": OLD_PYPROJECT,
      "poetry.lock": lock,
      "app.py": "",
    });
    expect(out?.warnings[0]).toContain("poetry.lock isn't used: it's from an older Poetry");
    expect(out?.plan.install.at(-1)?.args).toEqual(["pip", "install", "-r", "pyproject.toml"]);
  });

  it("takes Python from Poetry's range, skips the project in package-mode = false", async () => {
    const detection = await detect({
      "pyproject.toml": POETRY_PYPROJECT.replace('"^3.11"', '"~3.11"').replace(
        'name = "shop"',
        'name = "shop"\npackage-mode = false',
      ),
      "poetry.lock": POETRY_LOCK,
      "app.py": "",
    });
    expect(detection?.plan.runtime?.version).toBe("3.11");
    expect(detection?.plan.install).toHaveLength(2);
  });

  it("splits a big lockfile into steps the plan schema accepts", async () => {
    const many = Array.from(
      { length: 450 },
      (_, i) => `[[package]]\nname = "pkg${i}"\nversion = "1.${i}"\ngroups = ["main"]\n`,
    ).join("\n");
    const detection = await detect({ "pyproject.toml": POETRY_PYPROJECT, "poetry.lock": many });
    expect(detection?.plan.install.length).toBe(1 + 5 + 1);
    expect(fitsPlanLimits(detection?.plan.install)).toBe(true);
  });

  it("falls back to pyproject.toml, and says why, when poetry.lock can't be followed", async () => {
    const detection = await detect({
      "pyproject.toml": POETRY_PYPROJECT,
      "poetry.lock":
        '[[package]]\nname = "x"\nversion = "1"\ngroups = ["main"]\n[package.source]\ntype = "legacy"\nurl = "https://p.example/simple"\n',
      "app.py": "",
    });
    expect(detection?.plan.install.at(-1)).toEqual({
      command: "uv",
      args: ["pip", "install", "."],
    });
    expect(detection?.warnings[0]).toBe("poetry.lock isn't used: x comes from a legacy source.");
  });

  it("installs the exact versions in Pipfile.lock, and reads Python from the Pipfile", async () => {
    const detection = await detect({
      Pipfile: '[packages]\nstreamlit = "*"\n\n[requires]\npython_version = "3.11"\n',
      "Pipfile.lock": JSON.stringify({
        default: {
          streamlit: { version: "==1.40.0", hashes: ["sha256:x"], index: "pypi" },
          pywin32: { version: "==306", markers: "sys_platform == 'win32'" },
        },
        develop: { pytest: { version: "==8.0.0" } },
      }),
      "app.py": "import streamlit\n",
    });
    expect(detection?.plan.start?.command).toBe("streamlit");
    expect(detection?.plan.runtime?.version).toBe("3.11");
    expect(detection?.plan.install).toEqual([
      { command: "uv", args: ["venv", "--allow-existing", ".venv"] },
      {
        command: "uv",
        args: [
          "pip",
          "install",
          "--no-deps",
          "streamlit==1.40.0",
          "pywin32==306 ; sys_platform == 'win32'",
        ],
      },
    ]);
  });

  it("installs the default section of a real Pipfile.lock (Pipenv 2026.11.0)", async () => {
    const detection = await detect({
      Pipfile: fixture("pipenv-2026.11.0", "Pipfile"),
      "Pipfile.lock": fixture("pipenv-2026.11.0", "Pipfile.lock"),
      "app.py": "from flask import Flask\napp = Flask(__name__)\n",
    });
    expect(detection?.plan.runtime?.version).toBe("3.12");
    expect(detection?.plan.install[1]?.args.slice(3)).toEqual([
      "blinker==1.9.0 ; python_version >= '3.9'",
      "click==8.5.1 ; python_version >= '3.10'",
      "flask==3.0.3 ; python_version >= '3.8'",
      "itsdangerous==2.2.0 ; python_version >= '3.8'",
      "jinja2==3.1.6 ; python_version >= '3.7'",
      "markupsafe==3.0.4 ; python_version >= '3.9'",
      "portalocker==2.10.1 ; python_version >= '3.8'",
      "werkzeug==3.1.9 ; python_version >= '3.9'",
    ]);
  });

  it("installs a Pipfile without a lock, with a warning", async () => {
    const detection = await detect({
      Pipfile: '[packages]\nstreamlit = "*"\nrequests = {version = ">=2.31", extras = ["socks"]}\n',
      "app.py": "import streamlit\n",
    });
    expect(detection?.plan.install.at(-1)).toEqual({
      command: "uv",
      args: ["pip", "install", "streamlit", "requests[socks]>=2.31"],
    });
    expect(detection?.warnings[0]).toContain("no Pipfile.lock");
  });

  it("detects Django, FastAPI and Flask through lockfile projects", async () => {
    const pipfile = (pkg: string) => `[packages]\n${pkg} = "*"\n`;
    const lock = JSON.stringify({ default: { x: { version: "==1" } } });
    const django = await detect({
      Pipfile: pipfile("django"),
      "Pipfile.lock": lock,
      "manage.py": "",
      "mysite/settings.py": "",
      "mysite/wsgi.py": "",
    });
    expect(django?.explanation[0]).toBe("This is a Django app.");
    const fastapi = await detect({
      Pipfile: pipfile("fastapi"),
      "Pipfile.lock": lock,
      "main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
    });
    expect(fastapi?.explanation[0]).toBe("This is a FastAPI app.");
    const flask = await detect({ "pyproject.toml": POETRY_PYPROJECT, "poetry.lock": POETRY_LOCK });
    expect(flask?.explanation[0]).toBe("This is a Flask app.");
  });

  it("survives a broken pyproject.toml", async () => {
    const detection = await detect({ "pyproject.toml": "[project\nname=", "main.py": "" });
    expect(detection?.plan.start).toEqual({ command: "python", args: ["main.py"] });
  });
});
