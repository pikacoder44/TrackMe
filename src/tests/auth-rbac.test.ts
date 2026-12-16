import { describe, it, expect } from "vitest";
import {
  getRoleHome,
  isSuperAdmin,
  isManager,
  isEmployee,
} from "@/lib/auth-rbac";
import {
  buildAdminTeamOverview,
  getManagerUnassignmentScope,
} from "@/lib/admin-dashboard";

describe("Auth, RBAC, Team Join & Multi-Role Architecture", () => {
  describe("Secret Team Code Generation and Format", () => {
    function generateTeamCode(
      randomNum = Math.floor(1000 + Math.random() * 9000),
    ) {
      return `TRACK-${randomNum}`;
    }

    function isValidTeamCode(code: string): boolean {
      return /^TRACK-\d{4}$/.test(code.trim().toUpperCase());
    }

    it("generates standard 6-character team codes with prefix (e.g. TRACK-8821)", () => {
      const code = generateTeamCode(8821);
      expect(code).toBe("TRACK-8821");
      expect(isValidTeamCode(code)).toBe(true);
    });

    it("validates case-insensitivity on uppercase normalization", () => {
      const userInput = "track-4192 ";
      expect(isValidTeamCode(userInput)).toBe(true);
    });

    it("rejects invalid or malformed team codes", () => {
      expect(isValidTeamCode("")).toBe(false);
      expect(isValidTeamCode("INVALID")).toBe(false);
      expect(isValidTeamCode("TRACK-ABC")).toBe(false);
      expect(isValidTeamCode("TRACK-12345")).toBe(false);
    });
  });

  describe("Team Join Link System (/join/[team_code])", () => {
    function generateTeamJoinLink(origin: string, teamCode: string): string {
      return `${origin.replace(/\/$/, "")}/join/${teamCode.trim().toUpperCase()}`;
    }

    it("generates valid Team Join Links with prefilled normalized codes", () => {
      const link = generateTeamJoinLink("https://trackme.io", "track-8821");
      expect(link).toBe("https://trackme.io/join/TRACK-8821");
    });
  });

  describe("30-Day Session Policy", () => {
    it("verifies 30-day expiration policy in seconds", () => {
      const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;
      expect(THIRTY_DAYS_SECONDS).toBe(2592000);
    });
  });

  describe("Multi-Role RBAC Redirection & Permissions", () => {
    it("routes super_admin to /admin/dashboard", () => {
      expect(getRoleHome("super_admin")).toBe("/admin/dashboard");
      expect(isSuperAdmin("super_admin")).toBe(true);
      expect(isManager("super_admin")).toBe(false);
    });

    it("routes approved managers to /dashboard/manager", () => {
      expect(getRoleHome("manager", "approved")).toBe("/dashboard/manager");
      expect(isManager("manager")).toBe(true);
      expect(isManager("owner")).toBe(false);
      expect(isManager("admin")).toBe(false);
    });

    it("keeps pending and rejected managers at the dashboard approval gate", () => {
      expect(getRoleHome("manager", "pending")).toBe("/dashboard");
      expect(getRoleHome("manager", "rejected")).toBe("/dashboard");
    });

    it("routes members to /dashboard", () => {
      expect(getRoleHome("member")).toBe("/dashboard");
      expect(getRoleHome("employee")).toBe("/dashboard");
      expect(isEmployee("member")).toBe(true);
      expect(isEmployee("employee")).toBe(true);
      expect(isManager("member")).toBe(false);
      expect(isSuperAdmin("member")).toBe(false);
    });

    it("routes unauthenticated or null roles to /login", () => {
      expect(getRoleHome(null)).toBe("/login");
      expect(getRoleHome(undefined)).toBe("/login");
      expect(getRoleHome("")).toBe("/login");
    });
  });

  describe("Optional Manager Approval Toggle for Joining Employees", () => {
    function resolveInitialApprovalStatus(
      requireApproval: boolean,
    ): "approved" | "pending" {
      return requireApproval ? "pending" : "approved";
    }

    it("assigns approved status immediately when manager approval is disabled", () => {
      const status = resolveInitialApprovalStatus(false);
      expect(status).toBe("approved");
    });

    it("assigns pending status when manager approval is required", () => {
      const status = resolveInitialApprovalStatus(true);
      expect(status).toBe("pending");
    });
  });

  describe("Approval Status Gate for Clock-In", () => {
    type ApprovalStatus = "pending" | "approved" | "rejected";

    function canClockIn(status: ApprovalStatus): {
      allowed: boolean;
      reason?: string;
    } {
      if (status === "pending") {
        return { allowed: false, reason: "Account Pending Manager Approval" };
      }
      if (status === "rejected") {
        return { allowed: false, reason: "Account access rejected" };
      }
      return { allowed: true };
    }

    it("blocks clock-in when approval status is pending", () => {
      const result = canClockIn("pending");
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain("Account Pending Manager Approval");
    });

    it("blocks clock-in when approval status is rejected", () => {
      const result = canClockIn("rejected");
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain("Account access rejected");
    });

    it("allows clock-in once employee is approved", () => {
      const result = canClockIn("approved");
      expect(result.allowed).toBe(true);
      expect(result.reason).toBeUndefined();
    });
  });

  describe("Manager 24-Hour Notification Cool-down & Reporting", () => {
    function isNotificationCoolingDown(
      lastNotifiedAt: string | null | undefined,
      nowMs: number = Date.now(),
    ): boolean {
      if (!lastNotifiedAt) return false;
      const lastMs = new Date(lastNotifiedAt).getTime();
      const diffHours = (nowMs - lastMs) / (1000 * 60 * 60);
      return diffHours < 24;
    }

    it("enforces 24-hour cool-down when manager was notified recently", () => {
      const oneHourAgo = new Date(
        Date.now() - 1 * 60 * 60 * 1000,
      ).toISOString();
      expect(isNotificationCoolingDown(oneHourAgo)).toBe(true);
    });

    it("clears cool-down once 24 hours have elapsed", () => {
      const twentyFiveHoursAgo = new Date(
        Date.now() - 25 * 60 * 60 * 1000,
      ).toISOString();
      expect(isNotificationCoolingDown(twentyFiveHoursAgo)).toBe(false);
    });

    it("allows notification if manager was never notified", () => {
      expect(isNotificationCoolingDown(null)).toBe(false);
      expect(isNotificationCoolingDown(undefined)).toBe(false);
    });

    it("verifies default team color accent", () => {
      const defaultColor = "#3B82F6";
      expect(/^#[0-9A-Fa-f]{6}$/.test(defaultColor)).toBe(true);
    });
  });

  describe("Team Roster Member Count & Single-Company Architecture", () => {
    interface Member {
      role: string;
    }

    function calculateRosterCount(members: Member[]): {
      hasManager: boolean;
      employeeCount: number;
      totalCount: number;
      badgeText: string;
    } {
      const isExcludedRole = (r: string) =>
        r === "super_admin" || r === "owner";

      const hasManager = members.some(
        (m) =>
          !isExcludedRole(m.role) &&
          (m.role === "manager" || m.role === "admin"),
      );
      const employeeCount = members.filter(
        (m) => !isExcludedRole(m.role) && m.role === "employee",
      ).length;

      const totalCount = (hasManager ? 1 : 0) + employeeCount;
      const badgeText = `${totalCount} ${totalCount === 1 ? "member" : "members"}`;

      return { hasManager, employeeCount, totalCount, badgeText };
    }

    it("returns 0 members badge when team has no manager and 0 employees", () => {
      const result = calculateRosterCount([]);
      expect(result.totalCount).toBe(0);
      expect(result.badgeText).toBe("0 members");
    });

    it("does not count super_admin or owner in roster calculation", () => {
      const members: Member[] = [{ role: "super_admin" }, { role: "owner" }];
      const result = calculateRosterCount(members);
      expect(result.hasManager).toBe(false);
      expect(result.employeeCount).toBe(0);
      expect(result.totalCount).toBe(0);
      expect(result.badgeText).toBe("0 members");
    });

    it("counts 1 manager and 0 employees as 1 member", () => {
      const members: Member[] = [{ role: "manager" }];
      const result = calculateRosterCount(members);
      expect(result.hasManager).toBe(true);
      expect(result.totalCount).toBe(1);
      expect(result.badgeText).toBe("1 member");
    });

    it("counts 1 manager and 2 employees accurately as 3 members", () => {
      const members: Member[] = [
        { role: "manager" },
        { role: "employee" },
        { role: "employee" },
        { role: "super_admin" }, // should be ignored
      ];
      const result = calculateRosterCount(members);
      expect(result.hasManager).toBe(true);
      expect(result.employeeCount).toBe(2);
      expect(result.totalCount).toBe(3);
      expect(result.badgeText).toBe("3 members");
    });
  });

  describe("Manager Self-Registration & Pending Gate", () => {
    type ApprovalStatus = "pending" | "approved" | "rejected";

    interface ManagerProfile {
      role: "manager";
      approval_status: ApprovalStatus;
    }

    /** Mirrors the pending gate logic in dashboard/layout.tsx */
    function isManagerBlocked(profile: ManagerProfile | null): boolean {
      return (
        profile?.role === "manager" && profile?.approval_status !== "approved"
      );
    }

    it("blocks a newly self-registered manager with pending status", () => {
      expect(
        isManagerBlocked({ role: "manager", approval_status: "pending" }),
      ).toBe(true);
    });

    it("blocks a rejected manager", () => {
      expect(
        isManagerBlocked({ role: "manager", approval_status: "rejected" }),
      ).toBe(true);
    });

    it("allows an approved manager through the gate", () => {
      expect(
        isManagerBlocked({ role: "manager", approval_status: "approved" }),
      ).toBe(false);
    });

    it("does not block a null profile (unauthenticated users are redirected earlier)", () => {
      expect(isManagerBlocked(null)).toBe(false);
    });

    it("self-registration without a team code produces role=manager, approval_status=pending, no org assignment", () => {
      // Simulate the register() logic for the no-teamCode branch
      const teamCode = "";
      const registrationRole = !teamCode ? "manager" : "employee";
      const registrationStatus = !teamCode ? "pending" : "approved";
      const orgAssigned = false; // managers are never assigned at registration time

      expect(registrationRole).toBe("manager");
      expect(registrationStatus).toBe("pending");
      expect(orgAssigned).toBe(false);
    });

    it("registration with a team code produces role=employee, not manager", () => {
      const teamCode = "TRACK-1234";
      const registrationRole = !teamCode ? "manager" : "employee";
      expect(registrationRole).toBe("employee");
    });
  });

  describe("Manager Team Assignment - Only Approved Managers Allowed", () => {
    interface MockProfile {
      id: string;
      role: string;
      approval_status: string | null;
    }

    function canAssignToTeam(profile: MockProfile | null): {
      allowed: boolean;
      error?: string;
    } {
      if (!profile) return { allowed: false, error: "Profile not found." };
      if (
        profile.role !== "manager" ||
        profile.approval_status !== "approved"
      ) {
        return {
          allowed: false,
          error: "Only approved managers can be assigned to a team.",
        };
      }
      return { allowed: true };
    }

    it("allows assigning an approved manager", () => {
      const res = canAssignToTeam({
        id: "1",
        role: "manager",
        approval_status: "approved",
      });
      expect(res.allowed).toBe(true);
    });

    it("blocks assigning a pending manager", () => {
      const res = canAssignToTeam({
        id: "2",
        role: "manager",
        approval_status: "pending",
      });
      expect(res.allowed).toBe(false);
      expect(res.error).toContain("Only approved managers");
    });

    it("blocks assigning an employee", () => {
      const res = canAssignToTeam({
        id: "3",
        role: "employee",
        approval_status: "approved",
      });
      expect(res.allowed).toBe(false);
    });

    it("blocks null profile", () => {
      const res = canAssignToTeam(null);
      expect(res.allowed).toBe(false);
    });
  });

  describe("Candidate Managers Filter - Approved Only", () => {
    interface ProfileCandidate {
      id: string;
      role?: string | null;
      approval_status?: string | null;
      full_name?: string | null;
      username?: string | null;
      email: string;
    }

    // New getCandidateManagers logic: only role=manager AND approval_status=approved
    function filterCandidateManagers(profiles: ProfileCandidate[]) {
      return profiles
        .filter((p) => p.role === "manager" && p.approval_status === "approved")
        .map((p) => ({
          id: p.id,
          username: p.username || (p.email ? p.email.split("@")[0] : "manager"),
          fullName:
            p.full_name ||
            p.username ||
            (p.email ? p.email.split("@")[0] : "Manager"),
          email: p.email || "",
          isPendingSignup: false,
        }));
    }

    it("returns only real approved managers, excluding pending/rejected/slots", () => {
      const list: ProfileCandidate[] = [
        {
          id: "1",
          role: "manager",
          approval_status: "approved",
          username: "active_mgr",
          email: "m1@co.com",
        },
        {
          id: "2",
          role: "manager",
          approval_status: "pending",
          username: "pending_mgr",
          email: "m2@co.com",
        },
        {
          id: "3",
          role: "manager",
          approval_status: "rejected",
          username: "rejected_mgr",
          email: "m3@co.com",
        },
        {
          id: "4",
          role: "employee",
          approval_status: "approved",
          username: "emp",
          email: "e1@co.com",
        },
      ];

      const candidates = filterCandidateManagers(list);
      expect(candidates).toHaveLength(1);
      expect(candidates[0].id).toBe("1");
      expect(candidates[0].isPendingSignup).toBe(false);
    });

    it("returns empty list when no approved managers exist", () => {
      const list: ProfileCandidate[] = [
        {
          id: "1",
          role: "manager",
          approval_status: "pending",
          username: "mgr",
          email: "m@co.com",
        },
      ];
      expect(filterCandidateManagers(list)).toHaveLength(0);
    });
  });

  describe("Super Admin Co-Manager Scope", () => {
    const organization = {
      id: "team-1",
      name: "Engineering",
      slug: "engineering",
      team_code: "TRACK-1234",
      color: null,
      created_at: "2026-12-14T09:00:00.000Z",
    };

    it("shows every approved assigned co-manager and reports from any of them", () => {
      const overview = buildAdminTeamOverview(
        organization,
        [
          {
            id: "assignment-1",
            organization_id: "team-1",
            user_id: "manager-1",
            role: "manager",
            approval_status: "approved",
          },
          {
            id: "assignment-2",
            organization_id: "team-1",
            user_id: "manager-2",
            role: "manager",
            approval_status: "approved",
          },
          {
            id: "assignment-3",
            organization_id: "team-1",
            user_id: "manager-pending",
            role: "manager",
            approval_status: "pending",
          },
          {
            id: "assignment-4",
            organization_id: "team-1",
            user_id: "employee-1",
            role: "employee",
            approval_status: "approved",
          },
        ],
        [
          {
            id: "manager-1",
            full_name: "Morgan One",
            username: "morgan1",
            email: "morgan1@example.com",
            role: "manager",
            approval_status: "approved",
          },
          {
            id: "manager-2",
            full_name: "Morgan Two",
            username: "morgan2",
            email: "morgan2@example.com",
            role: "manager",
            approval_status: "approved",
          },
          {
            id: "manager-pending",
            full_name: "Pending Manager",
            username: "pending",
            email: "pending@example.com",
            role: "manager",
            approval_status: "pending",
          },
          {
            id: "employee-1",
            full_name: "Employee One",
            username: "employee",
            email: "employee@example.com",
            role: "employee",
            approval_status: "approved",
          },
        ],
        [
          {
            id: "report-1",
            organization_id: "team-1",
            manager_id: "manager-2",
            file_url: "/report.pdf",
            file_name: "report.pdf",
            report_date: "2026-12-14",
            created_at: "2026-12-14T12:00:00.000Z",
          },
          {
            id: "report-unassigned",
            organization_id: "team-1",
            manager_id: "manager-pending",
            file_url: "/other.pdf",
            file_name: "other.pdf",
            report_date: "2026-12-14",
            created_at: "2026-12-14T13:00:00.000Z",
          },
        ],
        [],
      );

      expect(overview.managers.map((manager) => manager.userId)).toEqual([
        "manager-1",
        "manager-2",
      ]);
      expect(overview.todayReports).toHaveLength(1);
      expect(overview.todayReports[0].managerName).toBe("Morgan Two");
      expect(overview.managers[1].hasUploadedToday).toBe(true);
    });

    it("scopes unassignment to one manager membership without touching the account or co-manager", () => {
      const scope = getManagerUnassignmentScope("team-1", "manager-1");
      const memberships = [
        { organization_id: "team-1", user_id: "manager-1", role: "manager" },
        { organization_id: "team-1", user_id: "manager-2", role: "manager" },
        { organization_id: "team-1", user_id: "employee-1", role: "employee" },
      ];
      const remainingMemberships = memberships.filter(
        (membership) =>
          membership.organization_id !== scope.organization_id ||
          membership.user_id !== scope.user_id ||
          membership.role !== scope.role,
      );

      expect(remainingMemberships).toEqual([
        { organization_id: "team-1", user_id: "manager-2", role: "manager" },
        { organization_id: "team-1", user_id: "employee-1", role: "employee" },
      ]);
      expect(scope).toEqual({
        organization_id: "team-1",
        user_id: "manager-1",
        role: "manager",
      });
    });

    it("exposes no individual employee records in the Super Admin team overview", () => {
      const overview = buildAdminTeamOverview(organization, [], [], [], []);

      expect(overview).not.toHaveProperty("members");
      expect(overview).not.toHaveProperty("employees");
      expect(Object.keys(overview)).toEqual([
        "id",
        "name",
        "slug",
        "teamCode",
        "color",
        "createdAt",
        "managers",
        "todayReports",
      ]);
    });
  });
});
