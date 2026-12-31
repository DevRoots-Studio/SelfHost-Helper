import { describe, expect, it } from "vitest";
import { renderInvalidJoinPage, renderJoinPage } from "./join-page.js";

describe("invite handoff page", () => {
  it("renders the selfhost:// link, CLI command, and escapes workspace names", () => {
    const html = renderJoinPage({
      workspaceName: 'Team <script>alert("x")</script>',
      invite: { code: "ABCD-EFGH-IJKL", address: "api.shh.example.com" },
    });
    expect(html).toContain("Team &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).not.toContain('<script>alert("x")</script>');
    expect(html).toContain(
      'href="selfhost://join?code=ABCD-EFGH-IJKL&amp;address=api.shh.example.com"',
    );
    expect(html).toContain("selfhost join");
    expect(html).toContain("Encrypted via Cloudflare Tunnel");
  });

  it("renders a clean invalid invite page", () => {
    expect(renderInvalidJoinPage()).toContain("This invite link is incomplete");
    expect(renderInvalidJoinPage("elsewhere")).toContain("isn&#39;t for this workspace");
  });
});
