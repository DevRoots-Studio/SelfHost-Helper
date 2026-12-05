# 09 — Detection pipeline

How "any language, any framework" works for someone who cannot write `npm start`.

```mermaid
flowchart LR
    SRC[Source<br/>folder / git / sample] --> SNAP[Snapshot<br/>file index + key files]
    SNAP --> MONO{Monorepo /<br/>multi-service?}
    MONO -- yes --> SPLIT[Propose one service<br/>per app directory]
    MONO -- no --> RUN
    SPLIT --> RUN[Run all detectors]
    RUN --> RANK[Rank by confidence<br/>+ specificity]
    RANK --> PLAN[Plan + explanation]
    PLAN --> REVIEW[User reviews in plain language<br/>advanced: edit commands]
    REVIEW --> DEPLOY[Deployment]
```

## Detector interface

```ts
interface Detector {
  id: string;                                  // "node"
  ecosystems: string[];                        // ["javascript", "typescript"]
  detect(snapshot: SourceSnapshot): Promise<Detection | null>;
}
interface Detection {
  confidence: number;                          // 0..1
  specificity: number;                         // framework-level beats language-level
  plan: Plan;                                  // see 02-domain-model
  explanation: string[];                       // "Found package.json with a `start` script"
  warnings: string[];                          // "No lockfile — installs may differ"
}
```

## Detector catalogue (V1)

| Detector | Signals | Plan highlights |
|---|---|---|
| **dockerfile** | `Dockerfile` | Use as-is (docker/k8s); native driver not applicable |
| **compose** | `compose.yaml` / `docker-compose.yml` | One service per compose service |
| **node** | `package.json`, lockfiles | PM from lockfile/`packageManager` (npm/pnpm/yarn/bun); framework presets: Next, Nuxt, Remix/RR7, SvelteKit, Astro, Vite SPA (→ static), NestJS, Express, Fastify; Node version from `engines`/`.nvmrc`/`.node-version` |
| **python** | `pyproject.toml`, `requirements.txt`, `Pipfile`, `Pipfile.lock`, `uv.lock`, `poetry.lock` | Installed with a managed uv into the app's `.venv` (ADR-0037), with `poetry.lock` and `Pipfile.lock` installed as exact pins (ADR-0047); Django, Flask, FastAPI/Starlette (uvicorn/gunicorn), Streamlit; version from `.python-version`/`requires-python` |
| **java** | `pom.xml`, `build.gradle(.kts)`, wrapper properties | Managed Temurin JDK and Maven/Gradle at the wrapper's version, started with `java` (ADR-0040); Spring Boot and Quarkus get `${PORT}`/`${HOST}`; Gradle `application` apps run from `installDist`; JDK from `.java-version`/`.sdkmanrc`/the build file |
| **dotnet** | `*.csproj`/`*.fsproj`/`*.vbproj`, `global.json` | Managed .NET SDK (ADR-0041); the Web SDK project (else a console app) is restored, published to `.selfhost/publish` and run with `dotnet <App>.dll`, ASP.NET Core with `--urls http://${HOST}:${PORT}`; tests and libraries skipped; .NET Framework explained, not run |
| **go** | `go.mod` | Built with a managed Go into `.selfhost/bin` (ADR-0038): the root `main` package, else `cmd/<name>`; Gin, Echo, Fiber, chi, Gorilla mux named; the newest Go that meets the `go`/`toolchain` lines |
| **php** | `composer.json`, `public/index.php`, `index.php` | Managed PHP and Composer (ADR-0044); Laravel (first-run setup, migrations, `artisan serve`), Symfony, Slim and plain apps on PHP's built-in server serving `public`; root `index.php` sites served with a warning; version from `.php-version`/`config.platform.php`/`require.php` |
| **ruby** | `Gemfile`, `config.ru`, `app.rb` | Pinned managed Ruby (ADR-0043), gems with Bundler into `vendor/bundle`; Rails (development mode, `db:prepare`), Jekyll (→ static `_site`), Rack apps with Puma or rackup, classic Sinatra; version from `.ruby-version`/`.tool-versions`/the Gemfile/Gemfile.lock |
| **rust** | `Cargo.toml` | Managed rustup toolchain (ADR-0045); `cargo build --release --target-dir .selfhost/target`, then the binary `cargo run` would pick; Axum, Actix Web, Rocket, Poem, Warp named; toolchain from `rust-toolchain(.toml)`, else stable |
| **static** | `index.html` without a build system, or build output dir | Served by the daemon's static server / proxy |
| **procfile** | `Procfile` | One service per process type |

Fallback: if nothing matches, the user can choose "Run a custom command" (advanced) — the old v0 model, now the exception.

## Rules

- Detectors are **pure** over the snapshot (no network, no execution) → fast, deterministic, testable with fixture trees.
- Every plan comes with human-readable `explanation` lines; the review screen shows them in plain language
  ("This is a **Next.js website**. We'll install it with **pnpm** and use **Node 22**.").
- Env vars detected from `.env.example`, framework conventions, and config files → prompted with descriptions.
- Ports: detected from framework defaults/config; the daemon allocates a free port and injects `PORT` when the framework
  supports it.
- Fixture corpus: each detector has a folder of real-world sample trees in `packages/testing`; samples in `/samples`
  are also detector fixtures.
