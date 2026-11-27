/** Typed daemon client for any environment (renderer, Node). Node-only transports: `./node`. */
export * from "./daemon/client.js";

// Renderer <-> main-process connection broker (04-client)
export * from "./broker/contract.js";
export * from "./broker/daemon-client.js";
