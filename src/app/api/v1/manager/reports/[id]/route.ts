import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getManagerWorkspaces } from "@/lib/manager-work";
import { UUID } from "@/lib/attendance";
import { resolveUserSystemRole } from "@/lib/auth-rbac";

const notFound = () => NextResponse.json({ error: "Report not found." }, { status: 404 });

/**
 * Downloads one daily report for a manager of its team or a super admin. The file is always sent
 * as a download, never shown as a page: it was uploaded by a person.
 * Missing and not-yours give the same answer.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

  try {
    const [{ data: report }, workspaces] = await Promise.all([
      supabase
        .from("daily_reports")
        .select("organization_id, file_name, file_url")
        .eq("id", id)
        .maybeSingle(),
      getManagerWorkspaces(supabase, user.id),
    ]);
    if (!report) return notFound();
    const manages = workspaces.some((w) => w.id === report.organization_id);
    if (!manages && (await resolveUserSystemRole(supabase, user)).role !== "super_admin") return notFound();

    const url = report.file_url as string;
    const inline = /^data:([\w.+/-]*)(?:;[\w=.+-]+)*;base64,/.exec(url);
    if (inline) {
      return new NextResponse(Buffer.from(url.slice(inline[0].length), "base64"), {
        headers: {
          "Content-Type": inline[1] || "application/octet-stream",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(report.file_name as string)}`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    }
    // The address comes from a table managers write to: only follow it to our own storage.
    const storage = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
    if (URL.canParse(url) && new URL(url).origin === storage) return NextResponse.redirect(url);
    return notFound();
  } catch (err) {
    console.error("[report download]", err);
    return NextResponse.json({ error: "Could not open the report." }, { status: 500 });
  }
}
