// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Button } from "@/components/ui/button";
import { FeedbackProvider, useFeedback } from "@/components/ui/feedback";

function Harness({ onConfirm }: { onConfirm: () => Promise<{ error?: string } | void> }) {
  const feedback = useFeedback();
  return (
    <>
      <Button
        onClick={() =>
          feedback.confirm({
            title: "Remove it?",
            description: "It goes away.",
            confirmLabel: "Remove",
            tone: "danger",
            successMessage: "Removed.",
            errorMessage: "Not removed.",
            onConfirm,
          })
        }
      >
        Open
      </Button>
      <Button onClick={() => feedback.success("Saved.")}>Toast</Button>
    </>
  );
}

const setup = (onConfirm: () => Promise<{ error?: string } | void>) =>
  render(
    <FeedbackProvider>
      <Harness onConfirm={onConfirm} />
    </FeedbackProvider>,
  );

describe("Button loading", () => {
  it("disables and marks busy", () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });
});

describe("feedback", () => {
  it("cancel does not run the action", async () => {
    const onConfirm = vi.fn(async () => {});
    setup(onConfirm);
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Remove it?")).toBeNull());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("confirm runs once, then shows a success toast", async () => {
    const onConfirm = vi.fn(async () => {});
    setup(onConfirm);
    fireEvent.click(screen.getByText("Open"));
    const confirm = await screen.findByRole("button", { name: "Remove" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(await screen.findByText("Removed.")).toBeInTheDocument();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("a failed action shows an error dialog, never success", async () => {
    setup(async () => ({ error: "db exploded" }));
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Not removed.")).toBeInTheDocument();
    expect(screen.queryByText("Removed.")).toBeNull();
    expect(screen.queryByText(/db exploded/)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("a thrown action also shows the error dialog", async () => {
    setup(async () => {
      throw new Error("boom");
    });
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Not removed.")).toBeInTheDocument();
  });

  it("toast is announced politely and can be dismissed", async () => {
    setup(async () => {});
    fireEvent.click(screen.getByText("Toast"));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Saved.")).toBeNull();
  });

  it("toasts stack and each disappears on its own after a few seconds", async () => {
    vi.useFakeTimers();
    try {
      setup(async () => {});
      fireEvent.click(screen.getByText("Toast"));
      fireEvent.click(screen.getByText("Toast"));
      expect(screen.getAllByRole("status")).toHaveLength(2);
      await act(async () => {
        vi.advanceTimersByTime(4600);
      });
      expect(screen.queryAllByRole("status")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Escape closes an idle confirm dialog without running the action", async () => {
    const onConfirm = vi.fn(async () => {});
    setup(onConfirm);
    fireEvent.click(screen.getByText("Open"));
    await screen.findByRole("alertdialog");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("Cancel is disabled and the dialog stays open while the action runs", async () => {
    let finish!: () => void;
    setup(() => new Promise<void>((r) => { finish = r; }));
    fireEvent.click(screen.getByText("Open"));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove" })).toHaveAttribute("aria-busy", "true");
    await act(async () => finish());
    expect(await screen.findByText("Removed.")).toBeInTheDocument();
  });
});
