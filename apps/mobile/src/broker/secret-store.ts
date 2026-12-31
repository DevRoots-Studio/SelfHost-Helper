import { registerPlugin } from "@capacitor/core";

/** One text sealed with a key in the Android Keystore (SecretStorePlugin.java). */
export interface SecretStorePlugin {
  /** Rejects while the Keystore can't answer; `lost` means it never will for what was saved. */
  read(): Promise<{ value: string | null; lost: boolean }>;
  write(options: { value: string }): Promise<void>;
}

export const SecretStore = registerPlugin<SecretStorePlugin>("SecretStore");
