import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SECRET_KEY_FILE = "secret.key";
const VERSION = "v1";

/**
 * Encrypts secret settings at rest (02-domain-model "EnvVar / Secret") with AES-256-GCM. The key
 * lives in `<dataDir>/secret.key` (owner-only), apart from the database, so a copied database
 * alone doesn't reveal secrets.
 */
export class SecretBox {
  readonly #key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error("Secret key must be 32 bytes");
    this.#key = key;
  }

  /** Load the workspace key, creating it on first use. */
  static fromDataDir(dataDir: string): SecretBox {
    const file = path.join(dataDir, SECRET_KEY_FILE);
    try {
      return new SecretBox(Buffer.from(fs.readFileSync(file, "utf8").trim(), "base64"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const key = crypto.randomBytes(32);
    fs.mkdirSync(dataDir, { recursive: true });
    // "wx": never overwrite a key another process just created.
    fs.writeFileSync(file, key.toString("base64"), { mode: 0o600, flag: "wx" });
    return new SecretBox(key);
  }

  encrypt(plain: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.#key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return [VERSION, iv, cipher.getAuthTag(), data]
      .map((p) => (typeof p === "string" ? p : p.toString("base64")))
      .join(".");
  }

  decrypt(sealed: string): string {
    const [version, iv, tag, data] = sealed.split(".");
    if (version !== VERSION || !iv || !tag || data === undefined) {
      throw new Error("Unrecognised secret format");
    }
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.#key, Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString(
      "utf8",
    );
  }
}
