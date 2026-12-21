-- Rollback for 00024_registration_invitations_rate_limits.sql. NOT part of the
-- migration run: apply it by hand only if 00024 must be undone.
--
-- WARNING: this restores the previous, unsafe behaviour. join_org_by_team_code
-- (user id taken from the caller), get_email_by_username and verify_team_code
-- become callable by anonymous users again, and organizations can again be
-- created by any signed-in user. The pending invitations table is DROPPED, so
-- unanswered invitations are lost. Rows in organizations, organization_members
-- and profiles are not touched.

DROP FUNCTION IF EXISTS public.respond_to_invitation(uuid, boolean);
-- (member_profile_resync is dropped after join_org_by_team_code is restored, below.)
DROP FUNCTION IF EXISTS public.list_my_invitations();
DROP FUNCTION IF EXISTS public.list_org_invitations(uuid);
DROP FUNCTION IF EXISTS public.revoke_invitation(uuid);
DROP FUNCTION IF EXISTS public.invite_member_by_email(uuid, text);
-- Kept when a policy still calls it (clean installs: the replacement for the
-- recursive 00013 policy). Re-creating that recursive policy would break every
-- membership query, so it is deliberately not restored.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE qual LIKE '%is_approved_manager_of%' OR with_check LIKE '%is_approved_manager_of%') THEN
    DROP FUNCTION IF EXISTS public.is_approved_manager_of(uuid);
  END IF;
END $$;
DROP TABLE IF EXISTS public.team_invitations;

DROP TRIGGER IF EXISTS organizations_protect ON public.organizations;
DROP FUNCTION IF EXISTS public.organizations_protect();
DROP POLICY IF EXISTS "Only super admins create organizations" ON public.organizations;
DROP POLICY IF EXISTS "Only super admins delete organizations" ON public.organizations;

-- Back to the 00023 rule for membership inserts.
DROP POLICY IF EXISTS "Only super admins insert non-member roles" ON public.organization_members;
CREATE POLICY "Only super admins insert non-member roles"
ON public.organization_members AS RESTRICTIVE FOR INSERT TO anon, authenticated
WITH CHECK (
  public.is_super_admin()
  OR (role::text = 'member'
      AND (user_id IS DISTINCT FROM auth.uid() OR approval_status::text = 'pending'))
);

-- Previous function bodies (from 00004 and 00016), callable by everyone again.
CREATE OR REPLACE FUNCTION public.get_email_by_username(p_username TEXT)
RETURNS TEXT AS $$
  SELECT email FROM public.profiles
  WHERE LOWER(username) = LOWER(TRIM(p_username))
  LIMIT 1;
$$ LANGUAGE sql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.verify_team_code(p_team_code TEXT)
RETURNS TABLE (organization_id UUID, organization_name TEXT) AS $$
  SELECT id, name FROM public.organizations
  WHERE UPPER(TRIM(team_code)) = UPPER(TRIM(p_team_code))
  LIMIT 1;
$$ LANGUAGE sql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.join_org_by_team_code(p_user_id UUID, p_team_code TEXT)
RETURNS JSONB AS $$
DECLARE
  v_org_id UUID;
  v_org_name TEXT;
  v_require_approval BOOLEAN;
  v_status public.approval_status;
BEGIN
  SELECT id, name, COALESCE(require_approval, true)
  INTO v_org_id, v_org_name, v_require_approval
  FROM public.organizations
  WHERE UPPER(TRIM(team_code)) = UPPER(TRIM(p_team_code))
  LIMIT 1;

  IF v_org_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid team secret code.');
  END IF;

  v_status := CASE WHEN v_require_approval THEN 'pending' ELSE 'approved' END;

  INSERT INTO public.organization_members (organization_id, user_id, role, approval_status)
  VALUES (v_org_id, p_user_id, 'member', v_status)
  ON CONFLICT (organization_id, user_id) DO UPDATE
  SET role = EXCLUDED.role,
      approval_status = CASE
        WHEN public.organization_members.approval_status = 'approved' THEN 'approved'
        ELSE v_status
      END,
      updated_at = timezone('utc'::text, now());

  UPDATE public.profiles
  SET role = 'member',
      approval_status = CASE
        WHEN public.profiles.approval_status = 'approved' THEN 'approved'
        ELSE v_status
      END,
      is_pending_signup = CASE
        WHEN public.profiles.approval_status = 'approved' THEN false
        ELSE v_status = 'pending'
      END,
      updated_at = timezone('utc'::text, now())
  WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'organization_id', v_org_id,
    'organization_name', v_org_name,
    'approval_status', v_status
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.get_email_by_username(text) TO PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_team_code(text) TO PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.join_org_by_team_code(uuid, text) TO PUBLIC, anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.member_profile_resync(uuid);
DROP FUNCTION IF EXISTS public.rate_limit_hit(text, integer, integer);
DROP TABLE IF EXISTS public.rate_limits;
