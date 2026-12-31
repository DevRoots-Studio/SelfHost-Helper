import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";
import { BROKER_PORT_MESSAGE, type BrokerClient, type ClientBridge } from "@selfhost/client-sdk";

export type { UpdateState } from "@selfhost/client-sdk";

declare global {
  interface Window {
    selfhost?: ClientBridge;
  }
}

/** True inside a client app; false in a plain browser (e.g. `vite dev` without Electron). */
export const insideClient = (): boolean => typeof window !== "undefined" && !!window.selfhost;

let broker: Promise<BrokerClient> | undefined;

/**
 * Connect to the connection broker (04-client). The page asks for a MessagePort and the app around
 * it (Electron's preload, the mobile shell) answers with one; all daemon traffic then flows
 * through that port.
 */
export function connectBroker(): Promise<BrokerClient> {
  broker ??= new Promise<BrokerClient>((resolve, reject) => {
    const bridge = window.selfhost;
    if (!bridge) {
      reject(new Error("SelfHost Helper must be opened from its app"));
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
