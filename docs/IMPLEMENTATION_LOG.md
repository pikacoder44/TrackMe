# Implementation log: core product (December 2026)

A history of what was built and why. Sections are in the order of the work and keep their original details; where a later
decision replaced an earlier one, the entry says so.

**State on December 24, 2026**

| Part | State | How it is known |
|---|---|---|
| 00026 to 00035 | In production | Reported by the owner: 18 of 18 checks passed |
| 00036 | In production | All 8 verification checks passed |
| 00037 | In production | Six indexes checked: present, valid, matching the file |
| 00038 | In production | Three read rules and `get_user_org_ids()` checked |
| Migration history of the hosted project | **Not verified** | The checks above looked at structures only |
| App `e5e05e6` | Was deployed to production | Recorded at that release |
| Speed and sign-in pass, manager role and loading feedback | Not deployed | Not in `main` |

Never run these migrations again. Release steps: `docs/DEPLOYMENT.md`, step 6.

## Decisions

| Topic | Decision |
|---|---|
| Hours | Recorded shifts count unless declined. Manual time counts after approval. Rule: `src/lib/work-hours.ts`; SQL twin: `attendance_daily_hours` (00028). |
| Hours today | Counted in the database (`team_hours_today`): breaks off, open shifts included, split at midnight on the team's clock. |
| Time zone | The schedule's time zone, also while the schedule is off. UTC until a team saves one. |
| Scheduled end | `pg_cron` each minute, plus on the member's next request. Always recorded at the scheduled time, never at the time of the check. |
| Clocking in | With a schedule: from 2 hours before the start until the end, with extra time, or for an extra shift a manager approved. Otherwise refused. |
| Day without a shift | Needs an extra shift: approved by a manager for one member, with a start, an end (24 hours at most, up to 31 days ahead) and a reason. It ends by itself. It cannot overlap a scheduled shift. |
| Shift that nothing covers | Only possible if it was open when the schedule was turned on or changed. It ends with the next scheduled one. After more than 16 hours it is marked for the manager to check. |
| Cron history | A separate daily job keeps 30 days of `cron.job_run_details` for the two TrackMe jobs only (00031). |
| Manager's own attendance | **Current: managers have no clock-in, breaks or shift notes of their own.** Older records of their own stay, count in reports and are read only; a co-manager changes them. Replaced: Overview used to have the member tracker for the selected team. |
| Manager's own extra shift | Never self-approved: still enforced by the database, for shifts in older data. Replaced: the note about it on the Team page is gone with the manager's own clock-in. |
| Changed hours | A schedule saved after a shift should have ended applies from when it was saved. Worked time is never taken back. |
| Extra time | Granted by a manager, not for themselves, one at a time, at most 24 hours ahead, with a reason. |
| Taking an entry out | Undecided entries are declined (final). Approved ones are corrected to zero, because decisions are final. |
| Removing a member | Deletes only the membership row. The name is kept in the audit row so old hours still have an owner. |
| Notices | From the server's answer only. Deduplicated per shift: `localStorage` (dashboard), `chrome.storage.local` (extension). |
| Daily reports | Lists never load the file. `/api/v1/manager/reports/[id]` sends it as a download to managers of that team only. |

## Phases

1. Hours rule, hours today: done.
2. Schedule, automatic clock-out, notices, extra time: done.
3. Corrections, ending shifts, records, history, removal, exceptions: done.
4. Daily report history, four sections (Overview, Team, Reports, Settings), unused chart code removed: done.
5. Checks: see the hand-over message for counts.

## Where things are

- Database: `supabase/migrations/00027` to `00034`, rollbacks beside them, tests in `src/tests/db/shift-schedule.db.test.ts`.
- Manager actions: `src/lib/attendance/manage.ts`, `src/app/manager/members/actions.ts`, `src/app/manager/settings/actions.ts`.
- Pages: `src/app/manager/{page,members,members/[id],analytics,settings}`.
- Notices: `src/lib/attendance/shift-notices.ts`, `src/components/dashboard/use-shift-notices.ts`, `extension/sync-engine.js`.
- Browser tests: `shift-schedule`, `manager-records`, `current-activity` in `src/tests/e2e`.

## Pre-production audit: defects fixed

- A shift started on a day off had no end while a schedule was on, and stayed open for ever. It now ends with the next scheduled shift.
- An automatic end after more than 16 hours was not marked as unusually long, unlike a normal clock-out.
- One team with an unreadable schedule, or one member whose lock was held, stopped the automatic clock-out of every team.
- 00029 could create its job without 00027; the job would then have failed every minute.
- The Super Admin export reported too few hours when a page of entries could not be read. It now fails.
- The deployment guide said that rolling back 00027 deletes schedules. It does not.

## Release of 00026 to 00035

Done: the migrations are in production (`docs/PRODUCTION_CHECKLIST.md`). The extension is now at 1.1.1; its Chrome Web Store release is described in `docs/DEPLOYMENT.md`, step 7.

## Extension and managers with several teams

The extension did not track a manager's shift that ran in any team but their first one. The sync route would also have filed such activity under the first team. Activity now follows the shift's team (`events/sync`, `sessions/current`, `auth/status`). It is a server change only: the published extension does not need an update, and attendance records are not touched.

- A manager with no open shift is not tracked, whichever team is selected. Since managers no longer clock in, this matters only for shifts in older data.

## Schedule changes need a second person (00032)

A manager could widen or switch off their team's schedule, clock in, and put it back. Changes that could add working time now wait for another manager of the team or the Super Admin (Settings, and the admin page). Also fixed: removing a day while someone was clocked in moved their end to the next scheduled shift.

- A team with one manager waits for the Super Admin for any longer hours.
- A co-manager approving a change also widens their own hours. This is intended.
- Nobody is notified of a waiting request; it shows in Settings and on the admin page.

## Release checks (00033)

- Daylight saving: a skipped end time was read an hour later than the jump allows, and a repeated one as its second occurrence, so a shift could run past its end. Fixed in 00033.
- Rollback files now refuse the wrong order, and 00027 and 00030 refuse to run over 00032. The 00030 rollback clocks out anyone left on a cancelled extra shift.

## Clock-in racing a schedule save (00034)

Reproduced two faults: someone added to a team during a save clocked in under the old hours, and an approval landing in the middle of a clock-in skipped the schedule rules. Every command now holds the team's schedule in shared mode, and the rules no longer depend on the first membership check.

## Hardening pass (00036 and 00037, both in production)

- State: 00036 was applied to hosted Supabase on December 24, 2026, and the application commit `e5e05e6` was deployed.
- Database: the gaps listed in `docs/DEPLOYMENT.md`, "Access hardening".
- Privacy: app name and window title are no longer sent to a manager's browser for offline or on-break people, and
  full addresses in Chrome's title-less pages are reduced to the host, in the extension and on the server.
- Extension: the stored sign-in is sent only to the server that issued it.
- Lists longer than 1,000 rows were cut silently (member history and export, 12-hour activity, review count).
- Admin report downloads use the app's download route instead of the stored address, and lists no longer load files.
- Database error text is no longer shown to users; pages that fail to load show a retry screen.
- Member status: a manager could reject or delete an approved member's row directly, with no reason, no audit row and the
  shift left running. Rows of members now change through the functions only, and losing a membership in any way ends the
  open shift (`membership_end_shift`).
- Activity recorded during a break or after the end of a shift is dropped by `events/sync`. Upload requests carry
  `sent_at`, so a wrong computer clock is allowed for. Builds that do not send it are judged by their own clock.
- The super admin's workspace report always said 0 hours: row security gives super admins no shifts. The two team totals are
  now read by the server after the role check, and nothing about single people is added.
- Browsers refuse to show TrackMe inside another site, and refuse `<base>` and plug-ins (CSP). There is no `script-src`: it needs a
  nonce on every page, which would turn off static pages.
- Indexes for the dashboard queries (00037), measured before and after.
- `scripts/test-release-00036.sh` runs the rollout SQL of `docs/DEPLOYMENT.md` on real Supabase PostgreSQL images.

Not changed, owner decisions:

- Manager sign-up does not verify the email address.
- Members can read their team's Team Code through the API.
- Activity and report files are kept without limit and live in the database. Growth and a proposal: `docs/RETENTION_PLAN.md`.
- Sign-in stays limited to 10 attempts per name in 15 minutes, so someone can lock a known name out for that long.

## Manager role and loading feedback (not deployed, no migration)

- Managers no longer clock in: "Your attendance" on Overview, "Your own shifts" on Team and the links to them are gone.
  Database rules, API and recorded shifts are unchanged. A manager's shift that is still open at release has no button to
  end it: a co-manager ends it on that person's page, or their schedule does.
- Every form reports a dropped connection in place; before, many replaced the page with the error screen. An outage, a lost
  connection and a tab from before an update have different messages.
- The pressed button, filter, tab, page link or team switch shows progress. Skeletons match the pages they stand in for.

## Speed and sign-in pass (app not deployed, 00038 in production)

- A successful login or registration no longer flashes "Could not reach the server": the redirect of a Server Action
  rejects its promise, and the forms now pass it on to the router (`unstable_rethrow`). Outages have their own message.
- Pages look up the person, role and team once per request (`src/lib/request-session.ts`, React `cache()`, never shared
  between requests) and ask independent questions together.
- Links prepare their page on hover or focus only (`IntentLink`). Live pages refresh at most every 10 seconds for activity,
  after 1 second for shift changes, and not in hidden tabs.
- Charts load when shown. Work history shows 50 entries per page; the CSV still holds all of them.
- `vercel.json` moves the functions to Singapore, next to the database. The privacy text changes in the same deployment.
- 00038 reads the caller's teams once per query in three read rules.
