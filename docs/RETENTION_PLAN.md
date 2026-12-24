# Retention plan (proposal, not built)

Status: waiting for the owner's approval. Nothing here is implemented: no migration, no job, no deletion.
What happens today is in [DATA_RETENTION.md](DATA_RETENTION.md).

## How fast it grows

Measured on a local PostgreSQL: one activity row takes about 530 bytes with its indexes. The extension sends about 1,400 rows
in an 8-hour shift, so one person adds about 0.7 MB a working day. The Supabase Free plan allows 500 MB for the whole database.

| People | A working day | Free plan full after | Kept at 90 days (about 64 working days) |
|---|---|---|---|
| 5 | 3.5 MB | about 140 working days | 225 MB |
| 10 | 7 MB | about 70 working days | 450 MB |
| 25 | 18 MB | about 28 working days | 1.1 GB |

Daily report files come on top (they are stored in the row, one third larger than the file). So above about 10 people 90 days
do not fit the Free plan: use the Pro plan or a shorter period. **Until this is decided**, look at the size once a week (read only):

```sql
select pg_size_pretty(pg_database_size(current_database())) as database,
       pg_size_pretty(pg_total_relation_size('public.activity_events')) as activity,
       pg_size_pretty(pg_total_relation_size('public.daily_reports')) as reports;
```

At 350 MB, upgrade the plan or start with the activity rule below. Do not delete activity by hand: breaks are stored in the
same table, and deleting them changes people's hours.

## Rules

| Data | Kept | Clock starts at | What the job deletes |
|---|---|---|---|
| Browser activity | 90 days | `activity_events.recorded_at` | Only `active_tick` and `idle_tick` rows |
| Shifts, breaks, hours | 3 years | `work_sessions.ended_at`; for time added by hand, `time_entries.ended_at` | Finished shifts, with their hours and breaks |
| Daily reports | 1 year | `daily_reports.created_at` | The row, which holds the file |
| Invitations | 90 days | `expires_at` | See decision 4 |
| Attendance log | 3 years | `attendance_audit.created_at` | The row. Personal details are reduced earlier, see below |

Two kinds of record are not in the approved defaults and need a rule (decision 5): extra time (`shift_extensions`) and
decided schedule changes (`shift_schedule_requests`). Proposed: 3 years, like shifts, because they explain the hours.

## Records that cannot simply be deleted

| Record | Why | Handling |
|---|---|---|
| **Breaks** (`break_start`, `break_end`) | They are rows in `activity_events`. Deleting all activity after 90 days would set every older break to 0, and would move hours between days for shifts over midnight. In a test, a shift worth 4 h + 2 h became 3 h + 3 h | Never part of the 90-day rule. They go with their shift |
| Open shifts (`active`, `paused`) | Live attendance | Never deleted, whatever their age |
| Time added by hand that is still waiting for a decision | Hours someone may still be owed | Kept until decided; the job reports how many there are |
| Attendance log younger than 3 years | It is the evidence for every correction. It also supplies the names of removed members in reports | Database keeps refusing |
| Waiting schedule changes | Still in use | Never deleted while `pending` |
| `attendance_versions` | Counts up per person. If it restarted, dashboards and extensions would ignore new answers as old | Kept while the account exists |
| Anything under a legal hold | Dispute, inspection or claim | Skipped by every rule |

Deleting a shift also deletes its hours, breaks and remaining activity (foreign keys). That is wanted at 3 years, and it is
why nothing may delete a shift earlier.

## Conflict to settle first: deleting an account

Deleting a user in Supabase removes their shifts and hours **at once**, and a manager's daily reports with them. That breaks
the 3-year and 1-year rules, and the database cannot stop it today. Deleting a team does the same for everyone in it.

Proposed: replace "delete the user" with **close the account**.

1. End an open shift, end the memberships, block sign-in and end all sessions.
2. Delete activity, extension codes and invitations at once.
3. Keep name, shifts, hours and log until their own period ends. Payroll records need a name.
4. When the last shift is gone, delete the profile and sign-in, and strip the person from the log.

A database guard refuses to delete an account or team that still has records inside their period or under a hold.

## Attendance log: less personal data

The log holds account ids (`user_id`, `actor_id`), and in `detail`: a typed reason or note, the name of a removed member, and
sometimes the id of a team someone claimed.

| When | Change |
|---|---|
| While the person has shifts on record | None. It is evidence and must stay readable |
| Closed account whose last shift was deleted | Replace the account id everywhere in the log with one random id, not written down anywhere. Remove `name`, `reason`, `note` and `claimed_organization_id`. Keep action, times, durations and result |
| After 3 years | Delete the row |

Typed reasons can hold health or family details. Managers should be told not to write them there.

The two exceptions to "append only" stay narrow. The trigger allows a delete only for rows older than 3 years, and an update
only for exactly the fields above, and both only inside the owner's retention functions. The service role stays refused.
Reason: whoever holds the server key must not be able to change the log.

## Legal holds

- New table `retention_holds`: person or team, reason, who placed it, when, when released. Rows are never deleted.
- Every rule and "close account" check it in the same statement that deletes, so a hold placed during a run counts.
- A hold on a person also covers log rows where they acted, and daily reports of their teams, since a report can name them.
- Placed and released by the operator only, through the database. Managers and Super Admins get no access: a hold
  is about individual employees, which is outside the Super Admin's scope.
- A hold stops deletion only. It gives nobody new access to the data.

## How it would run

The numbers are the next free ones, after 00038.

- **00039, no deletion:** `retention_holds`, `retention_runs` (date, rule, row count, error; no personal data), an index on
  activity time for ticks, and `retention_preview()`, which only counts what each rule would delete.
- **00040, deletion:** one function per rule and the changed log trigger, each rule off until switched on. Not callable by any
  API role. Rollback removes the jobs and functions and restores the strict trigger. **It cannot bring deleted rows back.**
- `pg_cron` at night, as its own job, so it can neither delay nor stop the job that ends shifts. Small batches with a time
  limit. One failing rule does not stop the others.
- Order: activity, reports, invitations, shifts, then the log. A log row is always newer than its shift, so the shift goes first.
- **Backups** still hold deleted rows until they expire. After restoring one, run the rules again before opening the app, and
  re-enter holds placed since the backup.

The app needs one change: Reports > App usage and a member's activity can be asked for up to 366 days. Before activity
deletion starts, they must say "Activity is kept for 90 days" instead of showing low or empty numbers as if they were complete.

## Steps

1. Owner decides the points below; a lawyer confirms the periods.
2. Build 00039 and the app message. Tests, then `retention_preview()` on a copy of the live data. Owner reviews the counts.
3. Publish the new privacy text and tell existing users before anything is deleted.
4. Take a backup. Apply 00040. Switch on activity first, watch a week, then reports and invitations, then shifts, then the log.
5. Build "close account" before the first deletion request is handled.

Tests needed: each period one minute before and after its limit; hours, breaks and midnight shifts identical before and after the
activity rule; open, waiting and held records survive; hold placed during a run; one rule failing; API and service roles refused;
log still refuses every other change; job repeated or stopped half way; other teams untouched; rollback.

## Decisions for the owner

1. **Are 3 years enough where your customers employ people?** Some countries ask for longer for pay or working-time records.
   The period must be the longest one that applies. Needs legal advice.
2. **Close account instead of delete account?** Recommended: yes. Otherwise the 3-year rule does not hold.
3. **Log of a closed account:** strip personal details once the last shift is gone (recommended), or keep unchanged for 3 years?
4. **Invitations:** 90 days for expired ones only, or also for accepted, declined and withdrawn ones? Recommended: all of
   them, because each holds an email address. An unanswered invitation often stays marked `pending` after it expires, so the
   rule goes by date and not by status.
5. **Extra time and decided schedule changes:** 3 years, like shifts? Recommended: yes.
6. **Reports of a manager who leaves:** keep for the rest of the year (recommended; follows from decision 2), or delete at once?
7. **Who may place a hold**, and who is told?

## Privacy policy changes

Publish these with step 3, not before: today nothing is deleted, so the present text is the true one.

| Section of `/privacy` | Now | Change to |
|---|---|---|
| How long it is kept | "not deleted automatically ... no time limit today" | The five periods. Add: deletion runs nightly, so it can take a day longer; backups keep copies for a further [period] |
| How long it is kept: leaving a team | "Leaving a team does not delete your records" | Add: they are deleted when their period ends |
| How long it is kept: attendance log | "no time limit. The database refuses to change or delete it" | Kept 3 years, then deleted. It cannot be edited; personal details are removed earlier for closed accounts |
| How long it is kept: invitations | "have no time limit either" | 90 days after they expire |
| How long it is kept (new) | - | We may keep records longer when a legal claim or duty requires it |
| How it is processed | - | Older activity is not in app usage or productivity figures |
| Your choices: deleted with an account | Lists shifts, breaks, hours, extra time and a manager's reports | Only activity, extension codes, invitations and access are deleted at once. Shifts and hours stay until 3 years, reports until 1 year |
| Your choices: not deleted | "We cannot delete these" | Attendance log: personal details removed when your last shift is deleted; the rest is deleted after 3 years |

The disclosure shown before connecting, the extension popup and the store listing name no period and stay correct. Tests that
hold the present wording: `src/tests/privacy.test.tsx` and `src/tests/db/privacy.db.test.ts`.
