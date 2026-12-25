# Data retention and deletion

What the code and the database do today. `src/tests/db/privacy.db.test.ts` checks the deletion part against a real
PostgreSQL. `/privacy` says the same in plain words; change them together.

## How long data is kept

| Data | Kept | Removed by |
|---|---|---|
| Activity (`activity_events`: app, host name, page title, active or idle) | No limit | Deleting the account or the team |
| Shifts and breaks (`work_sessions`), hours (`time_entries`) | No limit | Deleting the account or the team |
| Extra time and extra shifts (`shift_extensions`) | No limit | Deleting the account or the team |
| Daily reports (`daily_reports`, the file is in the row) | No limit | Deleting the team, or **the account of the manager who uploaded it** |
| Attendance log (`attendance_audit`) | No limit | Nothing. Triggers refuse update, delete and truncate for every role |
| Email invitations (`team_invitations`) | No limit; they stop working after 7 days | Deleting the team, or by hand |
| Retry records (`attendance_commands`) | 7 days, cleared at the person's next attendance action | Also with the account |
| Attempt counters (`rate_limits`, network address hashed) | About a day, cleared during later attempts | - |
| Extension codes (`extension_pairing_codes`, hash only) | Used ones: no limit. Unused ones: until the person asks for a new code | Also with the account |
| Time you first agreed to tracking on the website (`app_metadata` of the sign-in account) | With the account | Also with the account |
| Connected browsers (`extension_pairing_codes`, hash of a per-browser key, marked used) | Until Disconnect in that browser reaches the server | Also with the account |
| Unsent activity in the browser | 24 hours, then deleted the next time the extension runs | Removing the extension |
| Job history (`cron.job_run_details`) | 30 days, no personal data | - |
| Database backups | None scheduled (Supabase Free plan). Copies made by hand stay until deleted | Deleting the copy |

Removing someone from a team deletes only the membership. Their account, activity, shifts and hours stay.

## Deleting an account

There is no button. An operator deletes the user in Supabase (Authentication > Users). The database then removes the
profile, memberships, activity, shifts, breaks, hours, extra time, connection codes and, for a manager, every daily
report they uploaded. Export reports you must keep first.

What stays:

- `attendance_audit`: account id, times, reasons, old and new values, and the name if the person was removed from a team.
- `team_invitations`: the email address, and the ids of who invited and who answered. An operator can delete these rows.
- The person's id as the one who decided: `shift_schedules`, `shift_schedule_requests`, `shift_extensions`.
- Text about the person inside a daily report uploaded by someone else.
- Copies of the database made by hand, until they are deleted.

## Decisions for the owner

None of these has a value in the code, and none was invented. Until they are decided, the policy says "no time limit".

1. **Activity.** How long to keep app names, host names and page titles. This is the most sensitive data and grows the
   fastest. A limit needs a scheduled job.
2. **Shifts and hours.** How long attendance and payroll records must be kept. Local law often sets a minimum.
3. **Attendance log after an account is deleted.** Keep it as it is (the policy says so), or remove the name and account
   id. The second needs a migration, because the log refuses every change today.
4. **Daily reports.** A time limit, and whether they should survive the deletion of the manager who uploaded them.
5. **Invitations.** Whether to delete answered and expired ones, and when.

Decided: copy and deletion requests are answered within 30 days. There are no scheduled backups (Supabase Free plan).
