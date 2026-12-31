import { formatInviteLink, type InviteLink } from "@selfhost/contracts";

const DOWNLOAD_URL = "https://github.com/DevRoots-Studio/SelfHost-Helper/releases/latest";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Escape a string for safe embedding inside a single-quoted/double-quoted JSON script literal. */
function escapeScriptJson(value: string): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");
}

/**
 * Security headers for the public invite handoff page (ADR-0060).
 * Invite codes are one-time credentials: never cache, never index, never leak referrers.
 */
export const JOIN_PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
} as const;

export function renderJoinPage(input: { workspaceName: string; invite: InviteLink }): string {
  const protoLink = formatInviteLink(input.invite);
  const cliCommand = `selfhost join "${protoLink}" --name "Your Name"`;
  const transportLabel = input.invite.fingerprint
    ? "Pinned TLS certificate"
    : "Encrypted via Cloudflare Tunnel";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>Join ${escapeHtml(input.workspaceName)} — SelfHost Helper</title>
  <style>
    :root { color-scheme: dark light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0b0d12;
      color: #eef1f6;
      line-height: 1.5;
    }
    .card {
      width: 100%;
      max-width: 520px;
      background: #131720;
      border: 1px solid #252c3b;
      border-radius: 16px;
      padding: 28px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35);
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(56, 189, 248, 0.12);
      color: #7dd3fc;
      border: 1px solid rgba(56, 189, 248, 0.28);
      margin-bottom: 14px;
    }
    h1 { margin: 0 0 8px; font-size: 22px; line-height: 1.25; }
    p { margin: 0 0 18px; color: #a1abbe; font-size: 14px; }
    .primary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      padding: 12px 16px;
      border-radius: 10px;
      background: #3b82f6;
      color: #ffffff;
      font-weight: 600;
      font-size: 15px;
      text-decoration: none;
      margin-bottom: 16px;
    }
    .primary:hover { background: #2563eb; }
    .section { margin-top: 16px; padding-top: 16px; border-top: 1px solid #222938; }
    .label { font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 6px; display: block; }
    .row { display: flex; gap: 8px; align-items: center; }
    code {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      padding: 8px 10px;
      border-radius: 8px;
      background: #0b0e15;
      border: 1px solid #252c3b;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      color: #e2e8f0;
    }
    button {
      padding: 8px 12px;
      border-radius: 8px;
      border: 1px solid #334155;
      background: #1e2433;
      color: #e2e8f0;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    button:hover { background: #273044; }
    .meta { font-size: 12px; color: #8b95aa; margin-top: 14px; }
    .meta a { color: #7dd3fc; text-decoration: none; }
    .meta a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">${escapeHtml(transportLabel)}</span>
    <h1>Join ${escapeHtml(input.workspaceName)}</h1>
    <p>You were invited to a SelfHost Helper workspace hosted at <strong>${escapeHtml(input.invite.address)}</strong>. Open the link in the app on this phone or computer, or join from the CLI.</p>

    <a class="primary" href="${escapeHtml(protoLink)}">Open in SelfHost Helper</a>

    <div class="section">
      <span class="label">App invite link</span>
      <div class="row">
        <code title="${escapeHtml(protoLink)}">${escapeHtml(protoLink)}</code>
        <button type="button" id="copy-link">Copy</button>
      </div>
    </div>

    <div class="section">
      <span class="label">Join from the CLI</span>
      <div class="row">
        <code title="${escapeHtml(cliCommand)}">${escapeHtml(cliCommand)}</code>
        <button type="button" id="copy-cli">Copy</button>
      </div>
    </div>

    <p class="meta">
      Don&apos;t have SelfHost Helper yet?
      <a href="${DOWNLOAD_URL}" target="_blank" rel="noreferrer">Download the latest release</a>.
      This invite works once and stays private between you and the workspace engine.
    </p>
  </main>
  <script>
    (function () {
      var proto = ${escapeScriptJson(protoLink)};
      var cli = ${escapeScriptJson(cliCommand)};
      function wire(id, value) {
        var btn = document.getElementById(id);
        if (!btn) return;
        btn.addEventListener("click", function () {
          if (!navigator.clipboard) return;
          navigator.clipboard.writeText(value).then(function () {
            btn.textContent = "Copied";
            setTimeout(function () { btn.textContent = "Copy"; }, 1500);
          });
        });
      }
      wire("copy-link", proto);
      wire("copy-cli", cli);
    })();
  </script>
</body>
</html>`;
}

/** `elsewhere`: a whole link, but for an engine other than the one serving the page. */
export function renderInvalidJoinPage(why: "incomplete" | "elsewhere" = "incomplete"): string {
  const [title, text] =
    why === "elsewhere"
      ? [
          "This invite isn't for this workspace",
          "Its address leads somewhere else, or the workspace has moved since. Ask the person who invited you for a new link.",
        ]
      : [
          "This invite link is incomplete",
          "Ask the workspace owner or administrator to copy the full invite link and send it again.",
        ];
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>Invalid invite link — SelfHost Helper</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0b0d12;
      color: #eef1f6;
    }
    .card {
      max-width: 460px;
      background: #131720;
      border: 1px solid #252c3b;
      border-radius: 16px;
      padding: 28px;
    }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0; color: #a1abbe; font-size: 14px; line-height: 1.5; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(text)}</p>
  </main>
</body>
</html>`;
}
