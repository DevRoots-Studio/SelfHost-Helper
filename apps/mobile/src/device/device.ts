import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { toBase64 } from "../http/base64.js";

/** What this phone offers (DevicePlugin.java). */
export interface DevicePlugin {
  /** The page has painted: take the splash screen away. */
  ready(): Promise<void>;
  info(): Promise<{ name: string }>;
  readClipboard(): Promise<{ text: string | null }>;
  createFile(options: { name: string; mimeType: string }): Promise<{ saved: boolean }>;
  writeFile(options: { data: string; last: boolean }): Promise<void>;
  addListener(event: "networkChange", listener: () => void): Promise<PluginListenerHandle>;
}

export const Device = registerPlugin<DevicePlugin>("Device");

/** How much of a file crosses to native code at a time. */
const PIECE = 512 * 1024;

/** Save a file where the person chooses. False if they changed their mind. */
export async function saveFile(
  file: Blob,
  name: string,
  device: Pick<DevicePlugin, "createFile" | "writeFile"> = Device,
): Promise<boolean> {
  const mimeType = file.type.split(";")[0] || "application/octet-stream";
  const { saved } = await device.createFile({ name, mimeType });
  if (!saved) return false;
  for (let at = 0; ; at += PIECE) {
    const piece = new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer());
    const last = at + PIECE >= file.size;
    await device.writeFile({ data: toBase64(piece), last });
    if (last) return true;
  }
}
