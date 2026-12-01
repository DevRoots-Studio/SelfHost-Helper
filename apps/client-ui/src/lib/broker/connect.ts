import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";
import type { BrokerClient } from "@selfhost/client-sdk";

/** Must match apps/client/src/ipc/channels.ts. */
const BROKER_PORT_MESSAGE = "selfhost:broker-port";

/** Mirrors UpdateState in apps/client/src/updates/updates.ts. */
export type UpdateState =
  | { kind: "unsupported" }
  | { kind: "idle"; checkedAt: number | null }
  | { kind: "checking" }
  | { kind: "available"; version: string; mode: "auto" | "manual" }
  | { kind: "downloading"; version: string; percent: number }
  | { kind: "ready"; version: string }
  | { kind: "error"; message: string; checkedAt: number | null };

/** The bridge exposed by the Electron preload. */
interface SelfhostBridge {
  platform: string;
  requestBrokerPort(): void;
  /** Native folder picker (local daemon only); null if cancelled. */
  pickFolder(): Promise<string | null>;
  /** Mirror the theme choice to native chrome (window controls, scrollbars). */
  setTheme(preference: "light" | "dark" | "system"): void;
  /** The invite link that opened the app, once; null if none (older clients lack it). */
  takeInviteLink?(): Promise<string | null>;
  /** Called when another invite link opened the app. */
  onInviteLink?(listener: () => void): void;
  /** Update checks (installed builds only; older clients lack it). */
  updates?: {
    state(): Promise<UpdateState | null>;
    check(): Promise<UpdateState | null>;
    install(): void;
    onChange(listener: (state: UpdateState) => void): void;
  };
}

declare global {
  interface Window {
    selfhost?: SelfhostBridge;
  }
}

/** True inside the Electron client; false in a plain browser (e.g. `vite dev` without Electron). */
export const insideClient = (): boolean => typeof window !== "undefined" && !!window.selfhost;

let broker: Promise<BrokerClient> | undefined;

/**
 * Connect to the main-process connection broker (04-client). The page asks for a MessagePort and
 * the preload forwards it here; all daemon traffic then flows through that port.
 */
export function connectBroker(): Promise<BrokerClient> {
  broker ??= new Promise<BrokerClient>((resolve, reject) => {
    const bridge = window.selfhost;
    if (!bridge) {
      reject(new Error("SelfHost Helper must be opened from the desktop app"));
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.data !== BROKER_PORT_MESSAGE) return;
      const [port] = event.ports;
      if (!port) return;
      window.removeEventListener("message", onMessage);
      const link = new RPCLink({ port });
      port.start();
      resolve(createORPCClient<BrokerClient>(link));
    };
    window.addEventListener("message", onMessage);
    bridge.requestBrokerPort();
  });
  return broker;
}
