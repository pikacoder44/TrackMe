import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveUserSystemRole } from "@/lib/auth-rbac";

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function POST() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const roleData = await resolveUserSystemRole(supabase, user);
    if (
      roleData.role === "super_admin" ||
      (roleData.role === "manager" && roleData.approvalStatus !== "approved")
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: membership, error: memberError } = await supabase
      .from("organization_members")
      .select("organization_id, approval_status")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle();

    if (memberError || !membership) {
      return NextResponse.json(
        { error: "No organization membership found" },
        { status: 403 },
      );
    }

    if (membership.approval_status === "pending") {
      return NextResponse.json(
        {
          error:
            "Account Pending Manager Approval. Your manager must approve your access before you can clock in.",
          approval_status: "pending",
        },
        { status: 403 },
      );
    }

    if (membership.approval_status === "rejected") {
      return NextResponse.json(
        {
          error: "Account access was rejected by your organization manager.",
          approval_status: "rejected",
        },
        { status: 403 },
      );
    }

    const organizationId = membership.organization_id;

    // Complete any stale open sessions before starting a new one
    await supabase
      .from("work_sessions")
      .update({ status: "completed", ended_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .in("status", ["active", "paused"]);

    const { data: session, error: insertError } = await supabase
      .from("work_sessions")
      .insert({
        organization_id: organizationId,
        user_id: user.id,
        status: "active",
        started_at: new Date().toISOString(),
      })
      .select("id, organization_id")
      .single();

    if (insertError || !session) {
      return NextResponse.json(
        { error: insertError?.message || "Failed to create session" },
        { status: 500 },
      );
    }

    return NextResponse.json({
      sessionId: session.id,
      organizationId: session.organization_id,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal Server Error" },
      { status: 500 },
    );
  }
}
