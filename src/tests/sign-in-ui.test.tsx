// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ login: vi.fn(), register: vi.fn(), logout: vi.fn() }));
vi.mock("@/app/auth/actions", () => actions);
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/dashboard/theme-toggle", () => ({ ThemeToggle: () => null }));

import { getRedirectError } from "next/dist/client/components/redirect";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import LoginPage from "@/app/login/page";
import RegisterPage from "@/app/register/page";
import { SupabaseHealthBanner } from "@/components/supabase-health-banner";

/** Stands in for the router's own boundary, which receives the redirect in the app. */
class RedirectCatcher extends Component<{ children: ReactNode }, { digest?: string }> {
  state: { digest?: string } = {};
  static getDerivedStateFromError(e: { digest?: string }) {
    return { digest: e.digest };
  }
  render() {
    return this.state.digest ? <p>went to {this.state.digest}</p> : this.props.children;
  }
}

const pages = [
  { name: "login", Page: LoginPage, action: actions.login, idle: /^sign in$/i, busy: "Signing in...", to: "/member" },
  { name: "register", Page: RegisterPage, action: actions.register, idle: /^create account$/i, busy: "Creating account...", to: "/pending" },
];
const settle = () => act(async () => { await Promise.resolve(); });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(pages)("$name form", ({ Page, action, idle, busy, to }) => {
  const submit = () => {
    const button = screen.getByRole("button", { name: idle });
    fireEvent.submit(button.closest("form")!);
  };

  it("hands a successful redirect to the router and never shows an error", async () => {
    let fail!: (e: unknown) => void;
    action.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    render(<RedirectCatcher><Page /></RedirectCatcher>);
    submit();
    await settle();
    expect(screen.getByRole("button", { name: busy })).toBeDisabled();
    expect(screen.queryByRole("alert")).toBeNull();

    // What the Next.js client does with a Server Action that redirects.
    await act(async () => fail(getRedirectError(to, "push" as never)));
    expect(screen.queryByText(/could not reach the server/i)).toBeNull();
    expect(screen.getByText(new RegExp(`went to NEXT_REDIRECT;push;${to}`))).toBeInTheDocument();
  });

  it("still reports a real network failure, and lets the person try again", async () => {
    action.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<Page />);
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not reach the server/i);
    // The message shows a moment before React ends the pending state.
    expect(await screen.findByRole("button", { name: idle })).toBeEnabled();
  });

  it.each([
    ["a server failure", new Error("An unexpected response was received from the server."), /went wrong on our side/i],
    ["a tab from before an update", new UnrecognizedActionError("gone"), /reload the page/i],
  ])("does not blame the connection for %s", async (_, failure, text) => {
    action.mockRejectedValue(failure);
    render(<Page />);
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(screen.queryByText(/check your connection/i)).toBeNull();
    expect(await screen.findByRole("button", { name: idle })).toBeEnabled();
  });

  it("sends one request however often it is submitted, and shows the answer", async () => {
    let answer!: (r: unknown) => void;
    action.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(<Page />);
    const form = screen.getByRole("button", { name: idle }).closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await settle();
    fireEvent.submit(form);
    expect(action).toHaveBeenCalledTimes(1);
    await act(async () => answer({ error: "Refused", safe: true }));
    expect(screen.getByRole("alert")).toHaveTextContent("Refused");
    expect(screen.getByRole("button", { name: idle })).toBeEnabled();
  });
});

describe("service banner", () => {
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it("stays quiet after one failed check, shows after two, and clears on recovery", async () => {
    vi.useFakeTimers();
    let ok = false;
    const text = vi.fn(async () => "");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok, text })));
    render(<SupabaseHealthBanner />);
    await tick(0);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(text).toHaveBeenCalled(); // unread answers hold their connection open
    await tick(5_000);
    expect(screen.getByRole("alert")).toHaveTextContent(/temporarily unavailable/i);
    ok = true;
    await tick(5_000);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
