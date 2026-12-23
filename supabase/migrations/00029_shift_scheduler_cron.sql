-- 00029_shift_scheduler_cron.sql
-- Runs attendance_close_due_shifts() (00027) every minute inside the database with
-- pg_cron, which Supabase provides. There is no public endpoint and no secret: the
-- job runs as the database owner and clients cannot call the function.
--
-- Where pg_cron is not available (a plain local PostgreSQL) this only prints a
-- notice. Shifts then still end at the scheduled time, but only when the member's
-- dashboard or extension next contacts the server.
-- Undo with supabase/rollbacks/00029_shift_scheduler_cron.down.sql.
DO $$
BEGIN
  IF to_regprocedure('public.attendance_close_due_shifts(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Apply 00027 first.'; -- or the job would fail every minute
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available: scheduled shift ends are NOT running on their own.';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  -- Scheduling the same name again replaces the job, so this is safe to re-run.
  PERFORM cron.schedule('trackme-close-due-shifts', '* * * * *',
                        'SELECT public.attendance_close_due_shifts()');
END $$;
