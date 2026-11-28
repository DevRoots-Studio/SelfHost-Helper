import "reflect-metadata"; // @peculiar/x509 uses tsyringe
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as x509 from "@peculiar/x509";

/** The daemon's TLS identity for remote access (ADR-0010). */
export interface TlsIdentity {
  key: string;
  cert: string;
  /** What clients pin: `SHA256:` + base64 of the SHA-256 of the public key (SPKI). */
  fingerprint: string;
  notAfter: number;
}

type Generate = typeof x509.X509CertificateGenerator.createSelfSigned;

const ALGORITHM = { name: "ECDSA", namedCurve: "P-256" } as const;
const VALID_DAYS = 825;
const RENEW_BEFORE_DAYS = 30;

/**
 * The pin covers the public key, not the certificate: renewing the certificate with the same key
 * keeps every paired client working (no rotation announcement needed).
 */
export function spkiFingerprint(certPem: string): string {
  const spki = new crypto.X509Certificate(certPem).publicKey.export({
    type: "spki",
    format: "der",
  });
  return `SHA256:${crypto.createHash("sha256").update(spki).digest("base64")}`;
}

/**
 * Load `<dataDir>/tls/{key,cert}.pem`, creating the key on first use and (re)issuing the
 * self-signed certificate when it's missing or about to expire. Files are owner-only.
 */
export async function loadOrCreateTlsIdentity(
  dataDir: string,
  opts: { now?: () => number; hostnames?: readonly string[] } = {},
): Promise<TlsIdentity> {
  const now = opts.now?.() ?? Date.now();
  const dir = path.join(dataDir, "tls");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyFile = path.join(dir, "key.pem");
  const certFile = path.join(dir, "cert.pem");

  if (!fs.existsSync(keyFile)) {
    const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    writePrivate(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }) as string);
    fs.rmSync(certFile, { force: true });
  }
  const key = fs.readFileSync(keyFile, "utf8");

  let cert = fs.existsSync(certFile) ? fs.readFileSync(certFile, "utf8") : undefined;
  const expiresAt = cert ? Date.parse(new crypto.X509Certificate(cert).validTo) : 0;
  if (!cert || expiresAt - now < RENEW_BEFORE_DAYS * 86_400_000 || !matchesKey(cert, key)) {
    cert = await issue(key, now, opts.hostnames ?? [os.hostname()]);
    writePrivate(certFile, cert);
  }
  return {
    key,
    cert,
    fingerprint: spkiFingerprint(cert),
    notAfter: Date.parse(new crypto.X509Certificate(cert).validTo),
  };
}

function matchesKey(certPem: string, keyPem: string): boolean {
  return new crypto.X509Certificate(certPem).checkPrivateKey(crypto.createPrivateKey(keyPem));
}

async function issue(keyPem: string, now: number, hostnames: readonly string[]): Promise<string> {
  const subtle = crypto.webcrypto.subtle;
  const privateDer = crypto.createPrivateKey(keyPem).export({ type: "pkcs8", format: "der" });
  const publicDer = crypto.createPublicKey(keyPem).export({ type: "spki", format: "der" });
  const keys = {
    privateKey: await subtle.importKey("pkcs8", privateDer, ALGORITHM, false, ["sign"]),
    publicKey: await subtle.importKey("spki", publicDer, ALGORITHM, true, ["verify"]),
  } as Parameters<Generate>[0]["keys"];
  const names = [...new Set(["localhost", ...hostnames])];
  const certificate = await x509.X509CertificateGenerator.createSelfSigned(
    {
      serialNumber: crypto
        .randomBytes(16)
        .toString("hex")
        .replace(/^[89a-f]/, "1"),
      name: "CN=SelfHost Helper",
      notBefore: new Date(now - 60_000),
      notAfter: new Date(now + VALID_DAYS * 86_400_000),
      keys,
      signingAlgorithm: { name: "ECDSA", hash: "SHA-256" },
      extensions: [
        new x509.BasicConstraintsExtension(false, undefined, true),
        new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
        new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
        new x509.SubjectAlternativeNameExtension([
          ...names.map((value) => ({ type: "dns" as const, value })),
          { type: "ip" as const, value: "127.0.0.1" },
        ]),
      ],
    },
    crypto.webcrypto as unknown as Parameters<Generate>[1],
  );
  return certificate.toString("pem");
}

function writePrivate(file: string, contents: string): void {
  fs.writeFileSync(file, contents, { mode: 0o600 });
}
