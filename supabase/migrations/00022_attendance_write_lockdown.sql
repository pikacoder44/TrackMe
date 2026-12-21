-- 00022_attendance_write_lockdown.sql
-- Contract step. Apply ONLY after (1) 00020 is applied and (2) the app that
-- uses the attendance functions is deployed. The previous app wrote
-- work_sessions straight from the browser session and would stop working.
--
-- After this migration:
--  * Signed-in users and anonymous callers cannot insert, update, delete or
--    truncate work_sessions. Only the attendance functions (which run as the
--    table owner) write it.
--  * Clients cannot insert break_start or break_end activity events. Normal
--    activity ticks are unaffected. The attendance functions still write
--    break events.
--
-- Existing rows are never read for change, modified or deleted. Everything
-- this migration changes is recorded first in attendance_lockdown_snapshot, so
-- supabase/rollbacks/00022_attendance_write_lockdown.down.sql restores the
-- exact earlier policies and grants.

-- 1. Snapshot of what is about to change -------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_lockdown_snapshot (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('policy', 'grant')),
  detail jsonb NOT NULL,
  taken_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.attendance_lockdown_snapshot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_lockdown_snapshot FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  -- A FOR ALL policy would also carry SELECT access. Dropping it could hide
  -- sessions, so stop and let a person decide.
  IF EXISTS (SELECT 1 FROM pg_policies
             WHERE schemaname = 'public' AND tablename = 'work_sessions' AND cmd = 'ALL') THEN
    RAISE EXCEPTION 'work_sessions has a FOR ALL policy. Review it before applying this migration.';
  END IF;

  -- Re-running must not overwrite the original snapshot.
  IF NOT EXISTS (SELECT 1 FROM public.attendance_lockdown_snapshot) THEN
    INSERT INTO public.attendance_lockdown_snapshot (kind, detail)
    SELECT 'policy', jsonb_build_object(
      'name', policyname, 'cmd', cmd, 'permissive', permissive,
      'roles', to_jsonb(roles), 'using', qual, 'check', with_check)
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'work_sessions'
      AND cmd IN ('INSERT', 'UPDATE', 'DELETE');

    INSERT INTO public.attendance_lockdown_snapshot (kind, detail)
    SELECT 'grant', jsonb_build_object(
      'grantee', CASE a.grantee WHEN 0 THEN 'public' ELSE pg_get_userbyid(a.grantee) END,
      'privilege', a.privilege_type, 'grantable', a.is_grantable)
    FROM pg_class c, LATERAL aclexplode(COALESCE(c.relacl,
           acldefault('r', c.relowner))) a
    WHERE c.oid = 'public.work_sessions'::regclass
      AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
      AND pg_get_userbyid(a.grantee) IN ('anon', 'authenticated');
  END IF;
END $$;

-- 2. work_sessions: no client writes -----------------------------------------
DO $$
DECLARE
  p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies
           WHERE schemaname = 'public' AND tablename = 'work_sessions'
             AND cmd IN ('INSERT', 'UPDATE', 'DELETE') LOOP
    EXECUTE format('DROP POLICY %I ON public.work_sessions', p.policyname);
  END LOOP;
END $$;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.work_sessions FROM anon, authenticated;

-- 3. activity_events: clients cannot write attendance events ------------------
-- RESTRICTIVE policies are ANDed with the existing insert policies, so valid
-- ticks still pass the approved-member checks and break events never do.
DROP POLICY IF EXISTS "Clients cannot write attendance events" ON public.activity_events;
CREATE POLICY "Clients cannot write attendance events"
ON public.activity_events AS RESTRICTIVE FOR INSERT
TO anon, authenticated
WITH CHECK (event_type NOT IN ('break_start', 'break_end'));
