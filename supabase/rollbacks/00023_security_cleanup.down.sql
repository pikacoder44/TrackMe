-- Rollback for 00023_security_cleanup.sql. NOT part of the migration run:
-- apply it by hand only if the cleanup must be undone.
--
-- Restores the table privileges recorded by 00023 and removes the profile and
-- membership triggers and the profiles and organization_members policies it added. It recreates the two legacy
-- functions from their recorded definitions but deliberately leaves them
-- NOT executable by PUBLIC, anon and authenticated: they are unused and
-- unsafe. If you really need them callable, grant that yourself.
-- No row in any table is read for change or modified.

DO $$
DECLARE
  s record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.security_cleanup_snapshot) THEN
    RAISE EXCEPTION 'No snapshot found. 00023 was not applied or was already rolled back.';
  END IF;

  FOR s IN SELECT detail FROM public.security_cleanup_snapshot WHERE kind = 'grant' ORDER BY id LOOP
    EXECUTE format('GRANT %s ON public.%I TO %I%s',
      s.detail ->> 'privilege', s.detail ->> 'table', s.detail ->> 'grantee',
      CASE WHEN (s.detail ->> 'grantable')::boolean THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;

  FOR s IN SELECT detail FROM public.security_cleanup_snapshot WHERE kind = 'function' ORDER BY id LOOP
    EXECUTE s.detail ->> 'definition';
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', s.detail ->> 'signature');
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS organization_members_protect ON public.organization_members;
DROP FUNCTION IF EXISTS public.organization_members_protect();
DROP TRIGGER IF EXISTS profiles_protect ON public.profiles;
DROP FUNCTION IF EXISTS public.profiles_protect();
DROP POLICY IF EXISTS "Only own profile or super admin (insert)" ON public.profiles;
DROP POLICY IF EXISTS "Only own profile or super admin (update)" ON public.profiles;
DROP POLICY IF EXISTS "Only super admins insert non-member roles" ON public.organization_members;
DROP POLICY IF EXISTS "Only super admins change non-member roles" ON public.organization_members;
DROP POLICY IF EXISTS "Only super admins remove non-member roles" ON public.organization_members;
DROP TABLE public.security_cleanup_snapshot;
