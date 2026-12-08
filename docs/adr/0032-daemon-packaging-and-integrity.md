# ADR-0032: Daemon shipped as a compiled folder with a signed integrity manifest

- **Status:** Accepted; the folder and its manifest superseded by ADR-0059 (one executable, listed
  in a signed `engine.json`)
- **Date:** 2026-11-27

## Context

The daemon runs privileged work (spawning processes, holding secrets). Its installed files must not be easy to read and
modify — e.g. by malware or another local user injecting code into the daemon. We ship without OS code-signing
certificates (ADR-0018). Single-executable packaging (Node SEA) is awkward with native addons and more prone to
antivirus false positives when unsigned.

## Decision

The daemon (and supervisor, CLI) ship as a **folder**:

```
selfhost/
  node(.exe)                 pinned Node.js runtime
  daemon.jsc / supervisor.jsc  compiled application code (see below)
  loader.js                  tiny bootstrap: verifies integrity, then loads compiled code
  native/<os>-<arch>/*.node  prebuilt addons (node-pty, Job Objects, SQLite)
  manifest.json              file list + SHA-256 hashes + version
  manifest.sig               Ed25519 signature of manifest.json
```

1. **Compiled, not plain JavaScript:** TypeScript is bundled and minified into one file per program, then compiled to
   **V8 bytecode** (bytenode-style; source not shipped). This prevents casual reading and patching.
2. **Signed integrity manifest:** CI signs `manifest.json` with **our own Ed25519 release key** (no paid certificate
   needed; private key held only in the protected release environment). The public key is embedded in the loader and in
   the client.
3. **Verification at start:** the loader verifies the signature and every file hash before running; the client verifies
   the bundled daemon before installing/starting it; the daemon verifies itself after self-update. A mismatch refuses to
   start and reports "installation damaged or modified — reinstall".
4. **File permissions:** system-service installs put files in a location writable only by administrators/root
   (`Program Files`, `/opt/selfhost`), with data in a separate data dir. Per-user installs live in the user's profile
   (the user can modify their own files; integrity checks still detect it).
5. **Client:** Electron **fuses** set (disable `RunAsNode`, `NODE_OPTIONS`, `--inspect`; enable ASAR integrity
   validation where supported) so the client can't be repurposed to run arbitrary code.
6. Docker image: same folder, read-only root filesystem recommended.

## Consequences

- Tampering by malware or other users is detected; casual modification is impractical.
- Honest limit: someone with administrator/root rights on the machine can always bypass local checks. This protects the
  user, it is not DRM.
- V8 bytecode is tied to the exact Node version — the bundled runtime is pinned and bytecode is compiled per release in
  CI. Stack traces need source maps kept privately for error reports (ADR-0016).
- Nothing may change the engine's files after the stage lists them. On macOS, electron-builder's
  ad-hoc signing (ADR-0018) rewrites every Mach-O file it signs, so it skips the engine's folder
  (`mac.signIgnore`). Pull requests sign too (`CSC_FOR_PULL_REQUEST`), so the packaged-engine
  check sees what a release build does.

## Alternatives considered

- **Node SEA single executable** — native addons must be extracted anyway; higher false-positive risk unsigned.
- **Plain bundled JS** — trivially readable and patchable.
- **Obfuscation only** — weaker than bytecode and no tamper detection.
