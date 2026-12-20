-- 00017: keep member approval consistent and add one-time extension pairing.
--
-- Background: members are approved on organization_members, but the older
-- approve path also tried to update profiles with the manager's own RLS
-- client. profiles only allows `id = auth.uid()` updates, so that update
-- matched 0 rows without an error and profiles stayed pending. The app now
-- treats the membership as authoritative; this migration repairs old rows
-- and keeps profiles in step from now on.

-- 1. Repair: copy the strongest member membership status onto the profile.
WITH member_status AS (
  SELECT
    om.user_id,
    CASE
      WHEN bool_or(om.approval_status::TEXT = 'approved') THEN 'approved'
      WHEN bool_or(om.approval_status::TEXT = 'pending') THEN 'pending'
      ELSE 'rejected'
    END AS status
  FROM public.organization_members AS om
  WHERE om.role::TEXT = 'member'
  GROUP BY om.user_id
)
UPDATE public.profiles AS p
SET approval_status = ms.status::public.approval_status,
    is_pending_signup = (ms.status = 'pending'),
    updated_at = timezone('utc'::text, now())
FROM member_status AS ms
WHERE p.id = ms.user_id
  AND p.role = 'member'
  AND (
    p.approval_status::TEXT IS DISTINCT FROM ms.status
    OR p.is_pending_signup IS DISTINCT FROM (ms.status = 'pending')
  );

-- 2. Keep profiles in step whenever a member membership changes.
--    SECURITY DEFINER writes profiles directly, so it adds no RLS policy
--    and cannot recurse through policies.
CREATE OR REPLACE FUNCTION public.sync_member_profile_approval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status TEXT;
BEGIN
  IF NEW.role::TEXT <> 'member' THEN
    RETURN NEW;
  END IF;

  SELECT CASE
    WHEN bool_or(approval_status::TEXT = 'approved') THEN 'approved'
    WHEN bool_or(approval_status::TEXT = 'pending') THEN 'pending'
    ELSE 'rejected'
  END
  INTO v_status
  FROM public.organization_members
  WHERE user_id = NEW.user_id
    AND role::TEXT = 'member';

  UPDATE public.profiles
  SET approval_status = v_status::public.approval_status,
      is_pending_signup = (v_status = 'pending'),
      updated_at = timezone('utc'::text, now())
  WHERE id = NEW.user_id
    AND role = 'member';

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_member_profile_approval() FROM PUBLIC;

DROP TRIGGER IF EXISTS sync_member_profile_approval ON public.organization_members;
CREATE TRIGGER sync_member_profile_approval
  AFTER INSERT OR UPDATE OF approval_status, role ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION public.sync_member_profile_approval();

-- 3. One-time extension pairing codes (hash only, short-lived, single use).
--    RLS is on with no policies: only the server's service role can use it.
CREATE TABLE IF NOT EXISTS public.extension_pairing_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS extension_pairing_codes_user_idx
  ON public.extension_pairing_codes (user_id);

ALTER TABLE public.extension_pairing_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.extension_pairing_codes FROM anon, authenticated;

-- 4. Defence in depth: activity can only be written by an approved member of
--    that workspace, even for direct API calls that skip our routes. This is
--    a RESTRICTIVE policy, so it narrows the existing insert policy and never
--    widens access. The helper is SECURITY DEFINER, so no policy recursion.
CREATE OR REPLACE FUNCTION public.is_approved_org_member(lookup_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members
    WHERE organization_id = lookup_org_id
      AND user_id = auth.uid()
      AND approval_status::TEXT = 'approved'
  );
$$;

DROP POLICY IF EXISTS "Only approved members can insert activity events"
  ON public.activity_events;
CREATE POLICY "Only approved members can insert activity events"
ON public.activity_events AS RESTRICTIVE FOR INSERT
WITH CHECK (public.is_approved_org_member(organization_id));
