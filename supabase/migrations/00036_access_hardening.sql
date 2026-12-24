-- 00036_access_hardening.sql
-- Six gaps, most of them reachable with a signed-in person's own token, around the app:
--  1. A manager whose account was rejected, but who still had a team assignment,
--     kept reading that team's activity and shifts.
--  2. Someone still waiting to be approved (a Team Code is enough to get there)
--     could read the name and email of everyone on the team, and anyone could
--     change their own displayed email to somebody else's.
--  3. Pending and rejected people could add time entries, and anyone could add
--     negative or impossibly long ones.
--  4. A manager could set a Team Code short enough to guess.
--  5. A manager could delete or reject an approved member directly, around
--     manager_remove_member: no reason, no audit row, and the open shift kept
--     running. The approval function allowed the same, let a rejected manager
--     decide, and let one team's "no" lock the person out of another team.
--  6. A manager taken off a team by a super admin kept an open shift there that
--     they could no longer end.
-- No row is changed. Existing entries and codes stay as they are.
-- Needs 00020 to 00034. The app before and after this works with it.
-- Undo with supabase/rollbacks/00036_access_hardening.down.sql.

DO $$
BEGIN
  IF to_regprocedure('public.is_approved_manager_of(uuid)') IS NULL
     OR to_regprocedure('public.member_profile_resync(uuid)') IS NULL
     OR to_regprocedure('public.manager_remove_member(uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.shift_schedule_share(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Apply 00020 to 00034 first.';
  END IF;
END $$;

-- 1. A role counts only while the membership, and for a manager the account, is
--    approved. Every older policy that asks for a role goes through this.
CREATE OR REPLACE FUNCTION public.get_user_role(lookup_org_id uuid)
RETURNS public.user_role LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT m.role
  FROM public.organization_members m
  LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE m.organization_id = lookup_org_id
    AND m.user_id = auth.uid()
    AND m.approval_status::text = 'approved'
    AND (m.role::text <> 'manager'
         OR (p.role::text = 'manager' AND p.approval_status::text = 'approved'))
  LIMIT 1
$$;

-- 2a. Other people's profiles: only for someone approved in a team they are in.
--     SECURITY DEFINER, so the answer does not depend on which policies
--     organization_members has, and no policy can recurse into this one.
CREATE OR REPLACE FUNCTION public.shares_approved_team(p_user uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members t
    WHERE t.user_id = p_user AND public.get_user_role(t.organization_id) IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION public.shares_approved_team(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.shares_approved_team(uuid) TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "Only approved teammates read other profiles" ON public.profiles;
CREATE POLICY "Only approved teammates read other profiles"
ON public.profiles AS RESTRICTIVE FOR SELECT
USING (
  id = auth.uid()
  OR public.is_super_admin()
  OR public.shares_approved_team(id)
);

-- 2b. The email shown to managers is the sign-in email, not free text.
--     profiles_protect of 00023 with that one column added.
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
  IF lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN
    RAISE EXCEPTION 'the email follows the sign-in account'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.profiles_protect() FROM PUBLIC, anon, authenticated;

-- 3. A hand-entered time needs an approved member and a length of up to a day.
DROP POLICY IF EXISTS "Only approved members add sensible time entries" ON public.time_entries;
CREATE POLICY "Only approved members add sensible time entries"
ON public.time_entries AS RESTRICTIVE FOR INSERT TO anon, authenticated
WITH CHECK (
  public.is_approved_org_member(organization_id)
  AND duration_seconds BETWEEN 1 AND 86400
  AND ended_at >= started_at
);

-- 4. organizations_protect of 00024 with a length rule for a changed Team Code.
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
  IF NEW.team_code IS DISTINCT FROM OLD.team_code
     AND (NEW.team_code IS NULL OR char_length(btrim(NEW.team_code)) NOT BETWEEN 8 AND 20) THEN
    RAISE EXCEPTION 'a Team Code has 8 to 20 characters'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.organizations_protect() FROM PUBLIC, anon, authenticated;

-- 5a. A member's row changes only through the functions: joining, invitations,
--     manager_set_member_approval and manager_remove_member. They are SECURITY
--     DEFINER, so these policies do not touch them. A super admin still assigns
--     and removes managers, and never handles employees.
DROP POLICY IF EXISTS "Member rows are changed by functions only" ON public.organization_members;
CREATE POLICY "Member rows are changed by functions only"
ON public.organization_members AS RESTRICTIVE FOR UPDATE TO anon, authenticated
USING (public.is_super_admin() AND role::text <> 'member')
WITH CHECK (public.is_super_admin() AND role::text <> 'member');

DROP POLICY IF EXISTS "Member rows are deleted by functions only" ON public.organization_members;
CREATE POLICY "Member rows are deleted by functions only"
ON public.organization_members AS RESTRICTIVE FOR DELETE TO anon, authenticated
USING (public.is_super_admin() AND role::text <> 'member');

-- 5b. manager_set_member_approval of 00016. It answers join requests. Taking an
--     approved member out is manager_remove_member's job: that one asks for a
--     reason, ends the shift and writes the audit row.
CREATE OR REPLACE FUNCTION public.manager_set_member_approval(
  p_membership_id uuid,
  p_approval_status public.approval_status
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid;
  v_org uuid;
  v_status text;
BEGIN
  IF p_approval_status IS NULL OR p_approval_status::text NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid member approval status.' USING ERRCODE = '22023';
  END IF;

  SELECT user_id, organization_id INTO v_user, v_org
  FROM public.organization_members
  WHERE id = p_membership_id AND role::text = 'member';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member assignment not found.' USING ERRCODE = 'P0002';
  END IF;
  -- The whole rule: an approved assignment and an approved account.
  IF NOT public.is_approved_manager_of(v_org) THEN
    RAISE EXCEPTION 'Only an approved manager of this organization can decide member approvals.'
      USING ERRCODE = '42501';
  END IF;

  -- The member's lock, as in manager_remove_member and every attendance command.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user::text, 0));
  SELECT approval_status::text INTO v_status
  FROM public.organization_members
  WHERE id = p_membership_id AND role::text = 'member' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member assignment not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_status = 'approved' AND p_approval_status::text = 'rejected' THEN
    RAISE EXCEPTION 'An approved member is removed with manager_remove_member.'
      USING ERRCODE = '55000';
  END IF;

  UPDATE public.organization_members
  SET approval_status = p_approval_status, updated_at = timezone('utc'::text, now())
  WHERE id = p_membership_id;
  -- The account follows the person's best membership, so a "no" from this team
  -- does not lock them out of another one.
  PERFORM public.member_profile_resync(v_user);
END $$;
REVOKE ALL ON FUNCTION public.manager_set_member_approval(uuid, public.approval_status)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manager_set_member_approval(uuid, public.approval_status)
  TO authenticated;

-- 6. Whoever takes the access away, and however, the open shift in that team ends
--    with it, is paid once and is recorded. manager_remove_member has already ended
--    it with its reason, so this finds nothing left to do there.
CREATE OR REPLACE FUNCTION public.membership_end_shift()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.approval_status::text = 'approved'
     AND NEW.user_id = OLD.user_id AND NEW.organization_id = OLD.organization_id THEN
    RETURN NULL;
  END IF;
  -- The account or the whole team is being deleted: its shifts go with it.
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = OLD.user_id)
     OR NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = OLD.organization_id) THEN
    RETURN NULL;
  END IF;
  -- A clock-in under way finishes first, and is then found below.
  PERFORM pg_advisory_xact_lock(hashtextextended(OLD.user_id::text, 0));
  SELECT id, started_at INTO s FROM public.work_sessions
  WHERE user_id = OLD.user_id AND organization_id = OLD.organization_id
    AND status IN ('active', 'paused');
  IF FOUND THEN
    PERFORM public.attendance_close_session(s.id,
      LEAST(clock_timestamp(), public.shift_boundary(OLD.organization_id, OLD.user_id, s.started_at)),
      COALESCE(auth.uid(), public.attendance_system_actor()), 'system',
      'membership_ended', 'membership_ended', jsonb_build_object('role', OLD.role::text));
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.membership_end_shift() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS membership_end_shift ON public.organization_members;
CREATE TRIGGER membership_end_shift
  AFTER DELETE OR UPDATE ON public.organization_members
  FOR EACH ROW WHEN (OLD.approval_status = 'approved')
  EXECUTE FUNCTION public.membership_end_shift();

NOTIFY pgrst, 'reload schema';
