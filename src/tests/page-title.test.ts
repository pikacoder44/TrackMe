import { describe, expect, it } from "vitest";
import { scrubTitle } from "@/lib/page-title";
import engine from "../../extension/sync-engine.js";

// The server and the extension hold the same rule; both run these cases.
const rules = { server: scrubTitle, extension: (engine as unknown as { scrubTitle: (t: string) => string }).scrubTitle };

describe.each(Object.entries(rules))("page addresses in titles (%s)", (_name, scrub) => {
  it.each([
    // Chrome's title for a page without one.
    ["example.com/reset?token=abc123", "example.com"],
    ["docs.example.co.uk/a/b#secret", "docs.example.co.uk"],
    ["example.com:8443/admin", "example.com"],
    ["localhost:3000/invite/SECRET", "localhost"],
    ["10.0.0.5/private", "10.0.0.5"],
    ["https://user:pw@example.com/x?y=1", "example.com"],
    ["Error at https://example.com/a?key=1 today", "Error at example.com today"],
    ["file:///home/ann/salary.pdf", "Local file"],
    ["data:text/html,<b>secret</b>", "Web page"],
    // Ordinary titles stay as they are.
    ["Inbox (3) - ann@example.com - Gmail", "Inbox (3) - ann@example.com - Gmail"],
    ["Node.js/TypeScript guide - Docs", "Node.js/TypeScript guide - Docs"],
    ["github.com", "github.com"],
    ["owner/repo: A tool", "owner/repo: A tool"],
    ["TCP/IP", "TCP/IP"],
  ])("%s", (title, shown) => {
    expect(scrub(title)).toBe(shown);
  });
});
