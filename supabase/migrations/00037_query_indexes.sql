-- 00037_query_indexes.sql
-- Indexes for the queries the dashboards run all the time. work_sessions and
-- time_entries had none by team or by person and date, so every page read the
-- whole table. Measured with 250,000 shifts in 40 teams, as the real roles:
--   team overview, open shifts      143 ms -> 0.4 ms
--   team overview, waiting entries   95 ms -> 0.3 ms
--   member, recent shifts            20 ms -> 0.5 ms
--   member, work history             22 ms -> 2 ms
--   hours per day, 30 days           53 ms -> 7 ms
-- Changes no row and no rule. Optional: the app works the same without it.
-- Writes to the two tables wait while the indexes are built (well under a second
-- on a small database).
-- Undo with supabase/rollbacks/00037_query_indexes.down.sql.

-- One person's shifts, newest first.
CREATE INDEX IF NOT EXISTS work_sessions_user_started_idx
  ON public.work_sessions (user_id, started_at DESC);
-- A team's shifts in a period.
CREATE INDEX IF NOT EXISTS work_sessions_org_started_idx
  ON public.work_sessions (organization_id, started_at);
-- Who is working now.
CREATE INDEX IF NOT EXISTS work_sessions_org_open_idx
  ON public.work_sessions (organization_id) WHERE status IN ('active', 'paused');
-- One person's hours, newest first.
CREATE INDEX IF NOT EXISTS time_entries_user_started_idx
  ON public.time_entries (user_id, started_at DESC);
-- A team's hours in a period.
CREATE INDEX IF NOT EXISTS time_entries_org_started_idx
  ON public.time_entries (organization_id, started_at);
-- Time added by hand that waits for a decision.
CREATE INDEX IF NOT EXISTS time_entries_org_waiting_idx
  ON public.time_entries (organization_id, started_at DESC)
  WHERE entry_type = 'manual' AND approval_status = 'pending';
