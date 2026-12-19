# ADR-0037: Python apps run with a managed uv, in a `.venv` inside the app

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Python is the first language after Node (status "More languages"). 10-toolchain says runtimes are managed: downloaded
from official sources, verified, kept under the data folder and never put on the user's global `PATH`. Python makes
this harder than Node: there is no single official portable build per OS, apps need an isolated environment for their
packages, and projects describe dependencies in several ways (`requirements.txt`, `pyproject.toml`, `uv.lock`,
Poetry, Pipenv). Python web servers (uvicorn, gunicorn, Django's `runserver`, Streamlit) also take their address as
command-line arguments rather than reading `PORT`.

## Decision

- **uv is the one Python tool we manage.** The engine downloads a pinned uv release (`0.12.24`) from its GitHub
  releases, checks it against the published `.sha256`, and keeps it at `<dataDir>/tools/uv/<version>`. uv installs
  the CPython a plan asks for (its standalone builds) under `<dataDir>/runtimes/python`, with its cache in
  `<dataDir>/cache/uv`. We pass `--no-bin` (and `--no-registry` on Windows) and set `UV_PYTHON_BIN_DIR`,
  `UV_NO_CONFIG` and `UV_PYTHON_DOWNLOADS=never` for steps, so nothing lands in `~/.local/bin`, the Windows registry
  or the user's uv config, and no other Python is fetched behind our back.
- **Offline:** an installed Python that matches is used; an app that doesn't ask for a version takes any installed one;
  then the computer's own Python, said so in the deployment log. Otherwise the deployment fails with the reason.
- **Each app gets its own `.venv` in its folder**, created and filled by uv:
  - `uv.lock` + `pyproject.toml` → `uv sync --frozen --no-dev` (exactly the locked versions);
  - else `requirements.txt` → `uv venv` + `uv pip install -r requirements.txt`;
  - else `pyproject.toml` → `uv pip install -r pyproject.toml` (or `uv pip install .` for a Poetry-style project with
    a build system);
  - `poetry.lock` and `Pipfile.lock` are installed as exact pins (ADR-0047).

  `uv venv`/`uv sync` get the managed interpreter as `--python`. It is deliberately not a global `UV_PYTHON`, which
  would make `uv pip` install into the managed Python instead of the app's `.venv`. Commands the app installed
  (`uvicorn`, `gunicorn`, `flask`, `streamlit`, `python`) resolve to the `.venv`; the app and console commands run
  with `VIRTUAL_ENV` set, the `.venv` first on `PATH` and `PYTHONUNBUFFERED=1` so logs appear as they're printed.
- **Plans can say where to listen with `${HOST}` and `${PORT}`.** Only a start command's arguments are filled in,
  and only these two names. Nothing else is expanded and there is no shell. Native apps get `127.0.0.1` and their
  assigned port. Generated Docker images get `0.0.0.0` and a fixed container port (the plan's port, else 8000),
  published to the assigned host port.
- **Detection** (`@selfhost/detector-python`) reads `pyproject.toml` (PEP 621 and Poetry tables) with `smol-toml`,
  `requirements.txt` and `Pipfile`. It picks the version from `.python-version`, then the newest supported version
  `requires-python` allows, else the newest supported (3.13 today). It plans Django (gunicorn when listed, else
  `runserver --noreload`), Streamlit, FastAPI/Starlette (uvicorn; added if the app doesn't list a server), Flask
  (gunicorn when listed, else `flask run`, including `create_app()` factories), a `[project.scripts]` command or
  `main.py`/`app.py`. The app's name comes from `[project].name`. Python ranks below Node at equal footing, so a JS app
  with a helper `requirements.txt` stays a JS app.
- **Docker:** the generated image uses `python:<version>-slim`, installs the same uv version with `pip`, and uses
  the image's own Python (`UV_NO_MANAGED_PYTHON`).
- **Runtimes are looked up by name.** `Runtimes` hands each plan to the Node or Python provider; a plan without a
  runtime runs plain commands from `PATH` as before.

## Consequences

- Python works the same on Windows, macOS and Linux without the user installing anything. The first deployment
  downloads uv (~15 MB) and a Python (~30 MB); later ones reuse them.
- The `.venv` lives in the app folder (it is skipped by detection, the generated `.dockerignore` and file search).
- Poetry and Pipenv lockfiles are honoured since ADR-0047.
- `${HOST}`/`${PORT}` are open to every language. Go, Ruby and PHP servers that take the port as an argument
  will use them too.
- Tests that download real runtimes run in CI on all three OSes (`SELFHOST_NETWORK_TESTS=1`) and are skipped
  elsewhere. Since December 2026, on pull requests only when they touch what those tests cover, and always on
  `main` and weekly (docs/architecture/14-ci-cd.md).
