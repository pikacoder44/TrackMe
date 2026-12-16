"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { formatSupabaseError } from "@/lib/supabase/error-utils";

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

export async function clockIn(formData: FormData) {
  const { supabase, user } = await getAuthenticatedUser();
  const organizationId = formData.get("organizationId") as string;
  const projectId = (formData.get("projectId") as string) || null;
  const notes = (formData.get("notes") as string) || null;

  if (!organizationId) {
    return { error: "Organization ID is required" };
  }

  const { error } = await supabase.from("work_sessions").insert({
    organization_id: organizationId,
    user_id: user.id,
    project_id: projectId,
    status: "active",
    started_at: new Date().toISOString(),
    notes,
  });

  if (error) return { error: formatSupabaseError(error) };
  revalidatePath("/dashboard", "page");
  return { success: true };
}

export async function pauseSession(sessionId: string) {
  const { supabase, user } = await getAuthenticatedUser();

  const { error } = await supabase
    .from("work_sessions")
    .update({ status: "paused", updated_at: new Date().toISOString() })
    .eq("id", sessionId)
    .eq("user_id", user.id);

  if (error) return { error: formatSupabaseError(error) };
  revalidatePath("/dashboard", "page");
  return { success: true };
}

export async function resumeSession(sessionId: string) {
  const { supabase, user } = await getAuthenticatedUser();

  const { error } = await supabase
    .from("work_sessions")
    .update({ status: "active", updated_at: new Date().toISOString() })
    .eq("id", sessionId)
    .eq("user_id", user.id);

  if (error) return { error: formatSupabaseError(error) };
  revalidatePath("/dashboard", "page");
  return { success: true };
}

export async function clockOut(sessionId: string) {
  const { supabase, user } = await getAuthenticatedUser();
  const now = new Date();
  const nowIso = now.toISOString();

  const { data: session, error: fetchError } = await supabase
    .from("work_sessions")
    .select("id, organization_id, project_id, started_at, notes")
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .single();

  if (fetchError || !session) {
    return {
      error: fetchError ? formatSupabaseError(fetchError) : "Session not found",
    };
  }

  const { data: breakEvents } = await supabase
    .from("activity_events")
    .select("event_type, recorded_at")
    .eq("session_id", sessionId)
    .in("event_type", ["break_start", "break_end"])
    .order("recorded_at", { ascending: true });

  let breakSeconds = 0;
  if (breakEvents) {
    let breakStart: Date | null = null;
    for (const ev of breakEvents) {
      if (ev.event_type === "break_start") {
        breakStart = new Date(ev.recorded_at);
      } else if (ev.event_type === "break_end" && breakStart) {
        breakSeconds += Math.max(
          0,
          Math.floor(
            (new Date(ev.recorded_at).getTime() - breakStart.getTime()) / 1000,
          ),
        );
        breakStart = null;
      }
    }
  }

  const startMs = new Date(session.started_at).getTime();
  const durationSeconds = Math.max(
    0,
    Math.floor((now.getTime() - startMs) / 1000) - breakSeconds,
  );

  const [sessionUpdateResult, timeEntryInsertResult] = await Promise.all([
    supabase
      .from("work_sessions")
      .update({
        status: "completed",
        ended_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", sessionId)
      .eq("user_id", user.id),
    supabase.from("time_entries").insert({
      organization_id: session.organization_id,
      session_id: session.id,
      user_id: user.id,
      project_id: session.project_id,
      entry_type: "automatic",
      approval_status: "pending",
      started_at: session.started_at,
      ended_at: nowIso,
      duration_seconds: durationSeconds,
      description: session.notes,
    }),
  ]);

  if (sessionUpdateResult.error)
    return { error: formatSupabaseError(sessionUpdateResult.error) };
  if (timeEntryInsertResult.error)
    return { error: formatSupabaseError(timeEntryInsertResult.error) };

  revalidatePath("/dashboard", "page");
  revalidatePath("/dashboard/timesheets", "page");
  return { success: true };
}

export async function logManualTimeEntry(formData: FormData) {
  const { supabase, user } = await getAuthenticatedUser();
  const organizationId = formData.get("organizationId") as string;
  const projectId = (formData.get("projectId") as string) || null;
  const description = (formData.get("description") as string) || null;
  const durationHours = parseFloat(
    (formData.get("durationHours") as string) || "0",
  );

  if (!organizationId) return { error: "Organization ID is required" };
  if (isNaN(durationHours) || durationHours <= 0) {
    return { error: "Please enter a valid duration greater than 0" };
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
  revalidatePath("/dashboard/timesheets", "page");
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

  const [updateMemberRes, updateProfileRes] = await Promise.all([
    supabase
      .from("organization_members")
      .update({
        approval_status: "approved",
        updated_at: new Date().toISOString(),
      })
      .eq("id", memberId),
    supabase
      .from("profiles")
      .update({
        approval_status: "approved",
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetMember.user_id),
  ]);

  if (updateMemberRes.error)
    return { error: formatSupabaseError(updateMemberRes.error) };
  if (updateProfileRes.error)
    return { error: formatSupabaseError(updateProfileRes.error) };

  revalidatePath("/dashboard", "page");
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

  const [updateMemberRes, updateProfileRes] = await Promise.all([
    supabase
      .from("organization_members")
      .update({
        approval_status: "rejected",
        updated_at: new Date().toISOString(),
      })
      .eq("id", memberId),
    supabase
      .from("profiles")
      .update({
        approval_status: "rejected",
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetMember.user_id),
  ]);

  if (updateMemberRes.error)
    return { error: formatSupabaseError(updateMemberRes.error) };
  if (updateProfileRes.error)
    return { error: formatSupabaseError(updateProfileRes.error) };

  revalidatePath("/dashboard", "page");
  return { success: true };
}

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

    let fileUrl = "";

    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from("daily-reports")
      .upload(storagePath, fileBuffer, {
        contentType:
          file.type ||
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        upsert: true,
      });

    if (!uploadErr && uploadData?.path) {
      const { data: publicUrlData } = supabase.storage
        .from("daily-reports")
        .getPublicUrl(uploadData.path);
      fileUrl = publicUrlData.publicUrl;
    } else {
      // Fallback Data URL storage for local / dev resilience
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

    revalidatePath("/dashboard", "page");
    revalidatePath("/admin/dashboard", "page");
    return { success: true, fileName: file.name };
  } catch (err: unknown) {
    return {
      error: formatSupabaseError(err),
    };
  }
}
