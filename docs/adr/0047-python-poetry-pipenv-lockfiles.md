# ADR-0047: Poetry and Pipenv lockfiles install as exact pins through uv

- **Status:** Accepted
- **Date:** 2026-12-05
- **Amends:** ADR-0037 (which left `poetry.lock` and `Pipfile` unread)

## Context

uv reads `uv.lock`, `requirements.txt` and `pyproject.toml`, but not `poetry.lock`, `Pipfile` or
`Pipfile.lock`. Installing a Poetry or Pipenv app from its manifest alone picks whatever versions
are newest, which is not what the author tested. We want the locked versions, still through the
one managed tool (uv), on every driver (native and Docker run the same plan steps), without
adding Poetry or Pipenv to the toolchain.

## Options

1. **Manage Poetry and Pipenv too.** Exact, but two more tools to download, verify and keep
   current, and Poetry needs its own environment. Rejected.
2. **Convert at install time with a script** (`python -c …`, or a daemon step type). Needs either an
   inline script in the plan or a new step kind in the daemon and both drivers. Rejected as more
   moving parts than the problem needs.
3. **Convert at detection time into plain steps.** Both lockfiles are data: the detector reads them
   and plans `uv pip install --no-deps <name==version> …`. No new tools, no daemon change, and the
   review screen shows exactly what will be installed. **Chosen.**

## Decision

- `poetry.lock` (TOML) and `Pipfile.lock` (JSON) are parsed by `@selfhost/detector-python`. Only the
  main set is installed (Pipfile.lock `default`, not `develop`). Optional packages are skipped.
  Markers are kept (`pkg==1 ; sys_platform == "win32"`), names are normalised, git sources become
  `name @ git+<url>@<resolved commit>`.
- Two `poetry.lock` formats are handled:
  - **Poetry 2.1+ (lock-version 2.1)** records `groups` and a `markers` value per package. The
    packages whose `groups` contain `main` are used, with their markers.
  - **Poetry 1.5 to 2.0 (lock-version 2.0 and older)** records neither groups nor markers per
    package (only edge markers inside `[package.dependencies]`), so reading every package as main
    would install dev tools and unconditional Windows-only wheels (`pywin32`) that fail on Linux.
    The main set is instead walked from `[tool.poetry.dependencies]` (minus `python`;
    `dev-dependencies` and group tables are not roots) through each locked package's
    dependencies. `optional = true` edges are followed only when an extra the parent asked for
    lists them. Edge markers and `python` constraints combine: a package's marker is the OR over
    all incoming paths of (parent marker AND edge marker), and none if any path is
    unconditional. If anything is ambiguous (path or platform root, a dependency missing from the
    lock, more than 8 distinct marker paths to one package) the lock is not used and the detector
    warns and falls back.
  - Both formats produce the same result for the same project; a test compares real files made
    by Poetry 1.8.5 and 2.1.3.
- `--no-deps` makes the lockfile the whole truth: uv does not resolve anything, so no version can
  drift. The steps are `uv venv`, one or more `uv pip install --no-deps …` (100 requirements per
  step, up to 12 steps, to stay inside the plan's 20 steps and 200 arguments), and for a Poetry
  project with a build system and without `package-mode = false`, `uv pip install --no-deps .` for
  the project itself.
- Priority: `uv.lock`, then `poetry.lock`, then `Pipfile.lock`, then `requirements.txt`, then
  `pyproject.toml`, then `Pipfile`. A lockfile beats `requirements.txt` (which may be a stale
  export); the review screen says so.
- A lockfile we can't follow exactly (private or legacy index, path or URL dependency, no exact
  version, more than 1,200 packages, unreadable file) is **not** half-used: the detector warns with
  the reason and falls back to the next source, as before.
- A `Pipfile` with no lock installs its `[packages]` (plain versions, extras and markers) with a
  warning that versions may move. The Python version also comes from Poetry's `python` constraint
  (`^3.11`, `~3.11`) and Pipfile `[requires] python_version` when there is no `.python-version` or
  `requires-python`.

## Consequences

- Locked apps install reproducibly with no new tool and no network beyond the package downloads
  uv already does.
- Hashes in the lockfiles are not verified (uv would need `--require-hashes` with a requirements
  file). Versions are exact; integrity checking is a possible follow-up.
- Poetry dependency groups other than main (and extras-only packages) aren't installed.
- The lock is read when the plan is made. Changing the lockfile afterwards needs a re-detect.
