# Production release checklist (migrations 00026 to 00035: done)

> **00036 is applied too (December 24, 2026): do not run it again. 00037 and 00038 are not applied and optional. For the next deploy
> follow [DEPLOYMENT.md, "Access hardening"](DEPLOYMENT.md#access-hardening-migrations-00036-and-00037), from step 5,
> instead of steps 6 and 7 here.** Steps 0 and 8, and "If something fails" for the older migrations, still apply.

**State on 2026-12-24:** migrations 00026 to 00035 are applied to the hosted project. The owner reported 18 of 18 checks
passed, from a private script that is not in this repository. **Do not run the migrations again.** Skip steps 2 and 4.

To check the hosted database again, use only what is in this repository: step 5 below for 00026 to 00035, then
[step 4 of "Access hardening"](DEPLOYMENT.md#step-4-verify-00036-passed-8-of-8-supabase) for 00036. The files they check
are in `supabase/migrations/`.

Every query is run by you in the Supabase SQL editor. Queries marked "read only" change nothing. Background for each migration is in
[DEPLOYMENT.md](DEPLOYMENT.md). Do not run 00020 to 00025 again.

**Read before starting:** if your host builds automatically when `main` is pushed (check the Vercel project settings),
a push is a deploy. Finish step 0 before you push.

## 0. Before the release day

- [ ] Settle [PRIVACY_INFO_NEEDED.md](PRIVACY_INFO_NEEDED.md): set the effective date on deploy day.
- [ ] Decide the open points in [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md).
- [ ] Tell managers: an updated extension that was loaded from a folder can be turned off by Chrome until the new
      notification permission is accepted, and records nothing until then.

## 1. Backup

The Supabase Free plan has no scheduled backups, so your own copy is the only one.

- [ ] Take a copy, from a trusted machine: `pg_dump "<connection string>" -Fc -f trackme-before-00026.dump`.
      It holds personal data: store it encrypted, not in this repository, and delete it when the release is stable.

## 2. Check the hosted state (read only) - done, before the migrations

```sql
show server_version;                                          -- tested: 15.8 and 17.4
select public.attendance_ready();                             -- true
select to_regclass('public.team_invitations') is not null as has_00024,
       to_regclass('public.rate_limits') is not null as also_00024;        -- true, true
select count(*) from pg_policies
where tablename = 'activity_events' and policyname = 'Clients write only valid activity ticks';  -- 1 (00025)
select to_regclass('public.shift_schedules') is null as not_yet_00027;     -- true
select count(*) from pg_available_extensions where name = 'pg_cron';       -- 1
```

Save these counts; step 4 must not change them:

```sql
select 'profiles' t, count(*) from public.profiles union all
select 'members', count(*) from public.organization_members union all
select 'sessions', count(*) from public.work_sessions union all
select 'entries', count(*) from public.time_entries union all
select 'events', count(*) from public.activity_events union all
select 'reports', count(*) from public.daily_reports union all
select 'audit', count(*) from public.attendance_audit order by 1;
```

If any expected value differs, stop.

## 3. Old data that needs a look (read only)

Run on 2026-12-24 with read-only API requests (counts only), against the project that shows the 2 open shifts: 0 of 435
activity rows hold a page address, 0 of 3 reports point outside the row, and the project has no Storage buckets. **Clean.**
The queries below are the SQL form, for a re-check.

```sql
-- Page addresses sent by builds before 833cd19.
select count(*) from public.activity_events where payload ? 'url';              -- expected 0

-- Report files that may sit in a Storage bucket, outside the access rules of 00035.
select count(*) from public.daily_reports where file_url not like 'data:%';     -- expected 0
select id, public from storage.buckets where id = 'daily-reports';              -- expected 0 rows
```

- [ ] Page addresses found: decide before changing anything. This removes only the address and keeps the row. It cannot
      be undone except from the backup: `update public.activity_events set payload = payload - 'url' where payload ? 'url';`
- [ ] A `daily-reports` bucket or non-`data:` rows found: stop. Those files stay reachable by their link. Make the
      bucket private and decide what to do with the files first.

How this was checked: the three queries ran on `supabase/postgres:17.4.1.054` with the `storage` schema built by
`supabase/storage-api:v1.11.13`. Clean data gave 0, 0 and no rows; an added public bucket showed as `daily-reports | t`.
Limits: the hosted storage version may differ (a bare Postgres image has no `public` column there, and the query fails
with `column "public" does not exist`; use `select *` then). The queries see only this database: not files downloaded or
links shared earlier, and not backups.

## 4. Migrations - APPLIED, do not run again

Kept as the record of what was applied.

One file at a time, in this order, each in its own transaction (`begin;` file contents `commit;`). On an error, nothing
of that file is applied: stop, do not continue with the next one.

| # | File |
|---|---|
| 1 | `00026_latest_activity_ticks.sql` |
| 2 | `00027_shift_schedules.sql` |
| 3 | `00028_team_management.sql` |
| 4 | `00029_shift_scheduler_cron.sql` |
| 5 | `00030_extra_shifts.sql` |
| 6 | `00031_cron_history_cleanup.sql` |
| 7 | `00032_schedule_change_approval.sql` |
| 8 | `00033_dst_local_times.sql` |
| 9 | `00034_schedule_join_race.sql` |
| 10 | `00035_daily_report_access.sql` |

00027 builds an index on `activity_events`; activity upload waits meanwhile, so use a quiet time.
If 00029 says `pg_cron is not available`, turn it on under Database > Extensions, then run 00029 and 00031 again.

## 5. Verify the database and the schedule job

Can be repeated at any time. These are not the 18 private checks named at the top, so that result does not cover them:
compare each answer with the comment next to it. If one differs, stop, keep the output and find out what changed. Do not
run a migration again to repair it. All queries only read, except `notify`, which asks the API to reload its schema and
changes no data.

```sql
select public.attendance_ready();                                              -- true
select count(*) from pg_policies where tablename = 'daily_reports' and permissive = 'RESTRICTIVE';  -- 2
select has_function_privilege('authenticated','public.attendance_close_due_shifts(uuid)','execute') client,
       has_function_privilege('anon','public.manager_remove_member(uuid,uuid,text)','execute') anon;  -- false, false
select has_function_privilege('anon','public.shift_extra_approve(uuid,uuid,timestamptz,timestamptz,text)','execute'); -- false
select has_function_privilege('authenticated','public.shift_schedule_apply(uuid,boolean,text,jsonb,uuid,boolean)','execute') client,
       has_function_privilege('anon','public.shift_schedule_decide(uuid,text)','execute') anon;  -- false, false
select public.shift_local_instant('2026-03-08 02:30','America/New_York') = timestamptz '2026-03-08 07:00Z';  -- true
select jobname, schedule, active from cron.job where jobname like 'trackme-%' order by 1;
-- trackme-clean-cron-history | 23 3 * * * | true
-- trackme-close-due-shifts   | * * * * *  | true
notify pgrst, 'reload schema';
```

Wait two minutes:

```sql
select last_run_at > now() - interval '3 minutes' from public.shift_scheduler_status;   -- true
select status, return_message, start_time from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'trackme-close-due-shifts')
order by start_time desc limit 5;                                                        -- succeeded, one a minute
```

- [ ] If you saved the counts of step 2, run them again. They may only be higher (people keep working), never lower.

## 6. Deploy

- [ ] Environment variables as in [DEPLOYMENT.md](DEPLOYMENT.md#environment-variables). `SUPABASE_SERVICE_ROLE_KEY` is
      server only.
- [ ] `grep -n '"\[' src/app/privacy/page.tsx` prints nothing. Do not push before this.
- [ ] Commit the filled-in values, push `main` (the earlier release commits are already made), deploy.
- [ ] `curl -s https://track-me-wine.vercel.app/api/health` gives `{"status":"ok"}`.
- [ ] `APP_URL=https://track-me-wine.vercel.app SUPABASE_URL=<url> SUPABASE_ANON_KEY=<anon key> node scripts/smoke-check.mjs`
      shows no `FAIL`, and username lookup `CLOSED`.
- [ ] `https://track-me-wine.vercel.app/privacy` opens signed out and shows no `[` placeholders.

## 7. Smoke test with test accounts

Use a test team, not real staff.

- [ ] Member: Clock In, break, resume, Clock Out. The entry shows in Work history.
- [ ] Extension connected: visit two sites while clocked in. The manager's Overview shows the app and title. No page
      address: `select count(*) from public.activity_events where payload ? 'url' and recorded_at > now() - interval '1 hour';` gives 0.
- [ ] Start a break: after about 30 seconds nothing new is recorded.
- [ ] Turn the network off, browse, turn it on: the entries arrive once.
- [ ] Sign out in the extension, connect a second test member: nothing of the first appears under the second.
- [ ] A member cannot open Reports; a manager can upload and open a daily report.
- [ ] Turn on a schedule for the test team, let one shift pass its end with the browser closed: one finished shift, one
      time entry, one notice.

## 8. Chrome Web Store (only after 6 and 7)

- [ ] `npm run extension:store`; upload `release/trackme-chrome-web-store-1.1.1.zip` as a **draft**.
- [ ] Copy the item id, set `EXTENSION_REDIRECT_ORIGINS=https://<item id>.chromiumapp.org`, redeploy.
- [ ] Enter the text and declarations from [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md), upload the images.
- [ ] Give the reviewer a test account on a test team, with steps to clock in.
- [ ] Install the published build once and repeat "Connect to TrackMe" and one tracked page.

## If something fails

- Migration error: nothing of that file is applied. Fix before going on.
- App problem after step 6: redeploy the previous app. The migrations are additive and the old app keeps working.
- Undo migrations only if you must, newest first, each in one transaction: `supabase/rollbacks/00038`, `00037`, `00036` (if
  applied), then `00035` down to `00026`.
  Rolling back 00035 lets every team member read daily reports again. Schedules and hours stay stored.
