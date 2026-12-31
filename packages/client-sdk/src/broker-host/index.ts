/**
 * The connection broker (04-client): what a client app runs beside its page to own daemon
 * connections and tokens. The desktop app hosts it in Electron's main process, the mobile app in
 * its shell (ADR-0061). Needs no Node: transports and storage come from the host.
 */
export * from "./broker.js";
export * from "./connection-store.js";
export * from "./invite-inbox.js";
export * from "./router.js";
