import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadOrCreateTlsIdentity, spkiFingerprint } from "./certificate.js";

describe("TLS identity", () => {
  const dirs: string[] = [];
  const tmp = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-tls-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it("creates a self-signed server certificate and reuses it", async () => {
    const dir = tmp();
    const first = await loadOrCreateTlsIdentity(dir, { hostnames: ["box"] });
    const cert = new crypto.X509Certificate(first.cert);
    expect(cert.subjectAltName).toContain("DNS:box");
    expect(cert.subjectAltName).toContain("IP Address:127.0.0.1");
    expect(cert.checkPrivateKey(crypto.createPrivateKey(first.key))).toBe(true);
    expect(first.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}=$/);
    expect(first.fingerprint).toBe(spkiFingerprint(first.cert));
    const again = await loadOrCreateTlsIdentity(dir, { hostnames: ["box"] });
    expect(again.cert).toBe(first.cert);
  });

  it("renews an expiring certificate with the same key, so the pin holds", async () => {
    const dir = tmp();
    const first = await loadOrCreateTlsIdentity(dir);
    const later = first.notAfter - 10 * 86_400_000; // inside the renewal window
    const renewed = await loadOrCreateTlsIdentity(dir, { now: () => later });
    expect(renewed.cert).not.toBe(first.cert);
    expect(renewed.notAfter).toBeGreaterThan(first.notAfter);
    expect(renewed.fingerprint).toBe(first.fingerprint);
  });
});
