-- Undo 00029: stop the scheduled job. pg_cron itself is left installed.
DO $$
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'trackme-close-due-shifts';
  END IF;
END $$;
