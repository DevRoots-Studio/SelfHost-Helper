/** The desktop platform, when running inside the Electron client. */
export const platform = (): string | undefined =>
  typeof window === "undefined" ? undefined : window.selfhost?.platform;

/** macOS draws traffic lights at the top left of our title bar. */
export const isMac = (): boolean => platform() === "darwin";

/** Room the macOS traffic lights need on the left of the title bar. */
export const TRAFFIC_LIGHTS_INSET = 76;
