# ADR-0043: Ruby apps run on a pinned, verified Ruby build

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

Ruby is part of roadmap item 1 ("more languages") after Python, Go, Java and .NET. Ruby has no
official binary builds: version managers (rbenv, rvm, asdf) compile it from source, which needs a
compiler, OpenSSL and libyaml headers and minutes of CPU, and it's what most users don't have set
up. There are, however, maintained relocatable builds:

- **Homebrew's portable Ruby** for Linux (x86_64, arm64) and macOS (Intel, Apple Silicon):
  statically linked against its own OpenSSL and libyaml, relocatable from any folder, and
  shipped with Bundler. Homebrew uses it to run itself on machines that have no Ruby.
- **RubyInstaller** for Windows: an `.7z` archive of the same Ruby the installer sets up.

Neither offers every Ruby version: Homebrew publishes the current minor and the one before it.

## Decision

- **A pinned table of builds** (`ruby-install.ts`), one per supported minor (3.4 and 3.3) and
  platform. Each entry has the release URL and its SHA-256: GitHub's own digest where the release
  publishes one, else computed from the release. The table means no API calls (GitHub's
  unauthenticated limit is 60 an hour) and installs that work offline once downloaded. New
  versions arrive with SelfHost Helper updates, like the pinned uv.
- **Downloaded on demand** and kept at `<dataDir>/runtimes/ruby/<version>`. It's verified, then
  unpacked: Windows' own `tar.exe` (libarchive) reads `.7z`. `SELFHOST_RUBY_MIRROR` points at a
  mirror with the same paths.
- **Picking a version:**
  - **Where it's read from:** `.ruby-version` (`3.3.4`, `ruby-3.3`), `.tool-versions`, the
    Gemfile's `ruby` line (`"~> 3.3"`, `"3.3.4"`, `file: ".ruby-version"`), then Gemfile.lock's
    `RUBY VERSION`.
  - **Minor only:** the plan asks for a minor, which gets that minor's pinned build.
  - **Not offered** (3.2, 3.1 …): the computer's own Ruby is used when it's the same minor.
    Otherwise the deploy says to use Docker, whose `ruby:<version>` image has every version.
  - **No version asked for:** 3.4, the newest.
- **Gems stay with the app and the data folder:**
  - `bundle install` puts them in the app's own `vendor/bundle` (`BUNDLE_PATH`), like a
    Python `.venv`.
  - Gems outside a bundle (Bundler's own version switch) go to `<dataDir>/cache/ruby/gems/<minor>`
    (`GEM_HOME`/`GEM_PATH`), along with the spec cache, Bundler's home and gemrc.
  - The user's `~/.bundle`, `~/.gemrc`, `RUBYOPT` and `RUBYLIB` (rbenv and rvm set these) are
    left out.
  - `bundle` and `gem` are run as scripts of the managed `ruby`, which works the same on every
    platform.
- **Native gems** (puma, nio4r, bootsnap …) build with the computer's own C compiler (`cc`, as
  the build's rbconfig says). Windows has none by default, so apps there need gems that ship
  Windows builds or are plain Ruby (WEBrick instead of Puma). This is explained, not hidden.
- **Detection:**
  - The `ruby` detector reads the Gemfile and Gemfile.lock (the locked specs and DEPENDENCIES,
    never PLATFORMS).
  - **Rails:** `rails db:prepare` when there's a `database.yml`, then
    `rails server -b ${HOST} -p ${PORT}`. It runs in development mode by default (`RAILS_ENV`
    is offered as a setting), because production needs `SECRET_KEY_BASE`, precompiled assets
    and, from Rails 7.1 on, HTTPS. The plan says so in a warning.
  - **Jekyll:** `jekyll build` into `_site`, served as a static site.
  - **Rack apps** (`config.ru`: Sinatra, Roda, Hanami): Puma when the app has it, else
    `rackup`.
  - **Classic Sinatra** (`require "sinatra"` in `app.rb` …):
    `ruby app.rb -o ${HOST} -p ${PORT}`.
  - **Plain scripts:** `ruby app.rb`.
  - Everything runs through `bundle exec` when there's a Gemfile.
  - **Warnings:** no lockfile; a Ruby minor that can't be downloaded; a Gemfile that pins an
    exact patch (Bundler refuses any other, so Docker is the way).
- **Docker** uses the full `docker.io/library/ruby:<version>` image, not `-slim`, so native gems
  have a compiler. It's fully named so Podman can resolve it. `vendor/bundle` and `.bundle` stay
  out of the build context, so the host's gems (maybe for another OS) aren't used.
- **The editor** highlights Ruby (`.rb`, `.ru`, `.rake`, `.gemspec`, Gemfile, Rakefile).

## Consequences

- A Sinatra or Rack app runs from a fresh machine with nothing installed but a C compiler for
  native gems; plain-Ruby apps need nothing at all.
- Ruby 3.2 and older, and exact patch pins, need Docker or the computer's own Ruby.
- Rails runs for development out of the box; production needs settings the user provides.
- Each SelfHost Helper release may move the pinned patch versions forward (security fixes); the
  app's minor never changes by itself.
