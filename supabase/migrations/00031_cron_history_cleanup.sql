-- 00031_cron_history_cleanup.sql
-- pg_cron writes one row per run to cron.job_run_details and never removes any
-- (about 1,440 a day for the job of 00029). This adds one daily job that deletes
-- history older than 30 days of TrackMe's two jobs only, matched by name:
-- trackme-close-due-shifts and trackme-clean-cron-history. History of any other
-- job is kept, also when it belongs to the same database user. It touches no other
-- table: attendance, time entries, schedules and audit records are not involved.
--
-- It is a separate job, so it can neither delay nor fail the clock-out job. Rows of
-- runs that have not finished have no end time and are judged by their start; a row
-- with neither is left alone. Deleting nothing is fine, so it is safe to repeat.
-- History left behind by a job that was removed and created again has a job id
-- that no longer names a TrackMe job, so it is kept.
-- Where pg_cron is not available or not installed this only prints a notice.
-- Undo with supabase/rollbacks/00031_cron_history_cleanup.down.sql.
DO $$
BEGIN
  IF to_regclass('cron.job_run_details') IS NULL THEN
    RAISE NOTICE 'pg_cron is not installed (see 00029): there is no run history to clean up.';
    RETURN;
  END IF;
  IF NOT has_table_privilege('cron.job_run_details', 'DELETE') THEN
    RAISE NOTICE 'This user may not delete cron history: the clean-up job was not created.';
    RETURN;
  END IF;
  -- Scheduling the same name again replaces the job, so this is safe to re-run.
  PERFORM cron.schedule('trackme-clean-cron-history', '23 3 * * *', $job$
    DELETE FROM cron.job_run_details d
    USING cron.job j
    WHERE d.jobid = j.jobid
      AND j.jobname IN ('trackme-close-due-shifts', 'trackme-clean-cron-history')
      AND j.username = current_user
      AND COALESCE(d.end_time, d.start_time) < now() - interval '30 days'
  $job$);
END $$;
