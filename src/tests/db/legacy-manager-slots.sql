-- TEST FIXTURE: the two legacy functions as they exist on the hosted database
-- (recovered from deleted migrations 00008 and 00009). Default grants apply,
-- as they did before the manual revoke.
-- 5. SECURITY DEFINER RPC to provision pre-approved manager slots safely
CREATE OR REPLACE FUNCTION public.provision_manager_slot(
  p_full_name TEXT,
  p_username TEXT,
  p_email TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT;
  v_existing_id UUID;
  v_result JSONB;
BEGIN
  -- Verify caller is super admin
  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_caller_role IS DISTINCT FROM 'super_admin' THEN
    RAISE EXCEPTION 'Forbidden: Only super admins can provision manager slots.';
  END IF;

  -- Check existing profile
  SELECT id INTO v_existing_id
  FROM public.profiles
  WHERE lower(username) = lower(p_username) OR lower(email) = lower(p_email)
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.profiles
    SET full_name = COALESCE(p_full_name, full_name),
        role = 'manager',
        approval_status = 'approved',
        email = lower(p_email),
        username = lower(p_username)
    WHERE id = v_existing_id
    RETURNING jsonb_build_object(
      'id', id,
      'fullName', full_name,
      'username', username,
      'email', email
    ) INTO v_result;
  ELSE
    INSERT INTO public.profiles (
      id,
      full_name,
      username,
      email,
      role,
      approval_status
    )
    VALUES (
      gen_random_uuid(),
      p_full_name,
      lower(p_username),
      lower(p_email),
      'manager',
      'approved'
    )
    RETURNING jsonb_build_object(
      'id', id,
      'fullName', full_name,
      'username', username,
      'email', email
    ) INTO v_result;
  END IF;

  RETURN v_result;
END;
$$;

-- 3. Update claim_preapproved_manager function to set is_pending_signup = false
CREATE OR REPLACE FUNCTION public.claim_preapproved_manager(
  p_preapproved_id UUID,
  p_new_user_id UUID,
  p_email TEXT,
  p_full_name TEXT,
  p_username TEXT
)
RETURNS JSONB AS $$
BEGIN
  -- 1. Insert/upsert profile for the new authenticated user
  INSERT INTO public.profiles (
    id, email, full_name, username, role, approval_status, is_pending_signup, updated_at
  )
  VALUES (
    p_new_user_id,
    p_email,
    p_full_name,
    p_username,
    'manager',
    'approved',
    false,
    now()
  )
  ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      full_name = EXCLUDED.full_name,
      username = EXCLUDED.username,
      role = 'manager',
      approval_status = 'approved',
      is_pending_signup = false,
      updated_at = now();

  -- 2. If distinct pre-approved slot, transfer related team records
  IF p_preapproved_id IS NOT NULL AND p_preapproved_id <> p_new_user_id THEN
    -- Transfer organization memberships
    UPDATE public.organization_members
    SET user_id = p_new_user_id
    WHERE user_id = p_preapproved_id;

    -- Transfer manager notifications
    UPDATE public.manager_notifications
    SET manager_id = p_new_user_id
    WHERE manager_id = p_preapproved_id;

    -- Transfer daily reports
    UPDATE public.daily_reports
    SET manager_id = p_new_user_id
    WHERE manager_id = p_preapproved_id;

    -- Transfer work sessions & time entries if any
    UPDATE public.work_sessions
    SET user_id = p_new_user_id
    WHERE user_id = p_preapproved_id;

    UPDATE public.time_entries
    SET user_id = p_new_user_id
    WHERE user_id = p_preapproved_id;

    -- Remove placeholder profile slot
    DELETE FROM public.profiles WHERE id = p_preapproved_id;
  END IF;

  RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- TEST FIXTURE: other ways the hosted database differs from the repo chain,
-- from the read-only policy and trigger listings.
--
-- 1. No foreign key from profiles to auth.users (migration 00007 dropped it).
DO $$
DECLARE fk text;
BEGIN
  FOR fk IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.profiles'::regclass AND contype = 'f' LOOP
    EXECUTE 'ALTER TABLE public.profiles DROP CONSTRAINT ' || quote_ident(fk);
  END LOOP;
END $$;

-- 2. Hosted has no "Managers can manage organization members" policy (the
-- file for 00013 would make it recurse); manager access comes from the
-- "Owners, admins and managers" policy of 00004.
DROP POLICY IF EXISTS "Managers can manage organization members" ON public.organization_members;

-- 3. Hosted has wide-open permissive profile policies.
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow authenticated users to insert profiles" ON public.profiles
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Allow authenticated users to update profiles" ON public.profiles
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Allow super admins to update any profile" ON public.profiles
  FOR UPDATE TO authenticated USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());
CREATE POLICY "Allow super admins to insert any profile" ON public.profiles
  FOR INSERT TO authenticated WITH CHECK (public.is_super_admin());
CREATE POLICY "Allow super admins to view all profiles" ON public.profiles
  FOR SELECT TO authenticated USING (public.is_super_admin());
