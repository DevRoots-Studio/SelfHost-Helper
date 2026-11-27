/** IPC channel names shared by main and preload. Keep this surface minimal (ADR-0022). */
export const IPC = {
  localDaemonHello: "local-daemon:hello",
} as const;
