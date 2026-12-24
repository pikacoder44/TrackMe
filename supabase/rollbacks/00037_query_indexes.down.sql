-- Undo 00037. Only speed changes.
DROP INDEX IF EXISTS public.work_sessions_user_started_idx;
DROP INDEX IF EXISTS public.work_sessions_org_started_idx;
DROP INDEX IF EXISTS public.work_sessions_org_open_idx;
DROP INDEX IF EXISTS public.time_entries_user_started_idx;
DROP INDEX IF EXISTS public.time_entries_org_started_idx;
DROP INDEX IF EXISTS public.time_entries_org_waiting_idx;
