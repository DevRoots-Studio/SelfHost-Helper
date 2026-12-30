/**
 * Invite links (ADR-0008, ADR-0010, ADR-0060): everything a new member's client needs to join a
 * remote daemon safely, in one string to send them.
 *
 * Two transport modes:
 * - **Tunnel (CA-verified HTTPS, ADR-0060):** `selfhost://join?code=…&address=api.example.com`
 *   and clickable web handoff `https://join.example.com/join?code=…&address=api.example.com`.
 * - **Direct (self-signed pinned TLS, ADR-0010):**
 *   `selfhost://join?code=…&address=box.local:7443&fingerprint=SHA256:…`.
 */
export interface InviteLink {
  code: string;
  /** `host:port` (direct pinned TLS, IPv6 in brackets) or public HTTPS hostname (tunnel). */
  address: string;
  /** `SHA256:` + base64 of the daemon's public key. Present for pinned TLS; omitted for CA-verified tunnels. */
  fingerprint?: string;
}

const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}=$/;
const PINNED_ADDRESS = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/;
const FQDN_ADDRESS =
  /^(?=.{1,253}(?::\d{1,5})?$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}(?::(\d{1,5}))?$/;

function validPort(portText: string | undefined): boolean {
  if (portText === undefined) return true;
  const port = Number(portText);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function formatInviteLink(link: InviteLink): string {
  const params = new URLSearchParams({
    code: link.code,
    address: link.address,
  });
  if (link.fingerprint) params.set("fingerprint", link.fingerprint);
  return `selfhost://join?${params.toString()}`;
}

/**
 * Clickable HTTPS invite URL hosted on the engine's `join` subdomain (or quick tunnel URL).
 * Works in chat apps and email, opens `selfhost://join?…`, and offers CLI & download instructions.
 */
export function formatWebInviteLink(joinOrigin: string, link: InviteLink): string {
  const origin = joinOrigin.trim().replace(/\/+$/, "");
  const base = origin.startsWith("https://") ? origin : `https://${origin}`;
  const params = new URLSearchParams({
    code: link.code,
    address: link.address,
  });
  if (link.fingerprint) params.set("fingerprint", link.fingerprint);
  return `${base}/join?${params.toString()}`;
}

/** Extract query params from either `selfhost://join?…` or `https://<host>/join?…`. */
function extractJoinParams(trimmed: string): URLSearchParams | undefined {
  const protoNormalized = trimmed.replace(/^selfhost:\/\/join\/\?/i, "selfhost://join?");
  if (/^selfhost:\/\/join\?/i.test(protoNormalized)) {
    return new URLSearchParams(protoNormalized.slice("selfhost://join?".length));
  }
  if (/^https:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const pathname = url.pathname.replace(/\/+$/, "");
      if (pathname !== "/join" && pathname !== "") return undefined;
      if (!url.search) return undefined;
      return url.searchParams;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** The invite in a pasted or clicked link (`selfhost://join?…` or `https://…/join?…`), or undefined. */
export function parseInviteLink(text: string): InviteLink | undefined {
  const trimmed = text.trim();
  const params = extractJoinParams(trimmed);
  if (!params) return undefined;
  const code = params.get("code")?.trim();
  const address = params.get("address")?.trim();
  const fingerprint = params.get("fingerprint")?.trim() || undefined;
  if (!code || !address) return undefined;

  if (fingerprint !== undefined) {
    if (!FINGERPRINT.test(fingerprint)) return undefined;
    const match = PINNED_ADDRESS.exec(address);
    if (!match || !validPort(match[2])) return undefined;
    return { code, address, fingerprint };
  }

  // Without a pinned key, require a real public FQDN (standard CA-verified HTTPS, ADR-0060).
  const fqdn = FQDN_ADDRESS.exec(address);
  if (!fqdn || !validPort(fqdn[1])) return undefined;
  return { code, address: address.toLowerCase() };
}

/** `https://` URL for an invite's address. */
export function inviteLinkUrl(link: Pick<InviteLink, "address">): string {
  return `https://${link.address}`;
}
