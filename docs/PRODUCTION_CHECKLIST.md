# Production database record (migrations 00026 to 00038: in production)

**Do not run any migration again. There is none left to run.** The next release is the app only: follow
[DEPLOYMENT.md, step 6](DEPLOYMENT.md#step-6-deploy-the-app-terminal-vercel), then steps 7 and 8 there.

| Part | State on December 24, 2026 | How it is known |
|---|---|---|
| 00026 to 00035 | In production | Reported by the owner: 18 of 18 checks passed, from a private script that is not in this repository |
| 00036 | In production | All 8 checks passed ([step 4](DEPLOYMENT.md#step-4-verify-00036-passed-8-of-8-supabase)) |
| 00037 | In production | The six indexes exist, are valid and match the file |
| 00038 | In production | The three read rules and `get_user_org_ids()` were checked |
| Migration history | **Not verified** | The checks looked at structures only. When and how 00037 and 00038 were applied is not recorded. Never use `supabase db push` on production |

Section 5 checks 00026 to 00035 again at any time. Sections 2 to 4 are the record of that rollout. Every query is run by you
in the Supabase SQL editor; "read only" means it changes nothing.

## 1. Open before the next app release

- [ ] The new `/privacy` text names Singapore (`sin1`) and goes live with that release: set `EFFECTIVE` in
      `src/app/privacy/page.tsx` to the deploy day ([PRIVACY_INFO_NEEDED.md](PRIVACY_INFO_NEEDED.md)).
- [ ] A manager's own shift that is still open has no Clock Out button any more. Look for one (read only). A co-manager ends
      it on that person's page; with no co-manager, only the team's schedule does, so have it clocked out before the deploy:

```sql
select s.organization_id, s.user_id, s.started_at from public.work_sessions s
join public.organization_members m on m.user_id = s.user_id and m.organization_id = s.organization_id
where s.status in ('active', 'paused') and m.role::text = 'manager';   -- expected 0 rows
```

## 2. Hosted state before 00026 (record)

The values belong to the state before the migrations; `not_yet_00027` is `false` now.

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

These counts were to be saved, because the migrations must not change them:

```sql
select 'profiles' t, count(*) from public.profiles union all
select 'members', count(*) from public.organization_members union all
select 'sessions', count(*) from public.work_sessions union all
select 'entries', count(*) from public.time_entries union all
select 'events', count(*) from public.activity_events union all
select 'reports', count(*) from public.daily_reports union all
select 'audit', count(*) from public.attendance_audit order by 1;
```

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

- Page addresses found: decide before changing anything. This removes only the address and keeps the row. It cannot
  be undone except from the backup: `update public.activity_events set payload = payload - 'url' where payload ? 'url';`
- A `daily-reports` bucket or non-`data:` rows found: stop. Those files stay reachable by their link. Make the
  bucket private and decide what to do with the files first.

How this was checked: the three queries ran on `supabase/postgres:17.4.1.054` with the `storage` schema built by
`supabase/storage-api:v1.11.13`. Clean data gave 0, 0 and no rows; an added public bucket showed as `daily-reports | t`.
Limits: the hosted storage version may differ (a bare Postgres image has no `public` column there, and the query fails
with `column "public" does not exist`; use `select *` then). The queries see only this database: not files downloaded or
links shared earlier, and not backups.

## 4. Migrations 00026 to 00035 (record: applied, do not run again)

The planned order, one file at a time, each in its own transaction:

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

If the counts of section 2 were saved, a new count may be higher (people keep working). A lower one needs an explanation.

## 6. Extension checks after the next release

In addition to the smoke test in [DEPLOYMENT.md, step 8](DEPLOYMENT.md#step-8-smoke-test-in-production-browser), with test
accounts on a test team:

- [ ] Turn the network off, browse, turn it on: the entries arrive once.
- [ ] Sign out in the extension, connect a second test member: nothing of the first appears under the second.

## 7. Chrome Web Store (only after the release and its smoke test)

- [ ] Decide the open points in [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md).
- [ ] `npm run extension:store`; upload `release/trackme-chrome-web-store-1.1.1.zip` as a **draft**.
- [ ] Copy the item id, set `EXTENSION_REDIRECT_ORIGINS=https://<item id>.chromiumapp.org`, redeploy.
- [ ] Enter the text and declarations from [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md), upload the images.
- [ ] Give the reviewer a test account on a test team, with steps to clock in.
- [ ] Install the published build once and repeat "Connect to TrackMe" and one tracked page.

## If something fails

- **App problem:** promote the previous Vercel deployment. Leave the database as it is.
- **Database:** a rollback is exceptional, separate from an app rollback, and needs an impact assessment and the owner's
  approval first: [DEPLOYMENT.md, Undo](DEPLOYMENT.md#undo). Rolling back 00036 opens security gaps again; rolling back
  00035 lets every team member read daily reports again.
