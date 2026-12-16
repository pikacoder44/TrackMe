# TrackMe

## What TrackMe Is

TrackMe is a multi-team work tracking platform. It has three roles:

1. **Super Admin (`/admin`)**: The workspace owner. Creates teams, approves managers who registered themselves, assigns approved managers (including co-managers) to teams, and reviews daily reports. A Super Admin never manages individual employees directly.
2. **Manager (`/manager/*`)**: Registers independently at `/register` and starts in a `pending` locked state at `/pending`. After approval and team assignment, a manager creates employee Team Codes, monitors assigned-team activity and timesheets, handles team time audits, and uploads daily reports. Multiple managers may share a team.
3. **Member (`/member/*` and `/extension`)**: Joins with a Team Code issued by a manager. Uses the web dashboard or browser extension to track work and breaks and view personal work history.

## System Architecture and Routes

- **`/extension`**: Manifest V3 browser extension for Chrome, Firefox, and Brave. Tracks session actions and activity context, buffers events offline, and syncs telemetry in batches. Events use unique idempotency keys; identity and access scope are verified by the server.
- **Role dashboards**: `/admin` is for manager approvals and workspace oversight; `/manager/*` is for assigned-team activity and member management; `/member` is for clocking in/out and recent work; `/member/history` shows past work; `/pending` is for managers awaiting approval.
- **Next.js App Router (`/src/app`)**: Serves the admin, manager, and employee dashboards, shared login and registration, and supporting pages. `src/proxy.ts` handles request routing and extension CORS; it is not an authorization boundary.
- **`/api/v1/*`**: Server API for authenticated event ingestion, work-session actions, authentication support, and admin audit export. Key endpoints include `/api/v1/events/sync`, `/api/v1/sessions/clock-in`, `/api/v1/sessions/break`, `/api/v1/sessions/clock-out`, and `/api/v1/admin/export-audit`.
- **`/api/health`**: Application health endpoint.
- **Supabase**: PostgreSQL stores application data; Auth owns credentials; RLS and server-side authorization enforce role and organization boundaries. Realtime subscriptions must be scoped and cleaned up.

## Visible UI Copy

- Use plain language for beginners: say **Activity** or **Tracking**, **Shift** or **Work session**, and **Team** or **Workspace** in visible UI; avoid internal terms such as telemetry, heartbeat, tenant, and organization.
- Use **Clock In** and **Clock Out** for shift actions. Keep headings, labels, buttons, and empty states short; remove helper text that repeats nearby controls or headings.
- Never show raw server/database errors, UUIDs, internal status values, or unnecessary timestamps in normal views. Show a short next step when an action fails.
- Keep member pages centered on clocking in/out, the live timer, and work history; manager pages on current team activity and quick member invites; admin pages on pending manager decisions.

## UI Presentation

- Use a light slate page background, white surfaces, subtle slate borders, rounded corners, and generous spacing across role dashboards.
- Use a compact top navigation with no more than three route links, the user name, and sign out; avoid permanent sidebars.
- Keep the primary task prominent and secondary tools available without competing for attention.

## Core Tables and RBAC

- `profiles`: Auth-linked user profile, role (`super_admin`, `manager`, `member`), and manager approval status.
- `organizations`: Workspace-level settings and organization identity.
- `organization_members`: User-to-organization membership and approval state.
- `teams`: Teams belonging to an organization.
- `team_members`: Team assignments for managers and employees; supports multiple managers per team and managers assigned to multiple teams.
- `invitations`: Hashed, expiring, revocable employee Team Codes with usage limits. Never used to onboard managers.
- `daily_reports`: Team reports submitted by managers for Super Admin review.
- `work_sessions`: Employee work and break sessions.
- `activity_events`: Idempotent activity telemetry.
- `time_entries`: Aggregated time records and time-audit workflow data.

| Capability                              | Super Admin                                     | Approved Manager                   | Member                |
| --------------------------------------- | ----------------------------------------------- | ---------------------------------- | --------------------- |
| Organizations and teams                 | Manage                                          | None                               | None                  |
| Approve/reject self-registered managers | Manage                                          | None                               | None                  |
| Assign managers to teams                | Assign approved managers; co-managers supported | None                               | None                  |
| Employee accounts and team management   | **Prohibited**                                  | Manage employees in assigned teams | None                  |
| Employee Team Codes                     | None                                            | Create for assigned teams          | Redeem to join a team |
| Team telemetry, timelines, timesheets   | None                                            | Assigned teams only                | Own data only         |
| Time-audit decisions                    | None                                            | Assigned teams only                | Own requests          |
| Daily team reports                      | Review                                          | Upload for assigned teams          | None                  |
| Personal work and break sessions        | None                                            | Optional personal use              | Own sessions          |

## Non-Negotiable Guardrails

- One Supabase Auth identity per person. Supabase Auth owns credentials; never create a parallel login or credential store.
- Managers must self-register. Never pre-create manager accounts, profile slots, credentials, or placeholders; never assign an unregistered or pending manager.
- A newly registered manager is `pending` and must be blocked from team telemetry, employee data, timesheets, and manager tools until approved. Assignment is allowed only for a registered, approved manager.
- Support multiple approved managers per team and multiple team assignments per manager. Removing an assignment revokes that team's access immediately.
- Super Admin scope is organization/team structure, manager approval and assignment, and executive report oversight. Super Admin has **zero direct employee CRUD, assignment, invitation, or individual telemetry-management scope**.
- Enforce authorization on every protected server route, Server Action, and data operation. RLS must enforce tenant and role boundaries; frontend visibility is never authorization.
- Derive user, role, organization, and team scope from verified server/database state, never request or extension claims. Keep service-role credentials server-only and narrowly scoped.
- Keep invitation codes exclusive to employee onboarding. Store only secure hashes; enforce expiration, revocation, and usage limits atomically.
- Preserve event idempotency, extension authentication, privacy controls, and cross-organization isolation.

## Local Setup and Verification

Requirements: Node.js 20+ and a local or hosted Supabase project with PostgreSQL, RLS, and Realtime.

Set these values in `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key
```

Before declaring code changes complete, run all applicable project gates and report actual outcomes:

```sh
npx tsc --noEmit
npm run lint
npm test
npm run build
```
