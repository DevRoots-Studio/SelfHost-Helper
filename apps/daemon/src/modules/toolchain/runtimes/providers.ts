import type { RuntimeProvider } from "@selfhost/plugin-sdk";
import { NodeRuntimeProvider } from "./node-runtime.js";
import { DotnetRuntimeProvider } from "./dotnet-runtime.js";
import { GoRuntimeProvider } from "./go-runtime.js";
import { JavaRuntimeProvider } from "./java-runtime.js";
import { PhpRuntimeProvider } from "./php-runtime.js";
import { PythonRuntimeProvider } from "./python-runtime.js";
import { RubyRuntimeProvider } from "./ruby-runtime.js";
import { RustRuntimeProvider } from "./rust-runtime.js";

/**
 * The engine's language runtimes by plan name (`plan.runtime.name`); mirrors come from env. With
 * `systemNode` (the default), Node apps fall back to the engine's own Node when offline.
 */
export function runtimeProviders(
  dataDir: string,
  opts: { systemNode?: boolean } = {},
): Record<string, RuntimeProvider> {
  const config = { dataDir };
  return {
    node: new NodeRuntimeProvider({
      dataDir: config.dataDir,
      ...(process.env.SELFHOST_NODE_MIRROR && { mirror: process.env.SELFHOST_NODE_MIRROR }),
      ...(opts.systemNode !== false && {
        systemNode: { executable: process.execPath, version: process.versions.node },
      }),
    }),
    python: new PythonRuntimeProvider({
      dataDir: config.dataDir,
      ...(process.env.SELFHOST_UV_MIRROR && { uvMirror: process.env.SELFHOST_UV_MIRROR }),
    }),
    go: new GoRuntimeProvider({
      dataDir: config.dataDir,
      ...(process.env.SELFHOST_GO_MIRROR && { mirror: process.env.SELFHOST_GO_MIRROR }),
    }),
    java: new JavaRuntimeProvider({
      dataDir: config.dataDir,
      ...(process.env.SELFHOST_JAVA_API && { api: process.env.SELFHOST_JAVA_API }),
      ...(process.env.SELFHOST_MAVEN_MIRROR && {
        mavenMirror: process.env.SELFHOST_MAVEN_MIRROR,
      }),
      ...(process.env.SELFHOST_GRADLE_MIRROR && {
        gradleMirror: process.env.SELFHOST_GRADLE_MIRROR,
      }),
    }),
    dotnet: new DotnetRuntimeProvider({
      dataDir: config.dataDir,
      ...(process.env.SELFHOST_DOTNET_METADATA && {
        metadata: process.env.SELFHOST_DOTNET_METADATA,
      }),
    }),
    ruby: new RubyRuntimeProvider({
      dataDir: config.dataDir,
      ...(process.env.SELFHOST_RUBY_MIRROR && { mirror: process.env.SELFHOST_RUBY_MIRROR }),
    }),
    rust: new RustRuntimeProvider({
      dataDir: config.dataDir,
      ...(process.env.SELFHOST_RUSTUP_DIST && { dist: process.env.SELFHOST_RUSTUP_DIST }),
    }),
    php: new PhpRuntimeProvider({
      dataDir: config.dataDir,
      ...(process.env.SELFHOST_PHP_MIRROR && { staticDist: process.env.SELFHOST_PHP_MIRROR }),
      ...(process.env.SELFHOST_PHP_WINDOWS_MIRROR && {
        windowsDist: process.env.SELFHOST_PHP_WINDOWS_MIRROR,
      }),
    }),
  };
}
