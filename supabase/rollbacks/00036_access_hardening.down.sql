-- Undo 00036. The gaps it closed are open again. No row is changed.
-- Run it before the rollback of any older migration.
DROP POLICY IF EXISTS "Only approved teammates read other profiles" ON public.profiles;
DROP POLICY IF EXISTS "Only approved members add sensible time entries" ON public.time_entries;
DROP POLICY IF EXISTS "Member rows are changed by functions only" ON public.organization_members;
DROP POLICY IF EXISTS "Member rows are deleted by functions only" ON public.organization_members;
DROP TRIGGER IF EXISTS membership_end_shift ON public.organization_members;
DROP FUNCTION IF EXISTS public.membership_end_shift();
DROP FUNCTION IF EXISTS public.shares_approved_team(uuid);

CREATE OR REPLACE FUNCTION public.get_user_role(lookup_org_id UUID)
RETURNS user_role AS $$
  SELECT role
  FROM public.organization_members
  WHERE organization_id = lookup_org_id 
    AND user_id = auth.uid()
  LIMIT 1;
$$ LANGUAGE sql SECURITY DEFINER STABLE;
-- 00001 set no search_path; a replace keeps one unless it is reset.
ALTER FUNCTION public.get_user_role(uuid) RESET search_path;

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

-- As in 00016.
CREATE OR REPLACE FUNCTION public.manager_set_member_approval(
  p_membership_id UUID,
  p_approval_status public.approval_status
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target_user_id UUID;
  target_organization_id UUID;
BEGIN
  IF p_approval_status IS NULL
    OR p_approval_status NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid member approval status.' USING ERRCODE = '22023';
  END IF;

  SELECT membership.user_id, membership.organization_id
  INTO target_user_id, target_organization_id
  FROM public.organization_members AS membership
  WHERE membership.id = p_membership_id
    AND membership.role = 'member'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member assignment not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organization_members AS manager
    WHERE manager.organization_id = target_organization_id
      AND manager.user_id = auth.uid()
      AND manager.role = 'manager'
      AND manager.approval_status = 'approved'
  ) THEN
    RAISE EXCEPTION 'Only an approved manager of this organization can decide member approvals.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.organization_members
  SET approval_status = p_approval_status,
      updated_at = timezone('utc'::text, now())
  WHERE id = p_membership_id;

  UPDATE public.profiles
  SET approval_status = p_approval_status,
      is_pending_signup = false,
      updated_at = timezone('utc'::text, now())
  WHERE id = target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member profile not found.' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
