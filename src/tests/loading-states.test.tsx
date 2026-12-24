// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  approveManagerAction: vi.fn(),
  decideScheduleRequestAction: vi.fn(),
  respondToInvitation: vi.fn(),
  uploadDailyReportAction: vi.fn(),
  toggleManagerApprovalAction: vi.fn(),
  updateTeamCode: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("@/app/admin/actions", () => actions);
vi.mock("@/app/dashboard/actions", () => actions);
vi.mock("@/app/pending/actions", () => actions);
vi.mock("@/app/manager/settings/actions", () => actions);
vi.mock("@/components/dashboard/schedule-request-actions", () => actions);
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh }),
}));

import { AdminDashboardClient } from "@/app/admin/admin-dashboard-client";
import { TeamCodeForm } from "@/app/manager/settings/team-code-form";
import { DailyReportUploader } from "@/components/dashboard/daily-report-uploader";
import { ExportCsvButton } from "@/components/dashboard/export-csv-button";
import { InvitationList } from "@/components/dashboard/invitation-list";
import { ScheduleRequests } from "@/components/dashboard/schedule-requests";
import { FeedbackProvider } from "@/components/ui/feedback";

const show = (ui: ReactElement) => render(<FeedbackProvider>{ui}</FeedbackProvider>);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** An action whose answer the test decides. */
function held(action: ReturnType<typeof vi.fn>) {
  let resolve!: (v: unknown) => void;
  let reject!: (e: unknown) => void;
  action.mockReturnValue(new Promise((a, b) => { resolve = a; reject = b; }));
  return {
    answer: (v: unknown) => act(async () => resolve(v)),
    drop: () => act(async () => reject(new TypeError("Failed to fetch"))),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("pending actions", () => {
  const managers = ["Ann", "Bob"].map((fullName) => ({ id: fullName, fullName, username: fullName, email: `${fullName}@x.test`, createdAt: "" }));

  it("admin: only the pressed Approve shows progress, the others wait, and success ends it", async () => {
    const call = held(actions.approveManagerAction);
    show(<AdminDashboardClient teams={[]} candidateManagers={[]} pendingManagers={managers} />);
    const [ann, bob] = screen.getAllByRole("button", { name: "Approve" });
    fireEvent.click(ann);
    expect(ann).toHaveAttribute("aria-busy", "true");
    expect(ann).toHaveTextContent("Approving...");
    expect(bob).toBeDisabled();
    expect(bob).not.toHaveAttribute("aria-busy");
    fireEvent.click(bob);
    expect(actions.approveManagerAction).toHaveBeenCalledTimes(1);
    await call.answer({ success: true });
    expect(screen.getByText("Ann approved.")).toBeInTheDocument();
    expect(bob).toBeEnabled();
  });

  it("admin: a dropped connection is reported on the page, not by replacing it", async () => {
    const call = held(actions.approveManagerAction);
    show(<AdminDashboardClient teams={[]} candidateManagers={[]} pendingManagers={managers} />);
    const [ann] = screen.getAllByRole("button", { name: "Approve" });
    fireEvent.click(ann);
    await call.drop();
    expect(within(screen.getByRole("alertdialog")).getByText(/could not reach the server/i)).toBeInTheDocument();
    expect(ann).toBeEnabled();
    expect(ann).not.toHaveAttribute("aria-busy");
  });

  it("schedule requests: spinner on the chosen answer, and the form works again after a failure", async () => {
    const plan = { enabled: false, timezone: "UTC", days: [] };
    const request = { id: "r1", organizationId: "o", requestedBy: "other", requesterName: "Mia", current: plan, proposed: plan };
    const call = held(actions.decideScheduleRequestAction);
    show(<ScheduleRequests requests={[request] as never} userId="me" />);
    fireEvent.click(button("Reject"));
    expect(button("Reject")).toHaveAttribute("aria-busy", "true");
    expect(button("Approve change")).toBeDisabled();
    expect(button("Approve change")).not.toHaveAttribute("aria-busy");
    await call.drop();
    expect(screen.getByRole("alert")).toHaveTextContent(/could not reach the server/i);
    expect(button("Reject")).toBeEnabled();
  });

  it("invitations: answered once, then the list is refreshed", async () => {
    const call = held(actions.respondToInvitation);
    show(<InvitationList invitations={[{ id: "i1", teamName: "Core" }]} />);
    fireEvent.click(button("Accept"));
    fireEvent.click(button("Decline"));
    expect(actions.respondToInvitation).toHaveBeenCalledExactlyOnceWith("i1", true);
    expect(button("Accept")).toHaveAttribute("aria-busy", "true");
    await call.answer({ ok: true });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(button("Accept")).toBeEnabled();
  });

  it("daily report: shows the upload and recovers from a failed one", async () => {
    const call = held(actions.uploadDailyReportAction);
    show(<DailyReportUploader organizationId="o" />);
    fireEvent.change(screen.getByLabelText("Daily report file"), { target: { files: [new File(["x"], "r.txt")] } });
    fireEvent.submit(button("Upload report").closest("form")!);
    expect(button("Uploading...")).toHaveAttribute("aria-busy", "true");
    await call.drop();
    expect(screen.getByText("Report not uploaded")).toBeInTheDocument();
    fireEvent.click(button("Close"));
    expect(button("Upload report")).toBeEnabled();
  });

  it("team settings: the approval switch shows its own progress and goes back when it fails", async () => {
    const call = held(actions.toggleManagerApprovalAction);
    show(<TeamCodeForm organizationId="o" initialTeamCode="TRACK-12345678" initialRequireApproval />);
    const box = screen.getByRole("checkbox");
    fireEvent.click(box);
    expect(box).toBeDisabled();
    expect(screen.getByText("Saving")).toBeInTheDocument();
    expect(button("Save code")).not.toHaveAttribute("aria-busy");
    await call.drop();
    expect(box).toBeEnabled();
    expect(box).toBeChecked();
    expect(screen.queryByText("Saving")).toBeNull();
  });

  it("export: one file at a time, with progress", async () => {
    const load = vi.fn();
    const call = held(load);
    show(<ExportCsvButton load={load} />);
    fireEvent.click(button("Export CSV"));
    fireEvent.click(button("Exporting..."));
    expect(load).toHaveBeenCalledTimes(1);
    expect(button("Exporting...")).toHaveAttribute("aria-busy", "true");
    await call.drop();
    expect(screen.getByText("Export failed")).toBeInTheDocument();
    fireEvent.click(button("Close"));
    expect(button("Export CSV")).toBeEnabled();
  });
});
