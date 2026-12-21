"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { formatSupabaseError } from "@/lib/supabase/error-utils";
import {
  attendanceMessage,
  resolveAttendanceContext,
  runAttendanceCommand,
  type AttendanceOperation,
} from "@/lib/attendance";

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
  const res = await runAttendanceCommand(supabase, ctx, {
    operation,
    source: "dashboard",
    ...extra,
  });
  if (!res.ok) {
    return { error: res.message, code: res.code, attendance: res.attendance };
  }
  revalidatePath("/member", "page");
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
  if (!Number.isFinite(durationHours) || durationHours <= 0) {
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

  revalidatePath("/manager/members", "page");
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
  if (error) return { error: formatSupabaseError(error) };

  revalidatePath("/manager/members", "page");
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
    const fileBuffer = Buffer.from(await file.arrayBuffer());
    const sanitizedName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = `${organizationId}/${Date.now()}_${sanitizedName}`;

    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from("daily-reports")
      .upload(storagePath, fileBuffer, {
        contentType:
          file.type ||
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        upsert: true,
      });

    let fileUrl = "";
    if (!uploadErr && uploadData?.path) {
      const { data: publicUrlData } = supabase.storage
        .from("daily-reports")
        .getPublicUrl(uploadData.path);
      fileUrl = publicUrlData.publicUrl;
    } else {
      // shortcut: the hosted project has no "daily-reports" storage bucket yet,
      // so reports are kept in the row as a data URL (all existing reports are).
      // Remove this once the bucket exists; the size limit above bounds the row.
      const base64 = fileBuffer.toString("base64");
      fileUrl = `data:${file.type || "application/octet-stream"};base64,${base64}`;
    }

    const todayStr = new Date().toISOString().slice(0, 10);

    const { error: insertErr } = await supabase.from("daily_reports").insert({
      organization_id: organizationId,
      manager_id: user.id,
      file_url: fileUrl,
      file_name: file.name,
      report_date: todayStr,
    });

    if (insertErr) {
      return { error: formatSupabaseError(insertErr) };
    }

    revalidatePath("/manager", "page");
    revalidatePath("/admin", "page");
    return { success: true, fileName: file.name };
  } catch (err: unknown) {
    return {
      error: formatSupabaseError(err),
    };
  }
}
