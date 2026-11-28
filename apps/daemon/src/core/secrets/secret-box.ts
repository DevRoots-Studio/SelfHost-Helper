import crypto from "node:crypto";

const VERSION = "v1";

/**
 * Encrypts secrets at rest (02-domain-model "EnvVar / Secret") with AES-256-GCM. The key comes
 * from {@link loadSecretKey}: the environment, the OS keychain, or an owner-only file — never the
 * database, so a copied database alone doesn't reveal secrets.
 */
export class SecretBox {
  readonly #key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error("Secret key must be 32 bytes");
    this.#key = key;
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
