-- Undo 00031: stop the daily clean-up. The clock-out job of 00029 is not touched,
-- and run history that was already deleted does not come back.
DO $$
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'trackme-clean-cron-history';
  END IF;
END $$;
