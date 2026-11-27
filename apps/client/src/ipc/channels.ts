/** IPC channel names shared by main and preload. Keep this surface minimal (ADR-0022). */
export const IPC = {
  /** Renderer asks for its MessagePort to the connection broker (04-client). */
  brokerPort: "broker:port",
  /** Renderer asks for a native folder picker (adding an app on this computer). */
  pickFolder: "dialog:pick-folder",
} as const;

/** window.postMessage tag the preload uses to hand the broker port to the page. */
export const BROKER_PORT_MESSAGE = "selfhost:broker-port";
