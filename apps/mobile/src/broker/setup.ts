import { RPCHandler } from "@orpc/server/message-port";
import { createDaemonClient } from "@selfhost/client-sdk";
import { Broker, createBrokerRouter } from "@selfhost/client-sdk/broker-host";
import { createEngineFetch } from "../http/engine-fetch.js";
import { EngineHttp } from "../http/engine-http.js";
import { SealedConnections } from "./sealed-connections.js";
import { SecretStore } from "./secret-store.js";

/**
 * The phone's broker (ADR-0061): the desktop app's, without an engine of its own. It joins
 * workspaces with invite links and talks to their engines over HTTPS.
 */
export async function createPhoneBroker(deviceName: string) {
  const broker = new Broker({
    vault: new SealedConnections(SecretStore),
    createClient: (target, accessToken) => {
      if (target.kind !== "remote") throw new Error("Phones only connect to other computers");
      return createDaemonClient({
        url: target.endpoint,
        fetch: createEngineFetch(EngineHttp, target.fingerprint),
        ...(accessToken && { headers: () => ({ authorization: `Bearer ${accessToken}` }) }),
      });
    },
    deviceInfo: { name: deviceName, platform: "android" },
  });
  await broker.init();
  return { broker, handler: new RPCHandler(createBrokerRouter(broker)) };
}
