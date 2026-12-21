-- 00024_registration_invitations_rate_limits.sql
-- Registration hardening, organization protection, invitations, rate limits.
-- Independent of 00020-00022. Needs 00023 (is_super_admin and the profile and
-- membership protections). Never modifies or deletes an existing row.
-- Undo with supabase/rollbacks/00024_registration_invitations_rate_limits.down.sql.
--
--  1. join_org_by_team_code(uuid, text) trusted any user id passed by an
--     anonymous caller, so anyone could enrol any user in any team. It, and the
--     two other pre-login helpers (verify_team_code, get_email_by_username,
--     which returned an email for any username), are now callable by the
--     service role only. The app's server calls them with the user id from its
--     own sign-up result. The join function also refuses ids that are not real
--     users and never touches manager or super admin profiles.
--  2. organizations: any signed-in user could create or delete organizations.
--     Only a super admin can; managers may change only the Team Code and the
--     approval setting.
--  3. Invitations. A manager can no longer enrol an existing account. They
--     invite an email address; the account owner accepts or declines. Direct
--     inserts into organization_members are limited to super admins.
--  4. rate_limits: a small fixed-window counter used by the server (service role).

DO $$
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) <> 3 THEN
    RAISE EXCEPTION 'Expected the anon, authenticated and service_role roles.';
  END IF;
  IF to_regprocedure('public.is_super_admin()') IS NULL OR to_regprocedure('public.profiles_protect()') IS NULL THEN
    RAISE EXCEPTION 'Apply 00023 first (public.is_super_admin() or public.profiles_protect() is missing).';
  END IF;
  IF to_regclass('public.organizations') IS NULL OR to_regclass('public.organization_members') IS NULL
     OR to_regclass('public.profiles') IS NULL THEN
    RAISE EXCEPTION 'A core table is missing.';
  END IF;
END $$;

-- 1. Rate limit counter ------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hits integer NOT NULL DEFAULT 0
);
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rate_limits FROM PUBLIC, anon, authenticated;

-- Atomic: one statement decides and counts. A new window resets the counter.
CREATE OR REPLACE FUNCTION public.rate_limit_hit(p_key text, p_limit integer, p_window_seconds integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_hits integer;
  v_start timestamptz;
BEGIN
  IF p_key IS NULL OR p_limit < 1 OR p_window_seconds < 1 THEN
    RAISE EXCEPTION 'invalid rate limit arguments' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.rate_limits AS r (key, window_start, hits)
  VALUES (p_key, now(), 1)
  ON CONFLICT (key) DO UPDATE
  SET window_start = CASE WHEN r.window_start + make_interval(secs => p_window_seconds) <= now()
                          THEN now() ELSE r.window_start END,
      hits = CASE WHEN r.window_start + make_interval(secs => p_window_seconds) <= now()
                  THEN 1 ELSE r.hits + 1 END
  RETURNING r.hits, r.window_start INTO v_hits, v_start;

  -- Opportunistic cleanup keeps the table small without a scheduled job.
  IF random() < 0.01 THEN
    DELETE FROM public.rate_limits WHERE window_start < now() - interval '1 day';
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_hits <= p_limit,
    'retry_after_seconds',
      CASE WHEN v_hits <= p_limit THEN 0
           ELSE GREATEST(1, ceil(extract(epoch FROM (v_start + make_interval(secs => p_window_seconds) - now())))::integer) END
  );
END $$;
REVOKE ALL ON FUNCTION public.rate_limit_hit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer) TO service_role;

-- 2. Pre-login helpers: service role only -----------------------------------
CREATE OR REPLACE FUNCTION public.get_email_by_username(p_username text)
RETURNS text
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = ''
AS $$
  SELECT email FROM public.profiles
  WHERE lower(username) = lower(btrim(p_username))
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.verify_team_code(p_team_code text)
RETURNS TABLE (organization_id uuid, organization_name text)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = ''
AS $$
  SELECT id, name FROM public.organizations
  WHERE upper(btrim(team_code)) = upper(btrim(p_team_code))
  LIMIT 1;
$$;

-- Keeps profiles.approval_status in step with an employee's memberships (best
-- decision wins, like the sync_member_profile_approval trigger). Called by the
-- join and invitation functions so they do not depend on that trigger being
-- present: hosted was set up by hand and the trigger was not confirmed there.
-- Employees only; never touches managers or super admins.
CREATE OR REPLACE FUNCTION public.member_profile_resync(p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_status text;
BEGIN
  SELECT CASE
    WHEN bool_or(approval_status::text = 'approved') THEN 'approved'
    WHEN bool_or(approval_status::text = 'pending') THEN 'pending'
    ELSE 'rejected' END
  INTO v_status
  FROM public.organization_members
  WHERE user_id = p_user AND role::text = 'member';
  IF v_status IS NULL THEN RETURN; END IF;
  UPDATE public.profiles
  SET approval_status = v_status::public.approval_status,
      is_pending_signup = (v_status = 'pending'),
      updated_at = timezone('utc'::text, now())
  WHERE id = p_user AND role::text = 'member';
END $$;
REVOKE ALL ON FUNCTION public.member_profile_resync(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.join_org_by_team_code(p_user_id uuid, p_team_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_org_id uuid;
  v_org_name text;
  v_require_approval boolean;
  v_status public.approval_status;
  v_existing public.approval_status;
  v_role text;
BEGIN
  -- Only a real, member-role account can join. Managers and super admins never
  -- become employees through a Team Code.
  SELECT p.role::text INTO v_role
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE p.id = p_user_id;

  IF v_role IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account not found.');
  END IF;
  IF v_role <> 'member' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This account cannot join a team with a code.');
  END IF;

  SELECT id, name, COALESCE(require_approval, true)
  INTO v_org_id, v_org_name, v_require_approval
  FROM public.organizations
  WHERE upper(btrim(team_code)) = upper(btrim(p_team_code))
  LIMIT 1;

  IF v_org_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid team secret code.');
  END IF;

  v_status := CASE WHEN v_require_approval THEN 'pending' ELSE 'approved' END;

  SELECT approval_status INTO v_existing
  FROM public.organization_members
  WHERE organization_id = v_org_id AND user_id = p_user_id;

  IF v_existing IS NOT NULL THEN
    -- Repeating a join never changes an approved or rejected decision.
    v_status := v_existing;
  ELSE
    INSERT INTO public.organization_members (organization_id, user_id, role, approval_status)
    VALUES (v_org_id, p_user_id, 'member', v_status)
    ON CONFLICT (organization_id, user_id) DO NOTHING;
  END IF;
  PERFORM public.member_profile_resync(p_user_id);

  RETURN jsonb_build_object(
    'success', true,
    'organization_id', v_org_id,
    'organization_name', v_org_name,
    'approval_status', v_status
  );
END $$;

DO $$
DECLARE sig text;
BEGIN
  FOREACH sig IN ARRAY ARRAY[
    'public.get_email_by_username(text)',
    'public.verify_team_code(text)',
    'public.join_org_by_team_code(uuid,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', sig);
  END LOOP;
END $$;

-- 3. organizations: only a super admin creates or deletes ---------------------
DROP POLICY IF EXISTS "Only super admins create organizations" ON public.organizations;
CREATE POLICY "Only super admins create organizations"
ON public.organizations AS RESTRICTIVE FOR INSERT TO anon, authenticated
WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "Only super admins delete organizations" ON public.organizations;
CREATE POLICY "Only super admins delete organizations"
ON public.organizations AS RESTRICTIVE FOR DELETE TO anon, authenticated
USING (public.is_super_admin());

CREATE OR REPLACE FUNCTION public.organizations_protect()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  -- A manager may change the Team Code and the approval setting only.
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.name IS DISTINCT FROM OLD.name
     OR NEW.slug IS DISTINCT FROM OLD.slug
     OR NEW.color IS DISTINCT FROM OLD.color
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'only a super admin can change workspace details'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.organizations_protect() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS organizations_protect ON public.organizations;
CREATE TRIGGER organizations_protect
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.organizations_protect();

-- 4. Memberships are created by definer functions or by a super admin ---------
-- (Team Code join, invitation accept). No other client path inserts rows.
DROP POLICY IF EXISTS "Only super admins insert non-member roles" ON public.organization_members;
CREATE POLICY "Only super admins insert non-member roles"
ON public.organization_members AS RESTRICTIVE FOR INSERT TO anon, authenticated
WITH CHECK (public.is_super_admin());

-- 4b. Clean installs only. Migration 00013 creates a policy on
-- organization_members that queries organization_members itself, which fails
-- with "infinite recursion detected in policy" for every non-owner query. The
-- hosted database does not have it (checked read-only), so this is a no-op
-- there. If it exists, it is replaced by the same rule through a SECURITY DEFINER
-- helper. The helper is defined in section 5, so it is created here first.
CREATE OR REPLACE FUNCTION public.is_approved_manager_of(p_org uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.organization_members m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.organization_id = p_org
      AND m.user_id = auth.uid()
      AND m.role::text = 'manager'
      AND m.approval_status::text = 'approved'
      AND p.role::text = 'manager'
      AND p.approval_status::text = 'approved'
  );
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'organization_members'
      AND policyname = 'Managers can manage organization members'
      AND qual LIKE '%organization_members caller%'
  ) THEN
    DROP POLICY "Managers can manage organization members" ON public.organization_members;
    CREATE POLICY "Managers can manage organization members"
    ON public.organization_members FOR ALL
    USING (public.is_approved_manager_of(organization_id))
    WITH CHECK (public.is_approved_manager_of(organization_id));
  END IF;
END $$;

-- 5. Invitations ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.team_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  invited_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'revoked', 'expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  responded_at timestamptz,
  responded_by uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS team_invitations_one_pending
  ON public.team_invitations (organization_id, email) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS team_invitations_email_idx ON public.team_invitations (email);
ALTER TABLE public.team_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.team_invitations FROM PUBLIC, anon, authenticated;


-- Result is the same whether or not the address has an account.
CREATE OR REPLACE FUNCTION public.invite_member_by_email(p_org uuid, p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved_manager_of(p_org) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_email) > 254 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_email');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('invite:' || p_org::text || v_email, 0));

  UPDATE public.team_invitations SET status = 'expired'
  WHERE organization_id = p_org AND email = v_email AND status = 'pending' AND expires_at <= now();

  SELECT id INTO v_id FROM public.team_invitations
  WHERE organization_id = p_org AND email = v_email AND status = 'pending';

  IF v_id IS NULL THEN
    INSERT INTO public.team_invitations (organization_id, email, invited_by)
    VALUES (p_org, v_email, auth.uid())
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'invitation_id', v_id);
END $$;

CREATE OR REPLACE FUNCTION public.revoke_invitation(p_invitation_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid;
BEGIN
  SELECT organization_id INTO v_org FROM public.team_invitations WHERE id = p_invitation_id;
  IF v_org IS NULL OR NOT public.is_approved_manager_of(v_org) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  UPDATE public.team_invitations
  SET status = 'revoked', responded_at = now(), responded_by = auth.uid()
  WHERE id = p_invitation_id AND status = 'pending';
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.list_org_invitations(p_org uuid)
RETURNS TABLE (id uuid, email text, status text, created_at timestamptz, expires_at timestamptz)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT i.id, i.email, i.status, i.created_at, i.expires_at
  FROM public.team_invitations i
  WHERE i.organization_id = p_org
    AND public.is_approved_manager_of(p_org)
  ORDER BY i.created_at DESC
  LIMIT 100;
$$;

-- Matched on the verified sign-in email, never on profiles.email (editable).
CREATE OR REPLACE FUNCTION public.list_my_invitations()
RETURNS TABLE (id uuid, organization_name text, created_at timestamptz, expires_at timestamptz)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT i.id, o.name, i.created_at, i.expires_at
  FROM public.team_invitations i
  JOIN public.organizations o ON o.id = i.organization_id
  JOIN auth.users u ON u.id = auth.uid()
  JOIN public.profiles p ON p.id = u.id AND p.role::text = 'member'
  WHERE i.status = 'pending' AND i.expires_at > now()
    AND u.email_confirmed_at IS NOT NULL
    AND lower(u.email) = i.email
  ORDER BY i.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_invitation(p_invitation_id uuid, p_accept boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inv public.team_invitations;
  v_email text;
  v_confirmed timestamptz;
  v_role text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  SELECT * INTO v_inv FROM public.team_invitations WHERE id = p_invitation_id FOR UPDATE;
  SELECT lower(email), email_confirmed_at INTO v_email, v_confirmed FROM auth.users WHERE id = v_uid;

  -- Same answer for "no such invitation" and "not yours".
  IF v_inv.id IS NULL OR v_email IS NULL OR v_inv.email <> v_email OR v_confirmed IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;
  IF v_inv.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_pending');
  END IF;
  IF v_inv.expires_at <= now() THEN
    UPDATE public.team_invitations SET status = 'expired' WHERE id = v_inv.id;
    RETURN jsonb_build_object('ok', false, 'code', 'expired');
  END IF;

  IF NOT p_accept THEN
    UPDATE public.team_invitations
    SET status = 'declined', responded_at = now(), responded_by = v_uid WHERE id = v_inv.id;
    RETURN jsonb_build_object('ok', true, 'status', 'declined');
  END IF;

  SELECT role::text INTO v_role FROM public.profiles WHERE id = v_uid;
  IF v_role IS DISTINCT FROM 'member' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_a_member_account');
  END IF;

  -- A member works for one team at a time; the app only shows one. Refuse
  -- (and keep the invitation) rather than create a membership nothing can use.
  IF EXISTS (
    SELECT 1 FROM public.organization_members m
    WHERE m.user_id = v_uid AND m.role::text = 'member'
      AND m.approval_status::text = 'approved'
      AND m.organization_id <> v_inv.organization_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_in_team');
  END IF;

  INSERT INTO public.organization_members (organization_id, user_id, role, approval_status)
  VALUES (v_inv.organization_id, v_uid, 'member', 'approved')
  ON CONFLICT (organization_id, user_id) DO UPDATE
  SET approval_status = 'approved', updated_at = timezone('utc'::text, now())
  WHERE public.organization_members.role::text = 'member';
  PERFORM public.member_profile_resync(v_uid);

  UPDATE public.team_invitations
  SET status = 'accepted', responded_at = now(), responded_by = v_uid WHERE id = v_inv.id;
  RETURN jsonb_build_object('ok', true, 'status', 'accepted');
END $$;

DO $$
DECLARE sig text;
BEGIN
  FOREACH sig IN ARRAY ARRAY[
    'public.is_approved_manager_of(uuid)',
    'public.invite_member_by_email(uuid,text)',
    'public.revoke_invitation(uuid)',
    'public.list_org_invitations(uuid)',
    'public.list_my_invitations()',
    'public.respond_to_invitation(uuid,boolean)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', sig);
  END LOOP;
END $$;
-- Row policies call this as the caller, anonymous callers included. It only
-- answers yes or no for the caller's own id (always no when signed out).
GRANT EXECUTE ON FUNCTION public.is_approved_manager_of(uuid) TO anon;
