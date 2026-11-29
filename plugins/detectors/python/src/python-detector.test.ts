import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { pythonDetector } from "./python-detector.js";

const detect = (files: Record<string, string>) => pythonDetector.detect(memorySnapshot(files));
const tcp = { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 };

describe("python detector", () => {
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

  it("reads Poetry and Pipfile dependencies, and says what it won't use", async () => {
    const poetry = await detect({
      "pyproject.toml": [
        "[tool.poetry]",
        'name = "shop"',
        "[tool.poetry.dependencies]",
        'python = "^3.11"',
        'flask = "^3"',
        "[build-system]",
        'requires = ["poetry-core"]',
      ].join("\n"),
      "poetry.lock": "",
      "app.py": "app = Flask(__name__)\n",
    });
    expect(poetry?.suggestedName).toBe("shop");
    expect(poetry?.plan.install.at(-1)).toEqual({ command: "uv", args: ["pip", "install", "."] });
    expect(poetry?.plan.start?.command).toBe("flask");
    expect(poetry?.warnings[0]).toContain("poetry.lock isn't used");

    const pipenv = await detect({
      Pipfile: '[packages]\nstreamlit = "*"\n',
      "app.py": "import streamlit\n",
    });
    expect(pipenv?.plan.start?.command).toBe("streamlit");
    expect(pipenv?.warnings[0]).toContain("Pipfile isn't supported yet");
  });

  it("survives a broken pyproject.toml", async () => {
    const detection = await detect({ "pyproject.toml": "[project\nname=", "main.py": "" });
    expect(detection?.plan.start).toEqual({ command: "python", args: ["main.py"] });
  });
});
