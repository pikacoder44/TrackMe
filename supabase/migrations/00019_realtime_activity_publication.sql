-- 00019_realtime_activity_publication.sql
-- Live dashboards subscribe to postgres_changes on these tables. Realtime only
-- delivers changes for tables in the supabase_realtime publication, and no
-- earlier migration added them. Realtime still evaluates the existing SELECT
-- RLS policies per subscriber, so no access is widened by this change.

DO $$
DECLARE
  tbl TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RETURN;
  END IF;

  FOREACH tbl IN ARRAY ARRAY['activity_events', 'work_sessions'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;
