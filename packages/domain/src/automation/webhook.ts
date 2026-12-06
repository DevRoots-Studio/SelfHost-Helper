import crypto from "node:crypto";

/** What a webhook delivery turned out to be. */
export type WebhookVerdict =
  /** A push from the repository: look at the remote now. */
  | { kind: "push"; provider: WebhookProvider }
  /** The provider testing the hook (GitHub's "ping"): signed correctly, nothing to do. */
  | { kind: "ping"; provider: WebhookProvider }
  /** Signed correctly, but not a push (issues, stars…): nothing to do. */
  | { kind: "ignored"; provider: WebhookProvider; event: string }
  /** No valid signature or token: refused. */
  | { kind: "unauthorized" };

export type WebhookProvider = "github" | "gitea" | "gitlab" | "bitbucket";

/** While a webhook has delivered within this long, polling slows down (ADR-0034). */
export const WEBHOOK_ACTIVE_MS = 7 * 24 * 3600_000;
/** How often a service with an active webhook is still polled, as a safety net. */
export const WEBHOOK_SAFETY_POLL_MINUTES = 60;

const sha256 = (secret: string, body: Buffer) =>
  crypto.createHmac("sha256", secret).update(body).digest("hex");

/** Compare in constant time; different lengths are simply unequal. */
function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Check a webhook delivery against the service's secret and say what it is. Headers are
 * lower-cased names. Supports GitHub (and anything sending its headers), Gitea and Forgejo
 * (HMAC), GitLab (a secret token) and Bitbucket (HMAC).
 */
export function verifyWebhook(
  headers: Readonly<Record<string, string | undefined>>,
  body: Buffer,
  secret: string,
): WebhookVerdict {
  const header = (name: string) => headers[name]?.trim();
  const expected = sha256(secret, body);

  const gitlabEvent = header("x-gitlab-event");
  if (gitlabEvent !== undefined) {
    const token = header("x-gitlab-token");
    if (!token || !same(token, secret)) return { kind: "unauthorized" };
    return gitlabEvent === "Push Hook"
      ? { kind: "push", provider: "gitlab" }
      : { kind: "ignored", provider: "gitlab", event: gitlabEvent };
  }

  const giteaEvent = header("x-gitea-event") ?? header("x-forgejo-event");
  if (giteaEvent !== undefined) {
    const signature = header("x-gitea-signature") ?? header("x-forgejo-signature") ?? "";
    if (!same(signature.toLowerCase(), expected)) return { kind: "unauthorized" };
    return giteaEvent === "push"
      ? { kind: "push", provider: "gitea" }
      : { kind: "ignored", provider: "gitea", event: giteaEvent };
  }

  const bitbucketEvent = header("x-event-key");
  if (bitbucketEvent !== undefined) {
    const signature = header("x-hub-signature") ?? "";
    if (!same(signature.toLowerCase(), `sha256=${expected}`)) return { kind: "unauthorized" };
    return bitbucketEvent === "repo:push"
      ? { kind: "push", provider: "bitbucket" }
      : bitbucketEvent === "diagnostics:ping"
        ? { kind: "ping", provider: "bitbucket" }
        : { kind: "ignored", provider: "bitbucket", event: bitbucketEvent };
  }

  const signature = header("x-hub-signature-256") ?? "";
  if (!same(signature.toLowerCase(), `sha256=${expected}`)) return { kind: "unauthorized" };
  const event = header("x-github-event") ?? "push";
  if (event === "ping") return { kind: "ping", provider: "github" };
  return event === "push"
    ? { kind: "push", provider: "github" }
    : { kind: "ignored", provider: "github", event };
}

/** How often to poll: the service's interval, or at most hourly while its webhook works. */
export function pollMinutes(
  intervalMinutes: number,
  webhookLastAt: number | null,
  now: number,
): number {
  const active = webhookLastAt !== null && now - webhookLastAt < WEBHOOK_ACTIVE_MS;
  return active ? Math.max(intervalMinutes, WEBHOOK_SAFETY_POLL_MINUTES) : intervalMinutes;
}
