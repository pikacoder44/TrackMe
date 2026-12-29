// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOAD_TIMEOUT_MS, WalkthroughVideo } from "@/components/landing/walkthrough-video";
import { WALKTHROUGH_VIDEO_ID } from "@/lib/walkthrough-video";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const playButton = () => screen.getByRole("button", { name: "Play video: TrackMe product walkthrough" });
const iframes = () => document.querySelectorAll("iframe");
const thumbnail = () => decodeURIComponent(document.querySelector("img")?.getAttribute("src") ?? "");

describe("walkthrough video", () => {
  it.each(["", "https://youtu.be/abcDEF123_-"])("shows the placeholder and no iframe for %j", (videoId) => {
    const { container } = render(<WalkthroughVideo videoId={videoId} />);
    expect(screen.getByRole("region", { name: "See TrackMe in Action." })).toBeInTheDocument();
    expect(screen.getByText("Product walkthrough coming soon")).toBeInTheDocument();
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("shows the thumbnail and play button, and no iframe, before Play", () => {
    render(<WalkthroughVideo />);
    expect(playButton()).toBeInTheDocument();
    expect(thumbnail()).toContain("/walkthrough/CtUvB5SRP-U.jpg");
    expect(thumbnail()).not.toMatch(/ytimg|youtube/);
    expect(iframes()).toHaveLength(0);
  });

  it("has a local thumbnail file for the published video", () => {
    expect(existsSync(`public/walkthrough/${WALKTHROUGH_VIDEO_ID}.jpg`)).toBe(true);
  });

  it("keeps the play button if the thumbnail fails", () => {
    render(<WalkthroughVideo />);
    fireEvent.error(document.querySelector("img")!);
    expect(document.querySelector("img")).toBeNull();
    expect(playButton()).toBeInTheDocument();
  });

  it("creates one iframe on Play and shows the loader until it loads", () => {
    render(<WalkthroughVideo />);
    const button = playButton();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(iframes()).toHaveLength(1);
    expect(screen.getByTitle("TrackMe product walkthrough video")).toHaveAttribute(
      "src",
      "https://www.youtube-nocookie.com/embed/CtUvB5SRP-U?autoplay=1",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading video...");
    // Reduced motion: the spinner stops; the text still says what is happening.
    expect(screen.getByRole("status").querySelector("svg")).toHaveClass("motion-reduce:animate-none");
    fireEvent.load(iframes()[0]);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("is a focusable native button and keeps focus on the player after Play", () => {
    render(<WalkthroughVideo />);
    const button = playButton();
    // A native button gives Enter and Space activation; jsdom does not simulate them.
    expect(button.tagName).toBe("BUTTON");
    const player = button.parentElement!;
    button.focus();
    fireEvent.click(button);
    expect(player).toHaveFocus();
  });

  it("offers a retry after the timeout, and accepts a late load", () => {
    vi.useFakeTimers();
    render(<WalkthroughVideo />);
    fireEvent.click(playButton());
    const first = iframes()[0];
    act(() => vi.advanceTimersByTime(LOAD_TIMEOUT_MS));
    expect(screen.queryByText("Loading video...")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("taking longer than expected");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(iframes()).toHaveLength(1);
    expect(iframes()[0]).not.toBe(first);
    expect(screen.getByRole("status")).toHaveTextContent("Loading video...");

    act(() => vi.advanceTimersByTime(LOAD_TIMEOUT_MS));
    fireEvent.load(iframes()[0]);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("does not create an iframe while offline, and retries once back online", () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(<WalkthroughVideo />);
    fireEvent.click(playButton());
    expect(iframes()).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("You appear to be offline.");
    online.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(iframes()).toHaveLength(1);
  });
});
