# UI walkthroughs

Scripts that drive the real desktop app (Electron, over the Chrome DevTools protocol) against a
throwaway daemon. They check each step and take the screenshots used in pull requests. They are
dev tooling, not unit tests. `full.mjs` runs in CI on Windows, macOS and Linux
(`.github/workflows/walkthrough.yml`) when the walkthroughs change, on release tags, and by hand;
its screenshots are uploaded with the run.

Build first: `pnpm run build`.

| Script          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `join.mjs`      | Two app profiles and one daemon: A becomes the owner, opens Tools, turns on remote access, invites. B joins with the link. Set `NO_ROLE=1` to invite without a role.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `docker.mjs`    | Adds an app, switches it to Docker with limits, and checks the overview and console.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `v0-import.mjs` | A computer that had v0: a fake v0 `data.json` in the app's profile. The owner is offered v0's apps instead of the first-run guide, imports them (one folder is gone), and finds them with their groups, settings, notes and start commands; Settings offers the import again.                                                                                                                                                                                                                                                                                                                                                                                                |
| `full.mjs`      | A full pass against an engine the app starts itself: set up, add and run an app, console, code, stop and start, sidebar groups, a FastAPI app on a managed Python and a chi app on a managed Go, a Spring Boot app on a managed JDK and Maven, an ASP.NET Core app on a managed .NET SDK (real downloads), Git (a first commit, a diff, a branch, publishing to a remote, cloning from GitHub), a Sinatra app on a managed Ruby (real gems, Puma's C extension built), a Slim app on a managed PHP and Composer, a Rust program built with a managed rustup toolchain, every settings page, real Docker if `docker` works, quit and reopen, and the "Start the engine" page. |

```sh
node scripts/walkthroughs/join.mjs   <repo root> <screenshots dir> <fake-docker dir>
node scripts/walkthroughs/docker.mjs <repo root> <screenshots dir> <fake-docker dir>
node scripts/walkthroughs/v0-import.mjs <repo root> <screenshots dir> <fake-docker dir>
node scripts/walkthroughs/full.mjs   <repo root> <screenshots dir>      # SKIP_DOCKER=1 / SKIP_PYTHON=1 / SKIP_GO=1 / SKIP_JAVA=1 / SKIP_DOTNET=1 / SKIP_GIT=1 / SKIP_RUBY=1 / SKIP_PHP=1 / SKIP_RUST=1 / SKIP_MOTION=1 to skip those parts
```

`full.mjs` prints a PASS/FAIL line per check and exits non-zero if any failed. It also records
GIFs of flows (`03-add-app.gif`: adding and launching an app; `06d-go-app.gif`: adding a Go app; `06e-java-app.gif`: a Spring Boot app; `06f-dotnet-app.gif`: an ASP.NET Core app; `06g-git.gif`: Git, from the first commit to publishing a branch; `06h-ruby-app.gif`: a Sinatra app on Puma; `06i-php-app.gif`: a Slim app with Composer; `06j-rust-app.gif`: a Rust program built in release mode; `06m-motion-slow.gif`: a menu and the add-app wizard at a tenth of the speed)
from screenshots taken about 8 times a second, put together by ImageMagick's `magick`. Wrap a new
flow in `const stop = await app.record("name")` … `await stop()`. Unchanged frames are merged and
long waits are cut to 3 s. Without `magick` the frames are kept as JPEGs. It uses the real
`docker` on the machine (Docker or Podman), and removes the containers it created.

Each run uses its own temp data folder and pipe names, and only stops processes it started.
Screenshots and recordings mask the Windows user folder (`C:\Users\<name>` becomes `C:\Users\you`) before capture.

## The stand-in `docker`

`fake-docker/` stands in for the Docker CLI on a machine without Docker. It understands the
commands the Docker driver sends. A "container" is a local process started from the
Dockerfile's `CMD`, so ports, health checks and logs behave for real. State lives in
`FAKE_DOCKER_DIR`.

- **Windows:** the driver needs a real `docker.exe`. Compile the wrapper once with the .NET
  Framework compiler that ships with Windows, then pass the folder:
  ```
  C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /out:scripts\walkthroughs\fake-docker\docker.exe scripts\walkthroughs\fake-docker\docker.cs
  ```
  The `.exe` is git-ignored.
- **macOS/Linux:** `fake-docker/docker` is a shell shim; the folder can be used as is. Used on
  Windows and Linux.
