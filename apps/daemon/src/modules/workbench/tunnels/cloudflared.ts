import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const RELEASES = "https://github.com/cloudflare/cloudflared/releases/latest/download";

/** The release asset for this machine, or undefined if Cloudflare doesn't publish one. */
export function cloudflaredAsset(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): { name: string; archive: boolean } | undefined {
  const a =
    arch === "x64"
      ? "amd64"
      : arch === "arm64"
        ? "arm64"
        : arch === "ia32"
          ? "386"
          : arch === "arm"
            ? "arm"
            : undefined;
  if (!a) return undefined;
  if (platform === "win32")
    return a === "arm64" || a === "arm"
      ? undefined
      : { name: `cloudflared-windows-${a}.exe`, archive: false };
  if (platform === "linux") return { name: `cloudflared-linux-${a}`, archive: false };
  if (platform === "darwin")
    return a === "amd64" || a === "arm64"
      ? { name: `cloudflared-darwin-${a}.tgz`, archive: true }
      : undefined;
  return undefined;
}

const CMD_UNSAFE = /["%!^&|<>\r\n]/;

/** Resolve a Windows `.cmd`/`.bat` wrapper safely through `cmd.exe` without `shell: true`. */
export function resolveSpawnCommand(
  file: string,
  args: readonly string[],
): { command: string; args: string[]; verbatim: boolean } {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(file)) {
    const unsafe = [file, ...args].find((a) => CMD_UNSAFE.test(a));
    if (unsafe !== undefined) {
      throw new Error(`Refusing to pass ${JSON.stringify(unsafe)} to ${path.basename(file)}`);
    }
    const quote = (a: string) => (/[\s]/.test(a) || a === "" ? `"${a}"` : a);
    return {
      command: process.env.ComSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", `"${[file, ...args].map(quote).join(" ")}"`],
      verbatim: true,
    };
  }
  return { command: file, args: [...args], verbatim: false };
}

const runs = (executable: string) => {
  try {
    const spec = resolveSpawnCommand(executable, ["--version"]);
    return (
      spawnSync(spec.command, spec.args, {
        windowsHide: true,
        windowsVerbatimArguments: spec.verbatim,
        timeout: 10_000,
      }).status === 0
    );
  } catch {
    return false;
  }
};

export interface CloudflaredOptions {
  dataDir: string;
  /** Overrides the download location (tests, mirrors). */
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
}

/**
 * Finds cloudflared: SELFHOST_CLOUDFLARED, the copy we downloaded before, then PATH. Downloads it
 * from Cloudflare's GitHub releases when none is found (toolchain, ADR-0015).
 */
export class Cloudflared {
  #ready: Promise<string> | undefined;

  constructor(private readonly opts: CloudflaredOptions) {}

  get #managed(): string {
    return path.join(
      this.opts.dataDir,
      "tools",
      "cloudflared",
      process.platform === "win32" ? "cloudflared.exe" : "cloudflared",
    );
  }

  /** Path to a working cloudflared, downloading it once if needed. */
  ensure(log: (line: string) => void): Promise<string> {
    this.#ready ??= this.#locate(log).catch((error: unknown) => {
      this.#ready = undefined;
      throw error;
    });
    return this.#ready;
  }

  /**
   * A config file of our own for quick tunnels. Without one cloudflared reads the user's
   * ~/.cloudflared/config.yml, and the ingress rules there win over `--url`.
   */
  quickConfig(): string {
    const file = path.join(path.dirname(this.#managed), "quick-tunnel.yml");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "no-autoupdate: true\n");
    return file;
  }

  /**
   * A managed config file for the engine's named tunnel. Without `--config`, cloudflared reads
   * the user's `~/.cloudflared/config.yml` (whose ingress rules can hijack every subdomain with
   * 404). Writing the four engine subdomains here also makes CLI-created tunnels work without
   * manual dashboard ingress setup, while dashboard-managed tunnels still receive remote config.
   */
  engineConfig(originUrl: string, hostnames: readonly string[]): string {
    const file = path.join(path.dirname(this.#managed), "engine-tunnel.yml");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const lines = ["no-autoupdate: true"];
    if (hostnames.length > 0) {
      lines.push("ingress:");
      for (const hostname of hostnames) {
        lines.push(
          `  - hostname: ${hostname}`,
          `    service: ${originUrl}`,
          "    originRequest:",
          "      noTLSVerify: true",
        );
      }
      lines.push("  - service: http_status:404");
    }
    fs.writeFileSync(file, `${lines.join("\n")}\n`);
    return file;
  }

  async #locate(log: (line: string) => void): Promise<string> {
    const configured = process.env.SELFHOST_CLOUDFLARED;
    if (configured) {
      if (runs(configured)) return configured;
      throw new Error(`SELFHOST_CLOUDFLARED points to ${configured}, which doesn't run`);
    }
    if (fs.existsSync(this.#managed) && runs(this.#managed)) return this.#managed;
    if (runs("cloudflared")) return "cloudflared";
    await this.#download(log);
    return this.#managed;
  }

  async #download(log: (line: string) => void): Promise<void> {
    const asset = cloudflaredAsset();
    if (!asset) throw new Error("Cloudflare doesn't publish cloudflared for this computer");
    const url = `${this.opts.baseUrl ?? RELEASES}/${asset.name}`;
    log(`Downloading cloudflared from ${url}`);
    const response = await (this.opts.fetch ?? fetch)(url, {
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) throw new Error(`Couldn't download cloudflared (HTTP ${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const dir = path.dirname(this.#managed);
    fs.mkdirSync(dir, { recursive: true });
    const partial = path.join(dir, `${asset.name}.partial`);
    fs.writeFileSync(partial, bytes);
    if (asset.archive) {
      const result = spawnSync("tar", ["-xzf", partial, "-C", dir], { windowsHide: true });
      fs.rmSync(partial, { force: true });
      if (result.status !== 0) throw new Error("Couldn't unpack cloudflared");
    } else {
      fs.renameSync(partial, this.#managed);
    }
    if (process.platform !== "win32") fs.chmodSync(this.#managed, 0o755);
    if (!runs(this.#managed))
      throw new Error("The downloaded cloudflared doesn't run on this computer");
    log("cloudflared is ready");
  }
}
