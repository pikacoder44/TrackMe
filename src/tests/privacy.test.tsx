// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string }, inserts: 0 }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: h.user } }),
      getClaims: async () => ({ data: { claims: { amr: [{ method: "password" }] } }, error: null }),
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      delete: () => ({ eq: () => ({ is: async () => ({}) }) }),
      insert: async () => (h.inserts++, { error: null }),
    }),
  }),
}));
vi.mock("@/lib/auth-rbac", () => ({
  resolveUserSystemRole: async () => ({ role: "member", approvalStatus: "approved", isPendingSignup: false }),
}));
vi.mock("@/app/extension/authorize/actions", () => ({ decideExtensionConnection: "/decide" }));
vi.mock("@/components/ui/feedback", () => ({ useFeedback: () => ({ success: vi.fn(), error: vi.fn() }) }));

import { POST } from "@/app/api/v1/extension/pair/route";
import AuthorizePage from "@/app/extension/authorize/page";
import ExtensionPage from "@/app/extension/page";
import InstallPage from "@/app/install/page";
import HomePage from "@/app/page";
import PrivacyPage from "@/app/privacy/page";
import { ExtensionConnect } from "@/components/dashboard/extension-connect";
import { DISCLOSURE } from "@/components/install/activity-disclosure";
import { challengeFromVerifier, trustedRedirectOrigins } from "@/lib/extension-oauth";

const lines = Object.values(DISCLOSURE).flat();
const pageText = (html: string) => new DOMParser().parseFromString(html, "text/html").body.textContent!;

beforeEach(() => {
  h.user = null;
  h.inserts = 0;
});

describe("privacy policy", () => {
  it("is linked from the landing, extension and install pages for signed-out visitors", async () => {
    for (const page of [await HomePage(), await ExtensionPage(), await InstallPage({})]) {
      expect(renderToStaticMarkup(page)).toContain('href="/privacy"');
    }
  });

  it("covers every required topic and the facts people must not miss", () => {
    const text = pageText(renderToStaticMarkup(<PrivacyPage />));
    for (const title of [
      "What the browser extension records", "Why it is used", "How it is processed", "Who can see it", "Sharing",
      "How long it is kept", "Security", "Your choices and deletion requests", "Contact",
    ]) expect(text).toContain(title);
    expect(text).toContain("The title of the page or window");
    expect(text).toContain("Approved managers of your team can see");
    expect(text).toContain("productivity percentage for each person");
    expect(text).toContain("not deleted automatically");
    // Proven against the database in db/privacy.db.test.ts.
    expect(text).toMatch(/Not deleted with an account:.*Attendance log entries.*We cannot delete these/);
    expect(text).toContain("They cannot open daily reports");
    expect(text).toContain("never sent under another account");
    expect(text).toContain("youtube-nocookie.com");
    expect(text).toContain("The player loads only if you choose to play the video");
    expect(text).toContain("TrackMe does not contact YouTube or Google for the video, from your browser or from our server");
    expect(text).toContain("The player can also store data in your browser");
    expect(text).not.toContain("soon after you open the homepage");
  });
});

describe("disclosure before connecting on the website", () => {
  it("browser sign-in: the consent page shows it above the Agree button", async () => {
    h.user = { id: "u1", email: "u1@x.io" };
    const html = renderToStaticMarkup(
      await AuthorizePage({
        searchParams: Promise.resolve({
          response_type: "code",
          code_challenge_method: "S256",
          code_challenge: challengeFromVerifier("v".repeat(50)),
          redirect_uri: `${trustedRedirectOrigins("")[0]}/trackme`,
          state: "state-1234567890",
        }),
      }),
    );
    const text = pageText(html);
    for (const line of lines) expect(text).toContain(line);
    expect(text.indexOf(DISCLOSURE.access)).toBeLessThan(text.indexOf("Agree and connect"));
    expect(html).toContain('href="/privacy"');
  });

  it("code: the panel shows it, and asking for a code sends the agreement", async () => {
    const fetchMock = vi.fn(async () => Response.json({ code: "ABCD2345" }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ExtensionConnect />);
    for (const line of lines) expect(screen.getByText(line)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Agree and get code" }));
    await waitFor(() => expect(screen.getByText("ABCD-2345")).toBeTruthy());
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ agreed: true });
    vi.unstubAllGlobals();
  });

  it("code: the server gives none without the agreement", async () => {
    h.user = { id: "u1", email: "u1@x.io" };
    const ask = (body?: string) => POST(new Request("http://t/api", { method: "POST", headers: { origin: "http://t", host: "t" }, body }));
    for (const body of [undefined, "null", "{}", '{"agreed":"true"}']) expect((await ask(body)).status).toBe(400);
    expect(h.inserts).toBe(0);
    expect((await ask('{"agreed":true}')).status).toBe(200);
    expect(h.inserts).toBe(1);
  });
});
