"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { formatSupabaseError } from "@/lib/supabase/error-utils";
import {
  attendanceMessage,
  resolveAttendanceContext,
  runAttendanceCommand,
  UUID,
  type AttendanceOperation,
} from "@/lib/attendance";
import { findOpenShift, getSelectedWorkspace } from "@/lib/manager-work";

async function getAuthenticatedUser() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error) throw error;
    if (!user) throw new Error("Unauthorized");
    return { supabase, user };
  } catch (error: unknown) {
    throw new Error(formatSupabaseError(error), { cause: error });
  }
}

const MANAGER_MESSAGES: Partial<Record<string, string>> = {
  day_off: "You have no shift planned today. Another manager has to approve one.",
  outside_shift: "Your team's shift isn't open right now. Another manager has to approve extra time.",
};

/**
 * Dashboard attendance actions. They are adapters over the shared attendance
 * service (the same one behind /api/v1/sessions/*): no transition rules live
 * here. The workspace comes from the verified account, never from the form.
 * Pass an idempotencyKey (one per user action, reused on retry) to make a
 * retried action safe.
 */
async function attendanceAction(
  operation: AttendanceOperation,
  extra: { sessionId?: string; idempotencyKey?: string | null; projectId?: string | null; notes?: string | null } = {},
) {
  const supabase = await createClient();
  const ctx = await resolveAttendanceContext(supabase, null);
  if (!ctx) return { error: attendanceMessage("unauthenticated") };
  if (ctx.role === "manager") {
    // A manager can lead several teams: act on the open shift's team, otherwise on
    // the one selected in the top bar. Both are read from verified server state.
    const [open, { selected }] = await Promise.all([
      findOpenShift(supabase, ctx.user.id),
      getSelectedWorkspace(supabase, ctx.user.id),
    ]);
    ctx.organizationId = open?.organization_id ?? selected?.id ?? ctx.organizationId;
  }
  const res = await runAttendanceCommand(supabase, ctx, {
    operation,
    source: "dashboard",
    ...extra,
  });
  if (!res.ok) {
    // Nobody approves their own work, so a manager is pointed to another manager.
    const error = (ctx.role === "manager" && MANAGER_MESSAGES[res.code]) || res.message;
    return { error, code: res.code, attendance: res.attendance };
  }
  revalidatePath("/member", "page");
  revalidatePath("/manager", "layout");
  if (operation === "clock_out") revalidatePath("/member/history", "page");
  return {
    success: true as const,
    outcome: res.outcome,
    attendance: res.attendance,
    completed: res.completed,
  };
}

export async function clockIn(formData: FormData) {
  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  return attendanceAction("clock_in", {
    projectId: text("projectId"),
    notes: text("notes"),
    idempotencyKey: text("idempotencyKey"),
  });
}

export async function pauseSession(sessionId: string, idempotencyKey?: string) {
  return attendanceAction("break_start", { sessionId, idempotencyKey });
}

export async function resumeSession(sessionId: string, idempotencyKey?: string) {
  return attendanceAction("break_end", { sessionId, idempotencyKey });
}

export async function clockOut(sessionId: string, idempotencyKey?: string) {
  return attendanceAction("clock_out", { sessionId, idempotencyKey });
}

/**
 * Manual entries and reports use the browser's submission id as their primary key,
 * so sending one submission again can never store it twice.
 */
const submissionIdOf = (formData: FormData) => {
  const id = formData.get("submissionId");
  return typeof id === "string" && UUID.test(id) ? id : null;
};
const NO_SUBMISSION_ID = "Reload the page and try again.";
const DUPLICATE_KEY = "23505";

/** One manual entry covers at most one day of work. */
const MAX_MANUAL_ENTRY_HOURS = 24;

export async function logManualTimeEntry(formData: FormData) {
  const { supabase, user } = await getAuthenticatedUser();
  const organizationId = formData.get("organizationId") as string;
  const projectId = (formData.get("projectId") as string) || null;
  const description = (formData.get("description") as string) || null;
  const durationHours = parseFloat(
    (formData.get("durationHours") as string) || "0",
  );

  if (!organizationId) return { error: "Organization ID is required" };
  const submissionId = submissionIdOf(formData);
  if (!submissionId) return { error: NO_SUBMISSION_ID };
  // Under a second would be stored as nothing.
  if (!Number.isFinite(durationHours) || Math.round(durationHours * 3600) < 1) {
    return { error: "Please enter a valid duration greater than 0" };
  }
  if (durationHours > MAX_MANUAL_ENTRY_HOURS) {
    return {
      error: `A manual entry can be at most ${MAX_MANUAL_ENTRY_HOURS} hours. Split longer work into several entries.`,
    };
  }

  // Only approved team members log time. Pending or rejected people cannot.
  const { data: membership } = await supabase
    .from("organization_members")
    .select("approval_status")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membership?.approval_status !== "approved") {
    return { error: "You can log time once your team has approved you." };
  }

  const durationSeconds = Math.round(durationHours * 3600);
  const now = new Date();
  const startedAt = new Date(now.getTime() - durationSeconds * 1000);

  const { error } = await supabase.from("time_entries").insert({
    id: submissionId,
    organization_id: organizationId,
    user_id: user.id,
    project_id: projectId,
    entry_type: "manual",
    approval_status: "pending",
    started_at: startedAt.toISOString(),
    ended_at: now.toISOString(),
    duration_seconds: durationSeconds,
    description,
  });

  if (error?.code === DUPLICATE_KEY) {
    const { data: saved } = await supabase
      .from("time_entries")
      .select("entry_type, project_id, duration_seconds, description")
      .eq("id", submissionId)
      .eq("user_id", user.id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!saved) return { error: formatSupabaseError(error) };
    revalidatePath("/member/history", "page");
    // started_at is left out: every attempt counts it back from its own "now".
    const same =
      saved.entry_type === "manual" &&
      saved.project_id === projectId &&
      saved.duration_seconds === durationSeconds &&
      saved.description === description;
    return same
      ? { success: true }
      : {
          error: "Your earlier entry was already saved, so this version was not. Check your work history. Save again only to add another entry.",
          code: "already_saved" as const,
        };
  }
  if (error) return { error: formatSupabaseError(error) };
  revalidatePath("/member/history", "page");
  return { success: true };
}

export async function approveEmployee(memberId: string) {
  const { supabase, user } = await getAuthenticatedUser();

  const { data: targetMember, error: fetchError } = await supabase
    .from("organization_members")
    .select("id, user_id, organization_id")
    .eq("id", memberId)
    .single();

  if (fetchError || !targetMember) {
    return {
      error: fetchError
        ? formatSupabaseError(fetchError)
        : "Employee member record not found",
    };
  }

  const { data: callerMember } = await supabase
    .from("organization_members")
    .select("role, approval_status")
    .eq("organization_id", targetMember.organization_id)
    .eq("user_id", user.id)
    .single();

  if (
    !callerMember ||
    callerMember.role !== "manager" ||
    callerMember.approval_status !== "approved"
  ) {
    return { error: "Unauthorized: manager permissions required" };
  }

  const { error } = await supabase.rpc("manager_set_member_approval", {
    p_membership_id: memberId,
    p_approval_status: "approved",
  });
  if (error) return { error: formatSupabaseError(error) };

  revalidatePath("/manager", "layout");
  return { success: true };
}

export async function rejectEmployee(memberId: string) {
  const { supabase, user } = await getAuthenticatedUser();

  const { data: targetMember, error: fetchError } = await supabase
    .from("organization_members")
    .select("id, user_id, organization_id")
    .eq("id", memberId)
    .single();

  if (fetchError || !targetMember) {
    return {
      error: fetchError
        ? formatSupabaseError(fetchError)
        : "Employee member record not found",
    };
  }

  const { data: callerMember } = await supabase
    .from("organization_members")
    .select("role, approval_status")
    .eq("organization_id", targetMember.organization_id)
    .eq("user_id", user.id)
    .single();

  if (
    !callerMember ||
    callerMember.role !== "manager" ||
    callerMember.approval_status !== "approved"
  ) {
    return { error: "Unauthorized: manager permissions required" };
  }

  const { error } = await supabase.rpc("manager_set_member_approval", {
    p_membership_id: memberId,
    p_approval_status: "rejected",
  });
  // 55000 (00036): someone approved them meanwhile. Leaving a team needs a reason.
  if (error?.code === "55000") {
    return { error: "They are already on the team. Remove them on their own page instead." };
  }
  if (error) return { error: formatSupabaseError(error) };

  revalidatePath("/manager", "layout");
  return { success: true };
}

const MAX_REPORT_BYTES = 5 * 1024 * 1024;
const REPORT_EXTENSIONS = /\.(docx?|pdf|xlsx?|csv|txt)$/i;

export async function uploadDailyReportAction(formData: FormData) {
  const { supabase, user } = await getAuthenticatedUser();
  const organizationId = formData.get("organizationId") as string;
  const file = formData.get("reportFile") as File | null;

  if (!organizationId) {
    return { error: "Organization ID is required" };
  }
  const submissionId = submissionIdOf(formData);
  if (!submissionId) return { error: NO_SUBMISSION_ID };
  if (!file || file.size === 0) {
    return { error: "Please select a valid report file to upload." };
  }
  if (file.size > MAX_REPORT_BYTES) {
    return { error: "That file is too large. Reports can be up to 5 MB." };
  }
  if (!REPORT_EXTENSIONS.test(file.name)) {
    return { error: "Upload a Word, PDF, Excel, CSV or text file." };
  }

  const { data: member } = await supabase
    .from("organization_members")
    .select("role, approval_status")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .single();

  if (
    !member ||
    member.role !== "manager" ||
    member.approval_status !== "approved"
  ) {
    return {
      error: "Unauthorized: only managers can upload daily team reports.",
    };
  }

  try {
    // Kept in the row, never in a public Storage bucket: the row's rules
    // (00035) then decide who can open the file. The limit above bounds it.
    const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
    const fileUrl = `data:${file.type || "application/octet-stream"};base64,${base64}`;

    const todayStr = new Date().toISOString().slice(0, 10);

    const { error: insertErr } = await supabase.from("daily_reports").insert({
      id: submissionId,
      organization_id: organizationId,
      manager_id: user.id,
      file_url: fileUrl,
      file_name: file.name,
      report_date: todayStr,
    });

    if (insertErr?.code === DUPLICATE_KEY) {
      const { data: saved } = await supabase
        .from("daily_reports")
        .select("file_name, file_url")
        .eq("id", submissionId)
        .eq("manager_id", user.id)
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (!saved) return { error: formatSupabaseError(insertErr) };
      revalidatePath("/manager", "layout");
      revalidatePath("/admin", "page");
      return saved.file_name === file.name && saved.file_url === fileUrl
        ? { success: true, fileName: file.name }
        : {
            error: `Your earlier file, ${saved.file_name}, was already saved, so this one was not. Upload again to replace it.`,
            code: "already_saved" as const,
            fileName: saved.file_name as string,
          };
    }
    if (insertErr) {
      return { error: formatSupabaseError(insertErr) };
    }

    revalidatePath("/manager", "layout");
    revalidatePath("/admin", "page");
    return { success: true, fileName: file.name };
  } catch (err: unknown) {
    return {
      error: formatSupabaseError(err),
    };
  }
}
