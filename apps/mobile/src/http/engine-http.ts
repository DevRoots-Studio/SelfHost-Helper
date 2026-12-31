import { registerPlugin } from "@capacitor/core";

/** What the native side reports about one request, in order (EngineHttpPlugin.java). */
export type HttpEvent =
  | { type: "head"; status: number; headers: Record<string, string> }
  | { type: "chunk"; data: string }
  | { type: "end" }
  | { type: "error"; code: string; message: string };

export interface HttpRequest {
  id: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  /** Base64. */
  body?: string;
  /** Talk only to the server with this public key (ADR-0010); without it, CA-verified. */
  fingerprint?: string;
}

export interface EngineHttpPlugin {
  request(
    options: HttpRequest,
    callback: (event: HttpEvent | null, error?: { message: string; code?: string }) => void,
  ): Promise<string>;
  cancel(options: { id: string }): Promise<void>;
  /** Ask to reach devices on the local network, after a request failed with LOCAL_NETWORK_ASK. */
  askForLocalNetwork(): Promise<void>;
}

export const EngineHttp = registerPlugin<EngineHttpPlugin>("EngineHttp");
