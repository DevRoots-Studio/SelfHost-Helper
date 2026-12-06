import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { pollMinutes, verifyWebhook, WEBHOOK_ACTIVE_MS } from "./webhook.js";

const secret = "s3cret-value";
const body = Buffer.from(JSON.stringify({ ref: "refs/heads/main" }));
const hmac = (key = secret, data = body) =>
  crypto.createHmac("sha256", key).update(data).digest("hex");

describe("verifyWebhook", () => {
  it("accepts GitHub pushes and pings with the right signature", () => {
    expect(
      verifyWebhook(
        { "x-github-event": "push", "x-hub-signature-256": `sha256=${hmac()}` },
        body,
        secret,
      ),
    ).toEqual({ kind: "push", provider: "github" });
    expect(
      verifyWebhook(
        { "x-github-event": "ping", "x-hub-signature-256": `sha256=${hmac()}` },
        body,
        secret,
      ),
    ).toEqual({ kind: "ping", provider: "github" });
    expect(
      verifyWebhook(
        { "x-github-event": "star", "x-hub-signature-256": `sha256=${hmac()}` },
        body,
        secret,
      ),
    ).toEqual({ kind: "ignored", provider: "github", event: "star" });
  });

  it("refuses a wrong, missing or other-body signature", () => {
    expect(verifyWebhook({ "x-github-event": "push" }, body, secret).kind).toBe("unauthorized");
    expect(
      verifyWebhook({ "x-hub-signature-256": `sha256=${hmac("other")}` }, body, secret).kind,
    ).toBe("unauthorized");
    expect(
      verifyWebhook(
        { "x-hub-signature-256": `sha256=${hmac()}` },
        Buffer.from('{"ref":"refs/heads/evil"}'),
        secret,
      ).kind,
    ).toBe("unauthorized");
    expect(verifyWebhook({ "x-hub-signature-256": "sha256=short" }, body, secret).kind).toBe(
      "unauthorized",
    );
  });

  it("accepts Gitea and Forgejo signatures", () => {
    expect(
      verifyWebhook({ "x-gitea-event": "push", "x-gitea-signature": hmac() }, body, secret),
    ).toEqual({
      kind: "push",
      provider: "gitea",
    });
    expect(
      verifyWebhook({ "x-forgejo-event": "push", "x-forgejo-signature": hmac() }, body, secret)
        .kind,
    ).toBe("push");
    expect(
      verifyWebhook({ "x-gitea-event": "push", "x-gitea-signature": hmac("x") }, body, secret).kind,
    ).toBe("unauthorized");
  });

  it("accepts GitLab's secret token, compared in full", () => {
    expect(
      verifyWebhook({ "x-gitlab-event": "Push Hook", "x-gitlab-token": secret }, body, secret),
    ).toEqual({
      kind: "push",
      provider: "gitlab",
    });
    expect(
      verifyWebhook({ "x-gitlab-event": "Push Hook", "x-gitlab-token": "s3cret" }, body, secret)
        .kind,
    ).toBe("unauthorized");
    expect(
      verifyWebhook({ "x-gitlab-event": "Issue Hook", "x-gitlab-token": secret }, body, secret)
        .kind,
    ).toBe("ignored");
  });

  it("accepts Bitbucket pushes", () => {
    expect(
      verifyWebhook(
        { "x-event-key": "repo:push", "x-hub-signature": `sha256=${hmac()}` },
        body,
        secret,
      ),
    ).toEqual({ kind: "push", provider: "bitbucket" });
  });
});

describe("pollMinutes", () => {
  it("polls at least hourly while a webhook has delivered this week", () => {
    const now = 10 * WEBHOOK_ACTIVE_MS;
    expect(pollMinutes(5, null, now)).toBe(5);
    expect(pollMinutes(5, now - 60_000, now)).toBe(60);
    expect(pollMinutes(120, now - 60_000, now)).toBe(120);
    expect(pollMinutes(5, now - WEBHOOK_ACTIVE_MS - 1, now)).toBe(5);
  });
});
