-- 00023_security_cleanup.sql
-- Security cleanup. Independent of 00020-00022: it can be applied before or
-- after them (it never touches work_sessions, which 00022 owns).
--
-- Never modifies or deletes an existing row. Everything it changes is first
-- recorded in security_cleanup_snapshot, and
-- supabase/rollbacks/00023_security_cleanup.down.sql undoes it.
--
-- What it fixes
--  1. Two legacy "manager slot" functions (from deleted migrations 00007-00009)
--     are dropped. claim_preapproved_manager could make any profile an approved
--     manager and re-assign work sessions and time entries to another user.
--  2. profiles: the "update own profile" policy allowed a user to set their own
--     role, approval_status and is_pending_signup (self-promotion, even to
--     super admin). A trigger now refuses that for API roles.
--     Hosted also has permissive profile policies with USING/WITH CHECK true, so
--     any signed-in user could edit or create anyone's profile. Restrictive
--     policies now limit API roles to their own row (a super admin: any row).
--  3. organization_members: API roles can only write rows with role 'member'
--     (a manager could add or promote managers; a user could add themselves as a
--     manager). A user adding themselves must be 'pending', so nobody can
--     approve their own way into a team. Only a super admin writes other rows.
--     A trigger also stops API roles re-pointing a membership at another user
--     or another team (RLS cannot compare the old and new row), so a manager
--     can approve, reject and manage members but not move or hand over rows.
--  4. Table grants: TRUNCATE is not covered by row security, so it is revoked
--     from API roles. Anonymous writes and client deletes that no workflow uses
--     are revoked on the attendance, profile and membership tables.

-- 1. Preconditions: stop, changing nothing, if an assumption does not hold ----
DO $$
DECLARE
  sig text;
  fn oid;
  fname text;
  hit text;
  n bigint;
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) <> 3 THEN
    RAISE EXCEPTION 'Expected the anon, authenticated and service_role roles.';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'profiles'
        AND column_name IN ('role', 'approval_status', 'is_pending_signup')) <> 3 THEN
    RAISE EXCEPTION 'profiles is missing role, approval_status or is_pending_signup.';
  END IF;
  IF to_regprocedure('public.is_super_admin()') IS NULL THEN
    RAISE EXCEPTION 'public.is_super_admin() is missing.';
  END IF;
  IF to_regclass('public.organization_members') IS NULL OR to_regclass('public.activity_events') IS NULL
     OR to_regclass('public.time_entries') IS NULL THEN
    RAISE EXCEPTION 'A core table is missing.';
  END IF;

  FOREACH sig IN ARRAY ARRAY[
    'public.claim_preapproved_manager(uuid,uuid,text,text,text)',
    'public.provision_manager_slot(text,text,text)'
  ] LOOP
    fn := to_regprocedure(sig)::oid;
    CONTINUE WHEN fn IS NULL;
    fname := split_part(split_part(sig, '.', 2), '(', 1);

    -- Nothing in the database may depend on the function.
    IF EXISTS (SELECT 1 FROM pg_depend d
               WHERE d.refclassid = 'pg_proc'::regclass AND d.refobjid = fn
                 AND d.deptype IN ('n', 'a')) THEN
      RAISE EXCEPTION '% is used by another database object. Review before dropping.', fname;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgfoid = fn) THEN
      RAISE EXCEPTION '% is used by a trigger.', fname;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtfoid = fn) THEN
      RAISE EXCEPTION '% is used by an event trigger.', fname;
    END IF;
    -- No other function may mention it by name.
    SELECT p.proname INTO hit
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema')
      AND p.prokind IN ('f', 'p')
      -- The two legacy functions are dropped together, so they may mention
      -- each other (or themselves) without blocking.
      AND p.oid NOT IN (COALESCE(to_regprocedure('public.claim_preapproved_manager(uuid,uuid,text,text,text)')::oid, 0),
                        COALESCE(to_regprocedure('public.provision_manager_slot(text,text,text)')::oid, 0))
      AND p.prosrc ILIKE '%' || fname || '%'
    LIMIT 1;
    IF hit IS NOT NULL THEN
      RAISE EXCEPTION '% is mentioned by function %. Review before dropping.', fname, hit;
    END IF;
    -- Scheduled jobs, if pg_cron is installed.
    IF to_regclass('cron.job') IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM cron.job WHERE command ILIKE %L', '%' || fname || '%') INTO n;
      IF n > 0 THEN
        RAISE EXCEPTION '% is used by a scheduled job.', fname;
      END IF;
    END IF;
  END LOOP;
END $$;

-- 2. Snapshot of everything about to change -----------------------------------
CREATE TABLE IF NOT EXISTS public.security_cleanup_snapshot (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('grant', 'function')),
  detail jsonb NOT NULL,
  taken_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.security_cleanup_snapshot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_cleanup_snapshot FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  -- Re-running must not overwrite the original snapshot.
  IF EXISTS (SELECT 1 FROM public.security_cleanup_snapshot) THEN
    RETURN;
  END IF;

  -- REVOKE only removes grants made by the table owner. Anything else would
  -- survive and the rollback would not match, so stop and let a person look.
  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public',
         LATERAL aclexplode(c.relacl) a
    WHERE c.relkind IN ('r', 'p') AND c.relname <> 'work_sessions'
      AND pg_get_userbyid(a.grantee) IN ('anon', 'authenticated')
      AND a.grantor <> c.relowner
  ) THEN
    RAISE EXCEPTION 'A table privilege was granted by someone other than the table owner. Review the grants first.';
  END IF;

  -- The legacy functions: full definition, so the rollback can recreate them.
  INSERT INTO public.security_cleanup_snapshot (kind, detail)
  SELECT 'function', jsonb_build_object(
    'signature', p.oid::regprocedure::text,
    'definition', pg_get_functiondef(p.oid),
    'acl', p.proacl::text)
  FROM pg_proc p
  WHERE p.oid IN (to_regprocedure('public.claim_preapproved_manager(uuid,uuid,text,text,text)'),
                  to_regprocedure('public.provision_manager_slot(text,text,text)'));

  -- Table privileges that will be revoked. work_sessions is excluded: 00022
  -- owns it and records its own snapshot.
  INSERT INTO public.security_cleanup_snapshot (kind, detail)
  SELECT 'grant', jsonb_build_object(
    'table', c.relname,
    'grantee', pg_get_userbyid(a.grantee),
    'privilege', a.privilege_type,
    'grantable', a.is_grantable)
  FROM pg_class c
  JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public',
       LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
  WHERE c.relkind IN ('r', 'p')
    AND c.relname <> 'work_sessions'
    AND c.relname <> 'security_cleanup_snapshot'
    AND pg_get_userbyid(a.grantee) IN ('anon', 'authenticated')
    AND (
      -- TRUNCATE is not covered by row security.
      a.privilege_type = 'TRUNCATE'
      -- Anonymous callers have no workflow that writes these tables.
      OR (pg_get_userbyid(a.grantee) = 'anon'
          AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
          AND c.relname IN ('activity_events', 'time_entries', 'profiles', 'organization_members'))
      -- No policy allows client deletes here, and no code deletes these rows.
      OR (pg_get_userbyid(a.grantee) = 'authenticated'
          AND a.privilege_type = 'DELETE'
          AND c.relname IN ('activity_events', 'time_entries'))
    );
END $$;

-- 3. Revoke the recorded privileges -------------------------------------------
DO $$
DECLARE
  g record;
BEGIN
  FOR g IN SELECT detail FROM public.security_cleanup_snapshot WHERE kind = 'grant' ORDER BY id LOOP
    EXECUTE format('REVOKE %s ON public.%I FROM %I',
      g.detail ->> 'privilege', g.detail ->> 'table', g.detail ->> 'grantee');
  END LOOP;
END $$;

-- Verify: every privilege we meant to remove is gone (otherwise abort).
DO $$
DECLARE
  g record;
BEGIN
  FOR g IN SELECT detail FROM public.security_cleanup_snapshot WHERE kind = 'grant' LOOP
    IF has_table_privilege(g.detail ->> 'grantee', 'public.' || quote_ident(g.detail ->> 'table'),
                           g.detail ->> 'privilege') THEN
      RAISE EXCEPTION 'Could not revoke % on % from %.',
        g.detail ->> 'privilege', g.detail ->> 'table', g.detail ->> 'grantee';
    END IF;
  END LOOP;
END $$;

-- 4. Drop the two legacy functions (exact signatures) -------------------------
DROP FUNCTION IF EXISTS public.claim_preapproved_manager(uuid, uuid, text, text, text);
DROP FUNCTION IF EXISTS public.provision_manager_slot(text, text, text);

-- 5. profiles: API roles cannot change their own role or approval -------------
-- Runs for the API roles only. The service role, the table owner and the
-- SECURITY DEFINER functions (registration, member approval, manager
-- approval) are unaffected. A super admin may still approve managers.
CREATE OR REPLACE FUNCTION public.profiles_protect()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role::text = 'super_admin' OR NEW.approval_status::text <> 'pending' THEN
      RAISE EXCEPTION 'new profiles start as pending and cannot be super admins'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.role::text IS DISTINCT FROM OLD.role::text
     OR NEW.approval_status::text IS DISTINCT FROM OLD.approval_status::text
     OR NEW.is_pending_signup IS DISTINCT FROM OLD.is_pending_signup THEN
    RAISE EXCEPTION 'role and approval can only be changed by a super admin or the approval flow'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.profiles_protect() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_protect ON public.profiles;
CREATE TRIGGER profiles_protect
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_protect();

-- Hosted has permissive policies (USING true / WITH CHECK true) that let any
-- signed-in user edit or create any profile. RESTRICTIVE policies are ANDed
-- with them whatever they are called: API roles reach only their own row. A
-- super admin keeps full access; the service role and the SECURITY DEFINER
-- functions are not subject to policies.
DROP POLICY IF EXISTS "Only own profile or super admin (insert)" ON public.profiles;
CREATE POLICY "Only own profile or super admin (insert)"
ON public.profiles AS RESTRICTIVE FOR INSERT TO anon, authenticated
WITH CHECK (id = auth.uid() OR public.is_super_admin());

DROP POLICY IF EXISTS "Only own profile or super admin (update)" ON public.profiles;
CREATE POLICY "Only own profile or super admin (update)"
ON public.profiles AS RESTRICTIVE FOR UPDATE TO anon, authenticated
USING (id = auth.uid() OR public.is_super_admin())
WITH CHECK (id = auth.uid() OR public.is_super_admin());

-- 6. organization_members: only a super admin writes manager rows -------------
-- RESTRICTIVE policies are ANDed with every existing policy whatever its
-- name, so they narrow access and never widen it. Managers still add, approve
-- and remove members. The SECURITY DEFINER functions and the service role are
-- not subject to them.
DROP POLICY IF EXISTS "Only super admins insert non-member roles" ON public.organization_members;
CREATE POLICY "Only super admins insert non-member roles"
ON public.organization_members AS RESTRICTIVE FOR INSERT TO anon, authenticated
WITH CHECK (
  public.is_super_admin()
  OR (role::text = 'member'
      AND (user_id IS DISTINCT FROM auth.uid() OR approval_status::text = 'pending'))
);

DROP POLICY IF EXISTS "Only super admins change non-member roles" ON public.organization_members;
CREATE POLICY "Only super admins change non-member roles"
ON public.organization_members AS RESTRICTIVE FOR UPDATE TO anon, authenticated
USING (role::text = 'member' OR public.is_super_admin())
WITH CHECK (role::text = 'member' OR public.is_super_admin());

DROP POLICY IF EXISTS "Only super admins remove non-member roles" ON public.organization_members;
CREATE POLICY "Only super admins remove non-member roles"
ON public.organization_members AS RESTRICTIVE FOR DELETE TO anon, authenticated
USING (role::text = 'member' OR public.is_super_admin());

-- A membership row keeps its identity. RLS checks the old row and the new row
-- separately, so a manager of two teams (or of one team, for user_id) could
-- re-point an existing row at another user or team and keep role 'member'.
-- Changing approval_status or role (the latter limited above) is unaffected.
-- Super admin, the service role and the SECURITY DEFINER functions are exempt.
-- An upsert that writes the same user and team (PostgREST on-conflict update)
-- changes nothing here and still works.
CREATE OR REPLACE FUNCTION public.organization_members_protect()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'a membership cannot be moved to another user or team'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.organization_members_protect() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS organization_members_protect ON public.organization_members;
CREATE TRIGGER organization_members_protect
  BEFORE UPDATE ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION public.organization_members_protect();
