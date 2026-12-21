-- Rollback for 00022_attendance_write_lockdown.sql. NOT part of the migration
-- run: apply it by hand if the lockdown must be undone.
-- Restores the policies and grants recorded by 00022 in
-- attendance_lockdown_snapshot, then removes the lockdown objects.
-- No attendance, time entry or event rows are read for change or modified.

DO $$
DECLARE
  s record;
  d jsonb;
  roles_sql text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.attendance_lockdown_snapshot) THEN
    RAISE EXCEPTION 'No snapshot found. 00022 was not applied or was already rolled back.';
  END IF;

  FOR s IN SELECT detail FROM public.attendance_lockdown_snapshot WHERE kind = 'policy' ORDER BY id LOOP
    d := s.detail;
    SELECT string_agg(CASE WHEN r = 'public' THEN 'public' ELSE quote_ident(r) END, ', ')
      INTO roles_sql FROM jsonb_array_elements_text(d -> 'roles') r;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.work_sessions', d ->> 'name');
    EXECUTE format('CREATE POLICY %I ON public.work_sessions AS %s FOR %s TO %s%s%s',
      d ->> 'name', d ->> 'permissive', d ->> 'cmd', COALESCE(roles_sql, 'public'),
      CASE WHEN d ->> 'using' IS NOT NULL THEN ' USING (' || (d ->> 'using') || ')' ELSE '' END,
      CASE WHEN d ->> 'check' IS NOT NULL THEN ' WITH CHECK (' || (d ->> 'check') || ')' ELSE '' END);
  END LOOP;

  FOR s IN SELECT detail FROM public.attendance_lockdown_snapshot WHERE kind = 'grant' ORDER BY id LOOP
    d := s.detail;
    EXECUTE format('GRANT %s ON public.work_sessions TO %I%s',
      d ->> 'privilege', d ->> 'grantee',
      CASE WHEN (d ->> 'grantable')::boolean THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Clients cannot write attendance events" ON public.activity_events;
DROP TABLE public.attendance_lockdown_snapshot;
