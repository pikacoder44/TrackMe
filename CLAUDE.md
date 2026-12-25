# TrackMe

## What TrackMe Is

TrackMe is a multi-team work tracking platform. It has three roles:

1. **Super Admin (`/admin`)**: The workspace owner. Creates teams, approves managers who registered themselves, assigns approved managers (including co-managers) to teams, reviews daily reports, and can decide waiting shift schedule changes. A Super Admin never manages individual employees directly.
2. **Manager (`/manager/*`)**: Registers independently at `/register` and starts in a `pending` locked state at `/pending`. After approval and team assignment, a manager creates employee Team Codes, monitors assigned-team activity and timesheets, handles team time audits, and uploads daily reports. Multiple managers may share a team.
3. **Member (`/member/*` and `/extension`)**: Joins with a Team Code issued by a manager. Uses the web dashboard or browser extension to track work and breaks and view personal work history.

## System Architecture and Routes

- **`/extension`**: Manifest V3 browser extension. Offered for Chrome, Brave (the same package) and Firefox (its own package, a temporary add-on that Firefox drops at every restart: always say so). `src/tests/e2e/extension-browsers.spec.ts` runs the published zips in the real browsers; never claim a browser it does not cover. The Chrome Web Store package is for Chrome only. Tracks session actions and activity context, buffers events offline, and syncs telemetry in batches. Events use unique idempotency keys; identity and access scope are verified by the server.
- **Role dashboards**: `/admin` is for manager approvals and workspace oversight; `/manager/*` is for assigned-team activity and member management; `/member` is for clocking in/out and recent work; `/member/history` shows past work; `/pending` is for managers awaiting approval.
- **Next.js App Router (`/src/app`)**: Serves the admin, manager, and employee dashboards, shared login and registration, and supporting pages. `src/proxy.ts` handles request routing and extension CORS; it is not an authorization boundary.
- **`/api/v1/*`**: Server API for authenticated event ingestion, work-session actions, authentication support, and admin audit export. Key endpoints include `/api/v1/events/sync`, `/api/v1/sessions/clock-in`, `/api/v1/sessions/break`, `/api/v1/sessions/clock-out`, and `/api/v1/admin/export-audit`.
- **`/api/health`**: Application health endpoint.
- **Supabase**: PostgreSQL stores application data; Auth owns credentials; RLS and server-side authorization enforce role and organization boundaries. Realtime subscriptions must be scoped and cleaned up.

## Visible UI Copy

- Use plain language for beginners: say **Activity** or **Tracking**, **Shift** or **Work session**, and **Team** or **Workspace** in visible UI; avoid internal terms such as telemetry, heartbeat, tenant, and organization.
- Use **Clock In** and **Clock Out** for shift actions. Keep headings, labels, buttons, and empty states short; remove helper text that repeats nearby controls or headings.
- Never show raw server/database errors, UUIDs, internal status values, or unnecessary timestamps in normal views. Show a short next step when an action fails.
- Manager navigation is exactly Overview `/manager`, Team `/manager/members`, Reports `/manager/analytics`, Settings `/manager/settings`. New manager features go inside one of these.
- Keep member pages centered on clocking in/out, the live timer, and work history; manager pages on current team activity and quick member invites; admin pages on pending manager decisions.

## UI Presentation

- Use a light slate page background, white surfaces, subtle slate borders, rounded corners, and generous spacing across role dashboards.
- Use the shared app shell (`src/components/dashboard/app-shell.tsx`): a persistent, collapsible left sidebar with grouped links, a compact top bar, and a drawer on mobile. Sidebar links come from each role layout; keep them few and only real routes.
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
- `shift_schedules`, `shift_schedule_days`, `shift_extensions`: A team's working hours, time zone and approved extra time. `shift_scheduler_status`: when the clock-out job last ran. `shift_schedule_requests`: schedule changes waiting for a second person.

| Capability                              | Super Admin                                     | Approved Manager                   | Member                |
| --------------------------------------- | ----------------------------------------------- | ---------------------------------- | --------------------- |
| Organizations and teams                 | Manage                                          | None                               | None                  |
| Approve/reject self-registered managers | Manage                                          | None                               | None                  |
| Assign managers to teams                | Assign approved managers; co-managers supported | None                               | None                  |
| Employee accounts and team management   | **Prohibited**                                  | Manage employees in assigned teams | None                  |
| Employee Team Codes                     | None                                            | Create for assigned teams          | Redeem to join a team |
| Team telemetry, timelines, timesheets   | None                                            | Assigned teams only                | Own data only         |
| Time-audit decisions                    | None                                            | Assigned teams only                | Own requests          |
| Schedule changes that add working time  | Approve or reject                               | Request; approve a co-manager's    | None                  |
| Daily team reports                      | Review                                          | Upload for assigned teams          | None                  |
| Personal work and break sessions        | None                                            | None in the app                    | Own sessions          |

## Non-Negotiable Guardrails

- One Supabase Auth identity per person. Supabase Auth owns credentials; never create a parallel login or credential store.
- Managers must self-register. Never pre-create manager accounts, profile slots, credentials, or placeholders; never assign an unregistered or pending manager.
- A newly registered manager is `pending` and must be blocked from team telemetry, employee data, timesheets, and manager tools until approved. Assignment is allowed only for a registered, approved manager.
- Support multiple approved managers per team and multiple team assignments per manager. Removing an assignment revokes that team's access immediately.
- Super Admin scope is organization/team structure, manager approval and assignment, and executive report oversight. Super Admin has **zero direct employee CRUD, assignment, invitation, or individual telemetry-management scope**.
- Enforce authorization on every protected server route, Server Action, and data operation. RLS must enforce tenant and role boundaries; frontend visibility is never authorization.
- Derive user, role, organization, and team scope from verified server/database state, never request or extension claims. Keep service-role credentials server-only and narrowly scoped.
- Team Codes come from `src/lib/team-code.ts` (8 random characters from a CSPRNG; manual codes are at least 8 long). New teams require manager approval of joiners by default. Exports escape spreadsheet formulas (`src/lib/csv.ts`) and the Super Admin report lists teams and managers only, never Team Codes or employee details; its two team totals are read with the service role after the role check, because row security gives super admins no shifts.
- Keep invitation codes exclusive to employee onboarding. Store only secure hashes; enforce expiration, revocation, and usage limits atomically.
- Preserve event idempotency, extension authentication, privacy controls, and cross-organization isolation.

# Attendance Architecture and Synchronization Rules

Database-authoritative, API-command, event-driven. The dashboard and the browser extension are two clients of one attendance system; neither owns attendance state.

## Source of truth
- `work_sessions` is the only attendance record. A member is clocked in if and only if they have an open session (`active` or `paused`). Never add `is_clocked_in`, a cached shift flag, or any second copy of attendance state in the database, React state, or `chrome.storage` that can override the server.
- Extension storage (`sessionId`, `sessionStatus`, ...) is a cache of the last server answer. It is replaced by the server on every reconcile and never wins a conflict.
- Breaks are `paused` status plus `break_start`/`break_end` events written by the server, never by clients. Break time is derived from them in one shared server function used by every clock-out path.

## Shared attendance commands
- Clock in, clock out, start break, end break, and get current state exist once, as server operations (`/api/v1/sessions/*`), and the dashboard and extension both call them. Do not add a second implementation in a Server Action, client component, or extension.
- Every command: verify the user from the session or bearer token; verify approval and organization membership with `getTrackingAccess`; take user and organization from verified server state, never from the request; verify session ownership; use server timestamps only (`now()` in the database, never a client clock).
- Every command returns the canonical resulting state (the same shape as `GET /api/v1/sessions/current`). Clients show a transition only after the server confirms it. No optimistic attendance UI.

## Transactions, constraints, idempotency
- Transitions run as one database transaction (a Postgres function), not read-then-write from the app. The partial unique index on open sessions per user stays; concurrent clock-ins must resolve to one session.
- Commands are idempotent in two layers. State-based: repeating clock in returns the existing open session, and repeating an identical break transition or clock out returns the settled state. Key-based: the optional `idempotency_key` (a client UUID, reused for every retry of one user action) is recorded in `attendance_commands` (user, key, operation, request fingerprint, result, created_at). The same key and operation replays the stored result; the same key with a different operation or payload returns a 409 conflict. Only committed results are stored, and rows older than the retention window (7 days) are cleaned up. Clock out without an open session is a 409, never a second time entry.
- Never silently close another open session (and never discard its hours) to make a new clock-in succeed. A time entry is created exactly once per completed session.
- Clients must not write attendance fields (`status`, `started_at`, `ended_at`) directly, and event ingestion must not accept attendance event types (`break_*`) from clients.

## Implementation rules
- One shared server-side attendance service (`src/lib/attendance/`) holds authorization, error mapping, and response shaping. `/api/v1/sessions/*` (extension contract) and the dashboard Server Actions are thin adapters over it. Neither contains transition rules or break math.
- All transition logic lives in Postgres functions called through the service: one transaction per command covering the state change, break events, the `time_entries` row, and the stored idempotency result. Break time is computed by one SQL function; no TypeScript copy.
- Concurrency: every command first takes a per-user transaction advisory lock (`pg_advisory_xact_lock`), because `SELECT ... FOR UPDATE` cannot lock a session that does not exist yet. The partial unique index on open sessions stays as the final guard.
- Function security: attendance functions are `SECURITY DEFINER` with `SET search_path = ''` and fully qualified names, take no user or role argument, require a non-null `auth.uid()`, re-check approved membership and organization for that user, `REVOKE ALL ... FROM PUBLIC, anon` and `GRANT EXECUTE` to `authenticated` only. They are the only writers of `work_sessions`, attendance `time_entries`, and `break_start`/`break_end` events. Clients get no write policies or grants on those, and the database (not only the ingestion route) rejects client-written `break_*` events.
- Audit: every attendance command records employee, actor, operation, session, source (`dashboard`, `extension`, `api`, `manager`), and outcome (`applied`, `noop`, `replayed`, `rejected`) in the append-only `attendance_audit`. Refusals and invalid transitions are returned as `{ok:false, code}`, never raised, so their audit rows commit. Refusals for unverified workspaces are stored with a NULL organization so other workspaces' managers never see them.
- Retries: a key already used (remembered in `attendance_audit`) whose short-lived record expired is refused with `idempotency_expired` instead of being treated as a new request. A new intentional action uses a new key. A clock-out addressed by session id is always answered from durable state.
- Manager corrections: managers decide entries (`attendance_review_entry`) and correct durations only through `attendance_adjust_entry` (required reason, old and new values audited, timestamps never changed). Clients cannot write attendance columns on `time_entries` (trigger from migration 00021). Never reintroduce direct table writes for these.
- Stale responses: attendance responses carry a per-user monotonic `revision` (table `attendance_versions`, bumped by a trigger on every `work_sessions` write, so it also orders shift A -> no shift -> shift B) and the server `asOf`. There is no per-session revision. Clients apply a response only if its revision is higher (equal: later `asOf`); the latest request wins; Realtime payloads are never applied. Dashboard rule: `src/lib/attendance/freshness.ts`; extension rule: `isNewerAttendance` in `sync-engine.js`; both are tested against the same cases.
- One idempotency key per intentional user action, reused only while the outcome is unknown (`src/lib/attendance/action-keys.ts`).
- A worker has no reliable `online` event: the extension detects reconnect from its own first successful request and reconciles on startup, install, token refresh, reconnect and every alarm tick.
- Each queued event carries `user_id`, the account whose token was stored when it was recorded. It is uploaded only with a token of that account (`authedFetch(..., userId)` checks the token it puts in the header) and never reassigned; other people's events wait, at most 24 hours. The stored shift is stamped with `shiftUserId`. `events/sync` stores nothing for a shift that is not the caller's.
- Event ingestion drops disallowed event types and still answers 200 with a `rejected` count. A 4xx would make the extension queue retry the same event forever. Ticks recorded during a break or after the end of their shift are dropped the same way (`src/lib/activity-window.ts`; `sent_at` corrects a wrong computer clock). Only `active_tick` and `idle_tick` are allowed from clients; migration 00022 also makes the database refuse client `break_*` inserts (restrictive policy) and all client writes to `work_sessions`. Rollback: `supabase/rollbacks/00022_attendance_write_lockdown.down.sql`.
- `/api/health` returns 503 until `attendance_ready()` (migration 00020) reports the attendance functions exist and are callable. Apply order: 00020, deploy app, then 00021 and 00022.
- Migrations are expand/contract: add functions and tables first, ship the app, then remove old write access. Never delete or merge historical attendance or payroll records automatically; a unique constraint that would fail on existing duplicates stops with a report for a human decision.

## Worked hours
- Recorded shifts count unless a manager declined them; manual entries count only once approved. The rule lives in `countsTowardHours` (`src/lib/work-hours.ts`) and `attendance_daily_hours` (migration 00028). Never filter totals by `approval_status = 'approved'` alone. The review queue holds manual entries only.
- Totals per day come from `team_daily_hours` / `team_hours_today`, which take breaks off and split shifts at midnight on the team's clock (`team_timezone`). Never compute worked time as end minus start in TypeScript.

## Scheduled shift ends (migrations 00027 to 00034)
- `shift_boundary` decides when a shift ends (schedule or approved extra time). `attendance_close_due_shifts` runs each minute through `pg_cron`, and every attendance command and state read closes a due shift first. The recorded end is the boundary, never the time of the check. Clients never end a shift because of a schedule; they only re-read the state.
- With an enabled schedule, clocking in needs a scheduled shift, extra time, or an extra shift a manager approved (`shift_extra_approve`: another person, start, end, reason, audited). On a day off it is refused with `day_off`. An extra shift is a `shift_extensions` row with `starts_at`; without one the row is extra time. Teams without an enabled schedule are never restricted.
- With an enabled schedule every shift has an end: one that nothing covers (open when the schedule was turned on or changed) ends with the next scheduled one, and an automatic end after more than 16 hours is flagged `long_shift`.
- No schedule, or a disabled one, means no automatic end. Never add an arbitrary maximum shift length that closes shifts.
- Managers end, correct, take out or extend work only through the audited functions (`attendance_manager_close`, `attendance_adjust_entry`, `attendance_review_entry`, `shift_extension_grant`, `shift_extra_approve`, `shift_extension_cancel`), always with a reason except cancelling. Nobody does this for themselves.
- Nobody gives themselves working time through the schedule (00032). `shift_schedule_save` applies at once only what takes time away or turns a schedule on. Longer or moved hours, a new day, another time zone and turning it off become a `shift_schedule_requests` row, and nothing changes for anyone until another approved manager of that team, or a super admin, decides it with `shift_schedule_decide`. Never the requester. One waiting request per team; it lapses when the schedule is saved again or the requester stops managing the team. A change that cannot be proven to add nothing must wait.
- A schedule change never moves an open shift to a later scheduled end (`work_sessions.schedule_end_cap`, read by `shift_boundary`), unless an approved change lengthens the shift of that same day. Approved extra time still counts.
- A scheduled time means the first moment the team's clock reaches it (`shift_local_instant`, 00033): a skipped time is the clock jump, a repeated one the first of the two. Never turn a schedule's local time into an instant with `AT TIME ZONE` alone.
- A schedule save holds the team's schedule lock exclusively; every `attendance_command` takes it shared (`shift_schedule_share`, 00034) before its member lock, never after. Never rely on a list of members to keep a clock-in out of a save, and never let the schedule rules depend on a trackability check that is read again later.
- 00034 replaces `attendance_command` (00030).
- Rollbacks run newest first and refuse the wrong order. 00027 and 00030 refuse to run again while 00032 is applied. 00033 replaces `shift_occurrences` (00027).
- 00032 replaces `shift_boundary` (00030) and `shift_schedule_save` (00027): run it again after either of those.
- 00030 replaces functions of 00027 and 00028: change them in a new migration, and never re-run those two without 00030. 00031 deletes only the `cron.job_run_details` rows of the two `trackme-*` jobs that are older than 30 days.
- Managers are not people whose shifts TrackMe monitors: no manager page offers clock in/out, breaks or shift notes. `TimeTracker` is for member pages only. Managers see and manage their team's attendance, and older records of their own stay readable (read only) on their member page.
- The server rules for a manager's own shift are unchanged (team of the open shift, nobody approves their own extra shift or extra time), because such shifts exist in older data.
- `manager_remove_member` deletes only the membership row. Accounts, shifts, entries and audit rows stay.
- Shift notices come from `endsAt` and `autoClosed` in the server's answer, once per shift. The rule exists twice (`shift-notices.ts`, `dueShiftNotice` in `sync-engine.js`) and is tested against the same cases. The extension needs `notifications` only for these two messages. A browser can turn an updated extension off until that permission is accepted: never tell people that declining it has no effect on tracking.
- Only approved managers of the team and super admins read or add `daily_reports` (restrictive policies, 00035). The file stays in the row; never move it to a public bucket.
- What is kept and what deleting an account removes is in `docs/DATA_RETENTION.md`, proven by `src/tests/db/privacy.db.test.ts`. Change both with `/privacy`.
- Daily report files are opened through `/api/v1/manager/reports/[id]`; lists never select `file_url`.

## Realtime is a notification, not data
- Flow: client sends command, server persists, server returns canonical state, other clients are notified by Realtime, they re-fetch authoritative state. Never apply a Realtime payload as the new truth.
- Realtime can drop. Every live view also reconciles by polling (visible tabs) and on focus, reconnect, and startup. Notifications may be duplicated or reordered, so handling must be safe to repeat.
- Subscriptions are scoped by organization, RLS-filtered, debounced, and removed on cleanup.

## Attendance is separate from monitoring
- Attendance: is the member clocked in. Monitoring: is the extension collecting and syncing activity. A missing, disconnected, or failing extension never changes attendance and never clocks anyone out.
- States: clocked in + extension connected = monitoring active; clocked in + extension disconnected = attendance active, monitoring unavailable; clocked out = no monitoring either way. The UI states these separately in plain language.

## Extension and service-worker rules
- The extension connects itself from the signed-in website (`bridge.js`, `createWebLink`, `/api/v1/extension/grant`). Only members. A browser connects by itself only with a registered device key (`lib/extension-device.ts`); a new, reinstalled or disconnected browser needs the person's click on the disclosure. Every route that starts an extension session takes `websiteSession` (`lib/website-session.ts`): cookie only, password sessions only. Tokens, keys, the verifier and the server address go through `createVault`, never plain `chrome.storage.local`. The page is trusted only for "who is signed in" and the click. See `docs/DEPLOYMENT.md`.
- Monitoring starts only after the server confirms an open, `active` session, and stops when the server reports none or a break. Reconcile on browser start, service-worker wake, token refresh, reconnect, and every alarm tick. Keep no authoritative state in memory: the worker can be suspended at any time.
- Register listeners synchronously at top level. Use `chrome.alarms` (not timers) as the wake-up, and do not recreate an existing alarm on every wake.
- The extension follows the person's open shift, not the team picked in the top bar. A manager's shift is in the team selected at clock-in; `events/sync`, `sessions/current` and `auth/status` use that team while they still manage it, and otherwise store nothing. Never file activity under another team than its shift's. Members keep their one team.
- The offline queue keeps event order and UUID idempotency keys. Each event carries the session it was recorded in and uploads under that session, even after clock out. Events are removed only after server confirmation.
- If the extension offers clock in/out, it calls the same `/api/v1/sessions/*` endpoints and renders the returned state. Currently the extension is monitoring-only; do not add attendance buttons without this rule.

## Security
- The extension never receives a Supabase token: session minting and refresh seal them (`lib/extension-token.ts`), and only routes using `extensionCaller`/`openToken` accept them. Never return a raw token to the extension, and add to that list only what tracking needs.
- RLS stays on every table. Approved-member checks, organization isolation, bearer-token pairing, and session ownership checks are enforced on the server for every command and ingestion call. Never trust organization, user, or session IDs sent by the browser.
- Service-role credentials stay server-only and are not used to bypass these checks for client requests.
- API roles can never change their own `profiles.role`, `approval_status` or `is_pending_signup`, and only a super admin writes non-`member` `organization_members` rows (migration 00023: trigger and restrictive policies). Legacy manager-slot functions (`claim_preapproved_manager`, `provision_manager_slot`) are dropped; never recreate them. TRUNCATE is revoked from API roles.
- A `member` row in `organization_members` changes only through the SECURITY DEFINER functions (00036): `manager_set_member_approval` answers join requests, `manager_remove_member` takes an approved member out. No direct update or delete, not even for a super admin, who writes manager rows only. The trigger `membership_end_shift` ends the open shift, pays it once and audits it whenever an approved membership goes away. Never add another path.
- 00036 replaces `get_user_role` (00001), `manager_set_member_approval` (00016), `profiles_protect` (00023) and `organizations_protect` (00024): change them in a new migration. Its rollback runs before any older one.
- `scripts/test-release-00036.sh` runs the rollout SQL of `docs/DEPLOYMENT.md` in a container. Change that SQL only together with a run of it.
- Registration and login helpers (`join_org_by_team_code`, `verify_team_code`, `get_email_by_username`) are service-role only (migration 00024); the server passes the user id from its own sign-up result, never a client value, and never returns the resolved email. Only a super admin creates organizations. Managers invite by email (`invite_member_by_email`); the invitee accepts, so nobody is enrolled silently. Failed or repeated attempts (login, Team Code checks, registration, code changes, invites, extension pairing) are counted by `rate_limit_hit` through `src/lib/rate-limit.ts`.

## Loading and failures
- A Server Action that rejects without a catch replaces the whole page with the error screen. Catch it and show `actionFailureMessage(err)` (`src/lib/action-error.ts`) first thing: it hands redirects back to the router, so a success never looks like an error.
- Pages: `loading.tsx` with a skeleton from `page-skeletons.tsx`. Buttons: `Button loading`, on the pressed button only. Links and forms that stay on the same page: `LinkLabel` and `SubmitButton` (`src/components/ui/pending.tsx`). No timers and no full-screen overlays.

## Speed rules
- Pages and layouts take the user, role and team from `src/lib/request-session.ts` (React `cache()`, one request only). Server Actions and routes check for themselves. Never cache user data across requests, and keep `getUser()`.
- Links in live lists and the sidebar use `IntentLink`: every prefetch runs the sign-in and role checks.
- Read rules of `time_entries`, `work_sessions` and `activity_events` look up teams once per query (00038, replaces those policies of 00001). Change them in a new migration, and keep `src/tests/db/rls-once-per-query.db.test.ts` passing.
- `vercel.json` (`sin1`) and the location text on `/privacy` change together, in one deployment.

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
