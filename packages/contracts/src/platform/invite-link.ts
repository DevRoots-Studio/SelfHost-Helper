/**
 * Invite links (ADR-0008, ADR-0010): everything a new member's client needs to join a remote
 * daemon safely, in one string to send them — the code, where to connect, and the key to pin, so
 * the very first connection is already verified.
 *
 * `selfhost://join?code=ABCD-EFGH&address=box.example.com:7443&fingerprint=SHA256:…`
 */
export interface InviteLink {
  code: string;
  /** `host:port` (IPv6 in brackets). */
  address: string;
  /** `SHA256:` + base64 of the daemon's public key. */
  fingerprint: string;
}

const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}=$/;
const ADDRESS = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/;

export function formatInviteLink(link: InviteLink): string {
  const params = new URLSearchParams({
    code: link.code,
    address: link.address,
    fingerprint: link.fingerprint,
  });
  return `selfhost://join?${params.toString()}`;
}

/** The invite in a pasted link, or undefined when it isn't a valid one. */
export function parseInviteLink(text: string): InviteLink | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("selfhost://join?")) return undefined;
  const params = new URLSearchParams(trimmed.slice("selfhost://join?".length));
  const code = params.get("code")?.trim();
  const address = params.get("address")?.trim();
  const fingerprint = params.get("fingerprint")?.trim();
  if (!code || !address || !fingerprint) return undefined;
  const port = Number(ADDRESS.exec(address)?.[2]);
  if (!port || port > 65535 || !FINGERPRINT.test(fingerprint)) return undefined;
  return { code, address, fingerprint };
}

/** `https://` URL for an invite's address. */
export function inviteLinkUrl(link: Pick<InviteLink, "address">): string {
  return `https://${link.address}`;
}
