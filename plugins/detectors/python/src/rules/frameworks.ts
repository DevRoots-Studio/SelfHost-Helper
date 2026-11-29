import type { Step } from "@selfhost/domain";
import { HOST_PLACEHOLDER as HOST, PORT_PLACEHOLDER as PORT } from "@selfhost/plugin-sdk";
import type { Dependency } from "./manifests.js";

export interface PythonContext {
  files: ReadonlySet<string>;
  deps: ReadonlyMap<string, Dependency>;
  /** Reads a small source file (to find `app = FastAPI()` and the like). */
  read(file: string): Promise<string | undefined>;
  /** `[project.scripts]` names, which become commands in the virtual environment. */
  scripts: readonly string[];
}

export interface FrameworkPlan {
  /** "a FastAPI app" */
  what: string;
  start?: Step;
  build?: Step[];
  /** Extra packages the start command needs that the app may not list (e.g. uvicorn). */
  extraPackages?: string[];
  warnings?: string[];
}

export interface Framework {
  id: string;
  matches(ctx: PythonContext): boolean;
  plan(ctx: PythonContext): Promise<FrameworkPlan>;
}

/** Where apps usually keep their entry module, in order of preference. */
const ENTRY_FILES = [
  "main.py",
  "app.py",
  "server.py",
  "api.py",
  "wsgi.py",
  "asgi.py",
  "app/main.py",
  "src/main.py",
  "src/app.py",
  "app/__init__.py",
];

/** "app/main.py" → "app.main"; "app/__init__.py" → "app"; "src/main.py" → "main" (with --app-dir). */
export function moduleOf(file: string): { module: string; dir?: string } {
  let rel = file.replace(/\.py$/, "");
  let dir: string | undefined;
  if (rel.startsWith("src/")) {
    dir = "src";
    rel = rel.slice(4);
  }
  const module = rel.replace(/\/__init__$/, "").replace(/\//g, ".");
  return { module, ...(dir && { dir }) };
}

/**
 * Find `<name> = <Factory>(` in the entry files, e.g. `app = FastAPI(`. Returns the file and the
 * variable, or the first entry file with "app" when nothing matches clearly.
 */
async function findApp(
  ctx: PythonContext,
  factory: RegExp,
): Promise<{ file: string; variable: string; found: boolean } | undefined> {
  const candidates = ENTRY_FILES.filter((f) => ctx.files.has(f));
  for (const file of candidates) {
    const text = await ctx.read(file);
    const match = text ? factory.exec(text) : null;
    if (match?.[1]) return { file, variable: match[1], found: true };
  }
  const first = candidates[0];
  return first ? { file: first, variable: "app", found: false } : undefined;
}

const has = (ctx: PythonContext, name: string) => ctx.deps.has(name);

const asgi = (name: string, factory: RegExp): Framework => ({
  id: name.toLowerCase(),
  matches: (ctx) => has(ctx, name.toLowerCase()),
  async plan(ctx) {
    const app = await findApp(ctx, factory);
    if (!app) {
      return {
        what: `a ${name} app`,
        warnings: [`Couldn't find the ${name} app. Set the start command by hand.`],
      };
    }
    const { module, dir } = moduleOf(app.file);
    // `fastapi[standard]` brings uvicorn along.
    const uvicorn =
      has(ctx, "uvicorn") ||
      (ctx.deps.get("fastapi")?.extras.some((e) => e === "standard" || e === "all") ?? false);
    const server = uvicorn || !has(ctx, "hypercorn") ? "uvicorn" : "hypercorn";
    const target = `${module}:${app.variable}`;
    const start: Step =
      server === "uvicorn"
        ? {
            command: "uvicorn",
            args: [target, "--host", HOST, "--port", PORT, ...(dir ? ["--app-dir", dir] : [])],
          }
        : {
            command: "hypercorn",
            args: [target, "--bind", `${HOST}:${PORT}`, ...(dir ? ["--root-path", dir] : [])],
          };
    return {
      what: `a ${name} app`,
      start,
      ...(server === "uvicorn" && !uvicorn && { extraPackages: ["uvicorn"] }),
      warnings: app.found
        ? []
        : [`Guessed the app is "${target}". Check the start command if it doesn't start.`],
    };
  },
});

/** Most specific first: Django before Flask before plain Python. */
export const FRAMEWORKS: readonly Framework[] = [
  {
    id: "django",
    matches: (ctx) => has(ctx, "django") && ctx.files.has("manage.py"),
    async plan(ctx) {
      const project = await djangoProject(ctx);
      if (project && has(ctx, "gunicorn")) {
        return {
          what: "a Django app",
          start: {
            command: "gunicorn",
            args: [`${project}.wsgi`, "--bind", `${HOST}:${PORT}`],
          },
          warnings: djangoWarnings,
        };
      }
      return {
        what: "a Django app",
        start: {
          command: "python",
          args: ["manage.py", "runserver", `${HOST}:${PORT}`, "--noreload"],
        },
        warnings: [
          ...djangoWarnings,
          "It runs on Django's development server. Add gunicorn to the requirements for a production server.",
        ],
      };
    },
  },
  {
    id: "streamlit",
    matches: (ctx) => has(ctx, "streamlit"),
    async plan(ctx) {
      const file =
        ["streamlit_app.py", "app.py", "main.py", "Home.py"].find((f) => ctx.files.has(f)) ??
        (await firstImporting(ctx, "streamlit"));
      if (!file) {
        return {
          what: "a Streamlit app",
          warnings: ["Couldn't find the Streamlit script. Set the start command by hand."],
        };
      }
      return {
        what: "a Streamlit app",
        start: {
          command: "streamlit",
          args: [
            "run",
            file,
            "--server.address",
            HOST,
            "--server.port",
            PORT,
            "--server.headless",
            "true",
          ],
        },
      };
    },
  },
  asgi("FastAPI", /^(\w+)\s*(?::\s*\w+\s*)?=\s*FastAPI\(/m),
  asgi("Starlette", /^(\w+)\s*(?::\s*\w+\s*)?=\s*Starlette\(/m),
  {
    id: "flask",
    matches: (ctx) => has(ctx, "flask"),
    async plan(ctx) {
      const app = await findApp(ctx, /^(\w+)\s*(?::\s*\w+\s*)?=\s*Flask\(/m);
      const factory = app ? undefined : await findFactory(ctx);
      const target = app
        ? `${moduleOf(app.file).module}:${app.variable}`
        : factory
          ? `${moduleOf(factory).module}:create_app()`
          : undefined;
      if (!target) {
        return {
          what: "a Flask app",
          warnings: ["Couldn't find the Flask app. Set the start command by hand."],
        };
      }
      if (has(ctx, "gunicorn")) {
        return {
          what: "a Flask app",
          start: { command: "gunicorn", args: [target, "--bind", `${HOST}:${PORT}`] },
        };
      }
      return {
        what: "a Flask app",
        start: {
          command: "flask",
          args: ["--app", target, "run", "--host", HOST, "--port", PORT],
        },
        warnings: [
          "It runs on Flask's development server. Add gunicorn to the requirements for a production server.",
        ],
      };
    },
  },
];

const djangoWarnings = [
  "Remember to allow the app's address in ALLOWED_HOSTS, and to run migrations if it has a database.",
];

/** The folder holding `wsgi.py` next to `settings.py`: the Django project package. */
async function djangoProject(ctx: PythonContext): Promise<string | undefined> {
  const manage = await ctx.read("manage.py");
  const fromManage =
    manage && /DJANGO_SETTINGS_MODULE["']\s*,\s*["']([\w.]+)\.settings["']/.exec(manage);
  if (fromManage?.[1] && ctx.files.has(`${fromManage[1].replace(/\./g, "/")}/wsgi.py`)) {
    return fromManage[1];
  }
  const wsgi = [...ctx.files].find((f) => /^[\w]+\/wsgi\.py$/.test(f));
  return wsgi?.split("/")[0];
}

/** `def create_app(` in a package `__init__.py` or an entry file (Flask's app factory). */
async function findFactory(ctx: PythonContext): Promise<string | undefined> {
  const candidates = [
    ...ENTRY_FILES,
    ...[...ctx.files].filter((f) => /^[\w]+\/__init__\.py$/.test(f)),
  ].filter((f, i, all) => ctx.files.has(f) && all.indexOf(f) === i);
  for (const file of candidates) {
    if (/^def create_app\(/m.test((await ctx.read(file)) ?? "")) return file;
  }
  return undefined;
}

async function firstImporting(ctx: PythonContext, module: string): Promise<string | undefined> {
  const top = [...ctx.files].filter((f) => /^[\w-]+\.py$/.test(f)).sort();
  const pattern = new RegExp(`^\\s*(import|from)\\s+${module}\\b`, "m");
  for (const file of top) {
    if (pattern.test((await ctx.read(file)) ?? "")) return file;
  }
  return undefined;
}

/**
 * No known framework: a `[project.scripts]` command, else the entry script. The app is told its
 * port through the PORT setting.
 */
export function genericStart(ctx: PythonContext): Step | undefined {
  const script = ctx.scripts[0];
  if (script) return { command: script, args: [] };
  const file = ["main.py", "app.py", "server.py", "run.py", "__main__.py"].find((f) =>
    ctx.files.has(f),
  );
  return file ? { command: "python", args: [file] } : undefined;
}
