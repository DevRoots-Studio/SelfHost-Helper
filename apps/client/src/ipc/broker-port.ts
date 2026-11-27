import type { RPCHandler } from "@orpc/server/message-port";
import { ipcMain, MessageChannelMain, type WebContents } from "electron";
import { IPC } from "./channels.js";

/**
 * Hands a renderer its MessagePort to the broker (04-client). The renderer asks (so it is already
 * listening when the port arrives); only our own window's top frame on the UI origin is answered.
 */
export function serveBrokerPorts(
  handler: RPCHandler<Record<never, never>>,
  isTrusted: (sender: WebContents, origin: string) => boolean,
): void {
  ipcMain.on(IPC.brokerPort, (event) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent !== null || !isTrusted(event.sender, frame.origin)) return;
    const { port1, port2 } = new MessageChannelMain();
    handler.upgrade(port1);
    port1.start();
    event.sender.postMessage(IPC.brokerPort, null, [port2]);
  });
}
