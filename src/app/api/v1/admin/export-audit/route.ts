import { countsTowardHours } from "@/lib/work-hours";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/supabase/all-rows";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  HeadingLevel,
  WidthType,
  AlignmentType,
  BorderStyle,
} from "docx";

async function fetchAllDurations(
  supabase: Pick<Awaited<ReturnType<typeof createClient>>, "from">,
) {
  const rows: { duration_seconds: number | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("time_entries")
      .select("duration_seconds, entry_type, approval_status")
      .order("id")
      .range(from, from + 999);
    // A failed page must not become a report with too few hours.
    if (error) throw new Error("Could not read all time entries. Try again.");
    rows.push(...(data ?? []).filter(countsTowardHours));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { role } = await resolveUserSystemRole(supabase, user);
    if (role !== "super_admin") {
      return NextResponse.json(
        { error: "Forbidden: Super Admin privileges required." },
        { status: 403 },
      );
    }

    // Row security gives a super admin no shifts or hours, on purpose. The report
    // needs only their totals, so those are read here on the server, after the role
    // check above, and no single row leaves this function.
    const totals = createAdminClient();
    if (!totals) throw new Error("The report needs SUPABASE_SERVICE_ROLE_KEY.");

    const [orgsResult, membersResult, sessionsResult, entriesResult] =
      await Promise.all([
        supabase
          .from("organizations")
          .select("id, name, slug, require_approval, created_at")
          .order("name"),
        allRows((from, to) =>
          supabase
            .from("organization_members")
            .select(
              "id, organization_id, user_id, role, approval_status, created_at, organization:organizations(name), profile:profiles(email, full_name, username)",
            )
            .order("id")
            .range(from, to),
        ),
        totals
          .from("work_sessions")
          .select("id", { count: "exact", head: true })
          .in("status", ["active", "paused"]),
        // Entries are read in pages: one request is capped at 1000 rows, which
        // would silently under-report the total.
        fetchAllDurations(totals),
      ]);
    const failed = orgsResult.error ?? membersResult.error ?? sessionsResult.error;
    if (failed) throw failed;

    const organizations = orgsResult.data || [];
    const members = membersResult.data || [];
    const entries = entriesResult;

    const totalTrackedSeconds = entries.reduce(
      (acc, curr) => acc + (curr.duration_seconds || 0),
      0,
    );
    const totalTrackedHours = (totalTrackedSeconds / 3600).toFixed(1);
    const activeSessionsCount = sessionsResult.count ?? 0;
    // The Super Admin report covers teams and managers, not individual
    // employees, so only manager rows are listed by name.
    const managerRows = members.filter((m) => m.role === "manager");

    const tableBorder = {
      top: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
      bottom: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
      left: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
      right: { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" },
    };

    const doc = new Document({
      sections: [
        {
          properties: {},
          children: [
            new Paragraph({
              text: "TrackMe Telemetry Hub",
              heading: HeadingLevel.TITLE,
              alignment: AlignmentType.CENTER,
            }),
            new Paragraph({
              text: "Executive System Audit & Team Activity Report",
              heading: HeadingLevel.HEADING_2,
              alignment: AlignmentType.CENTER,
            }),
            new Paragraph({
              children: [
                new TextRun({
                  text: `Generated: ${new Date().toUTCString()} | Operator: ${user.email}`,
                  italics: true,
                  size: 20,
                  color: "666666",
                }),
              ],
              alignment: AlignmentType.CENTER,
            }),
            new Paragraph({ text: "" }),

            new Paragraph({
              text: "1. Executive Summary",
              heading: HeadingLevel.HEADING_1,
            }),
            new Paragraph({
              children: [
                new TextRun({ text: "Total Organizations: ", bold: true }),
                new TextRun(`${organizations.length}\n`),
                new TextRun({ text: "Total Registered Members: ", bold: true }),
                new TextRun(`${members.length}\n`),
                new TextRun({
                  text: "Currently Active Work Sessions: ",
                  bold: true,
                }),
                new TextRun(`${activeSessionsCount}\n`),
                new TextRun({
                  text: "Total Tracked Time (all entries): ",
                  bold: true,
                }),
                new TextRun(`${totalTrackedHours} hours\n`),
              ],
            }),
            new Paragraph({ text: "" }),

            new Paragraph({
              text: "2. Managed Teams",
              heading: HeadingLevel.HEADING_1,
            }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: [
                new TableRow({
                  children: [
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({ text: "Organization", bold: true }),
                          ],
                        }),
                      ],
                      borders: tableBorder,
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [new TextRun({ text: "Slug", bold: true })],
                        }),
                      ],
                      borders: tableBorder,
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({ text: "Approval Mode", bold: true }),
                          ],
                        }),
                      ],
                      borders: tableBorder,
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({ text: "Roster Count", bold: true }),
                          ],
                        }),
                      ],
                      borders: tableBorder,
                    }),
                  ],
                }),
                ...organizations.map((org) => {
                  const orgMemberCount = members.filter(
                    (m) => m.organization_id === org.id,
                  ).length;
                  return new TableRow({
                    children: [
                      new TableCell({
                        children: [new Paragraph(org.name || "Unnamed Org")],
                        borders: tableBorder,
                      }),
                      new TableCell({
                        children: [new Paragraph(org.slug || "-")],
                        borders: tableBorder,
                      }),
                      new TableCell({
                        children: [
                          new Paragraph(
                            org.require_approval
                              ? "Approval Required"
                              : "Auto-Approve",
                          ),
                        ],
                        borders: tableBorder,
                      }),
                      new TableCell({
                        children: [new Paragraph(String(orgMemberCount))],
                        borders: tableBorder,
                      }),
                    ],
                  });
                }),
              ],
            }),
            new Paragraph({ text: "" }),

            new Paragraph({
              text: "3. Manager Directory & Approval Status",
              heading: HeadingLevel.HEADING_1,
            }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: [
                new TableRow({
                  children: [
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({ text: "Full Name", bold: true }),
                          ],
                        }),
                      ],
                      borders: tableBorder,
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({ text: "Email", bold: true }),
                          ],
                        }),
                      ],
                      borders: tableBorder,
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({ text: "Organization", bold: true }),
                          ],
                        }),
                      ],
                      borders: tableBorder,
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [new TextRun({ text: "Role", bold: true })],
                        }),
                      ],
                      borders: tableBorder,
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({ text: "Approval", bold: true }),
                          ],
                        }),
                      ],
                      borders: tableBorder,
                    }),
                  ],
                }),
                ...managerRows.map((m) => {
                  const prof = m.profile as unknown as {
                    email?: string;
                    full_name?: string;
                  } | null;
                  const org = m.organization as unknown as {
                    name?: string;
                  } | null;
                  return new TableRow({
                    children: [
                      new TableCell({
                        children: [new Paragraph(prof?.full_name || "Member")],
                        borders: tableBorder,
                      }),
                      new TableCell({
                        children: [new Paragraph(prof?.email || "-")],
                        borders: tableBorder,
                      }),
                      new TableCell({
                        children: [new Paragraph(org?.name || "-")],
                        borders: tableBorder,
                      }),
                      new TableCell({
                        children: [new Paragraph(m.role || "member")],
                        borders: tableBorder,
                      }),
                      new TableCell({
                        children: [
                          new Paragraph(m.approval_status || "approved"),
                        ],
                        borders: tableBorder,
                      }),
                    ],
                  });
                }),
              ],
            }),
            new Paragraph({ text: "" }),

            new Paragraph({
              text: "4. Recent Work Sessions",
              heading: HeadingLevel.HEADING_1,
            }),
            new Paragraph({
              children: [
                new TextRun(
                  "Work sessions are summarised in the figures above. Individual employee records are not part of this report.",
                ),
              ],
            }),
          ],
        },
      ],
    });

    const buffer = await Packer.toBuffer(doc);

    return new Response(buffer as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="TrackMe-System-Audit-${new Date().toISOString().slice(0, 10)}.docx"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err: unknown) {
    console.error("SYSTEM AUDIT EXPORT ERROR:", err);
    return NextResponse.json(
      { error: "Could not create the report. Please try again." },
      { status: 500 },
    );
  }
}
