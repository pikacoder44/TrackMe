// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WalkthroughVideo } from "@/components/landing/walkthrough-video";

afterEach(cleanup);

describe("walkthrough video", () => {
  it.each(["", "https://youtu.be/abcDEF123_-"])("shows the placeholder and no iframe for %j", (videoId) => {
    const { container } = render(<WalkthroughVideo videoId={videoId} />);
    expect(screen.getByRole("region", { name: "See TrackMe in Action." })).toBeInTheDocument();
    expect(screen.getByText("Product walkthrough coming soon")).toBeInTheDocument();
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("embeds a configured ID from youtube-nocookie.com", () => {
    render(<WalkthroughVideo videoId="abcDEF123_-" />);
    expect(screen.getByTitle("TrackMe product walkthrough video")).toHaveAttribute(
      "src",
      "https://www.youtube-nocookie.com/embed/abcDEF123_-",
    );
    expect(screen.queryByText("Product walkthrough coming soon")).toBeNull();
  });

  it("embeds the published walkthrough by default", () => {
    render(<WalkthroughVideo />);
    expect(screen.getByTitle("TrackMe product walkthrough video")).toHaveAttribute(
      "src",
      "https://www.youtube-nocookie.com/embed/CtUvB5SRP-U",
    );
  });
});
