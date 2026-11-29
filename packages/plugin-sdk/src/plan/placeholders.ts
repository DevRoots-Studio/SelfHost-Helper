/**
 * Placeholders a plan's start command may use for the address the app listens on (ADR-0037).
 * Most apps read the PORT setting; servers that only take it as an argument (uvicorn, gunicorn,
 * Django's runserver …) get it through these, filled in by the driver when the app starts.
 */
export const PORT_PLACEHOLDER = "${PORT}";
export const HOST_PLACEHOLDER = "${HOST}";

export interface ListenAddress {
  /** Interface to bind: 127.0.0.1 on this computer, 0.0.0.0 inside a container. */
  host: string;
  port: string | undefined;
}

export const usesPlaceholders = (args: readonly string[]) =>
  args.some((a) => a.includes(PORT_PLACEHOLDER) || a.includes(HOST_PLACEHOLDER));

/** Fill `${HOST}` and `${PORT}` into arguments; nothing else is expanded (no shell). */
export function fillPlaceholders(args: readonly string[], address: ListenAddress): string[] {
  return args.map((arg) => {
    if (arg.includes(PORT_PLACEHOLDER) && address.port === undefined) {
      throw new Error("The start command uses ${PORT}, but the app has no port");
    }
    return arg
      .replaceAll(HOST_PLACEHOLDER, address.host)
      .replaceAll(PORT_PLACEHOLDER, address.port ?? "");
  });
}
