DO $$
DECLARE
  has_member BOOLEAN;
  has_employee BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_enum
    WHERE enumtypid = 'public.user_role'::regtype
      AND enumlabel = 'member'
  ) INTO has_member;
  SELECT EXISTS (
    SELECT 1
    FROM pg_enum
    WHERE enumtypid = 'public.user_role'::regtype
      AND enumlabel = 'employee'
  ) INTO has_employee;

  IF NOT has_member AND has_employee THEN
    ALTER TYPE public.user_role RENAME VALUE 'employee' TO 'member';
    has_member := true;
  ELSIF NOT has_member THEN
    ALTER TYPE public.user_role ADD VALUE 'member';
  END IF;

  UPDATE public.organization_members
  SET role = 'manager'
  WHERE role::TEXT IN ('owner', 'admin');

  IF has_member THEN
    UPDATE public.organization_members
    SET role = 'member'
    WHERE role::TEXT = 'employee';
  END IF;
END;
$$;

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'super_admin';

ALTER TABLE public.organization_members
  DROP CONSTRAINT IF EXISTS organization_members_role_check;

ALTER TABLE public.organization_members
  ADD CONSTRAINT organization_members_role_check
  CHECK (role::TEXT IN ('super_admin', 'manager', 'member'));

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_pending_signup BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.profiles
  ALTER COLUMN role DROP DEFAULT;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_role_check;

DO $$
DECLARE
  saved_policies JSONB;
  saved_policy JSONB;
  role_list TEXT;
  policy_using TEXT;
  policy_check TEXT;
  policy_sql TEXT;
BEGIN
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'name', policyname,
        'permissive', permissive,
        'roles', to_jsonb(roles),
        'command', cmd,
        'using', qual,
        'with_check', with_check
      )
    ),
    '[]'::JSONB
  )
  INTO saved_policies
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'profiles';

  FOR saved_policy IN
    SELECT jsonb_array_elements(saved_policies)
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.profiles',
      saved_policy->>'name'
    );
  END LOOP;

  EXECUTE 'ALTER TABLE public.profiles ALTER COLUMN role TYPE TEXT USING role::TEXT';

  UPDATE public.profiles
  SET role = CASE role
    WHEN 'super_admin' THEN 'super_admin'
    WHEN 'manager' THEN 'manager'
    WHEN 'owner' THEN 'manager'
    WHEN 'admin' THEN 'manager'
    ELSE 'member'
  END;

  UPDATE public.profiles
  SET is_pending_signup = approval_status = 'pending'
  WHERE role IN ('manager', 'member');

  EXECUTE 'ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT ''member''';
  EXECUTE 'ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check CHECK (role IN (''super_admin'', ''manager'', ''member''))';

  FOR saved_policy IN
    SELECT jsonb_array_elements(saved_policies)
  LOOP
    SELECT string_agg(
      CASE
        WHEN lower(policy_role) = 'public' THEN 'PUBLIC'
        ELSE quote_ident(policy_role)
      END,
      ', '
    )
    INTO role_list
    FROM jsonb_array_elements_text(saved_policy->'roles') AS role_entry(policy_role);

    policy_using := regexp_replace(
      saved_policy->>'using',
      '::[[:space:]]*("?public"?\.)?"?user_role"?',
      '::text',
      'gi'
    );
    policy_check := regexp_replace(
      saved_policy->>'with_check',
      '::[[:space:]]*("?public"?\.)?"?user_role"?',
      '::text',
      'gi'
    );

    policy_sql := format(
      'CREATE POLICY %I ON public.profiles AS %s FOR %s TO %s%s%s',
      saved_policy->>'name',
      saved_policy->>'permissive',
      saved_policy->>'command',
      role_list,
      CASE WHEN policy_using IS NULL THEN '' ELSE format(' USING (%s)', policy_using) END,
      CASE WHEN policy_check IS NULL THEN '' ELSE format(' WITH CHECK (%s)', policy_check) END
    );

    EXECUTE policy_sql;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  selected_role TEXT;
  selected_username TEXT;
BEGIN
  selected_role := CASE
    WHEN lower(COALESCE(NEW.raw_user_meta_data->>'role', '')) = 'manager'
      THEN 'manager'
    ELSE 'member'
  END;

  selected_username := NULLIF(lower(btrim(NEW.raw_user_meta_data->>'username')), '');
  IF selected_username IS NULL THEN
    selected_username := NULLIF(lower(split_part(COALESCE(NEW.email, ''), '@', 1)), '');
  END IF;

  BEGIN
    INSERT INTO public.profiles (
      id,
      email,
      full_name,
      avatar_url,
      username,
      role,
      approval_status,
      is_pending_signup
    )
    VALUES (
      NEW.id,
      COALESCE(NEW.email, ''),
      NEW.raw_user_meta_data->>'full_name',
      NEW.raw_user_meta_data->>'avatar_url',
      selected_username,
      selected_role,
      'pending',
      true
    )
    ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
        avatar_url = COALESCE(EXCLUDED.avatar_url, public.profiles.avatar_url),
        username = COALESCE(EXCLUDED.username, public.profiles.username),
        updated_at = timezone('utc'::text, now());
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO public.profiles (
      id,
      email,
      full_name,
      avatar_url,
      username,
      role,
      approval_status,
      is_pending_signup
    )
    VALUES (
      NEW.id,
      COALESCE(NEW.email, ''),
      NEW.raw_user_meta_data->>'full_name',
      NEW.raw_user_meta_data->>'avatar_url',
      COALESCE(selected_username, 'member') || '-' || NEW.id::TEXT,
      selected_role,
      'pending',
      true
    )
    ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
        avatar_url = COALESCE(EXCLUDED.avatar_url, public.profiles.avatar_url),
        username = EXCLUDED.username,
        updated_at = timezone('utc'::text, now());
  END;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT OR UPDATE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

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

REVOKE ALL ON FUNCTION public.manager_set_member_approval(UUID, public.approval_status) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.manager_set_member_approval(UUID, public.approval_status) FROM anon;
GRANT EXECUTE ON FUNCTION public.manager_set_member_approval(UUID, public.approval_status) TO authenticated;

WITH missing_profiles AS (
  SELECT
    auth_user.id,
    auth_user.email,
    auth_user.raw_user_meta_data,
    NULLIF(lower(btrim(auth_user.raw_user_meta_data->>'username')), '') AS base_username
  FROM auth.users AS auth_user
  LEFT JOIN public.profiles AS profile ON profile.id = auth_user.id
  WHERE profile.id IS NULL
), prepared_profiles AS (
  SELECT
    missing_profiles.*,
    count(*) OVER (PARTITION BY lower(base_username)) AS username_count
  FROM missing_profiles
)
INSERT INTO public.profiles (
  id,
  email,
  full_name,
  avatar_url,
  username,
  role,
  approval_status,
  is_pending_signup
)
SELECT
  prepared.id,
  COALESCE(prepared.email, ''),
  prepared.raw_user_meta_data->>'full_name',
  prepared.raw_user_meta_data->>'avatar_url',
  CASE
    WHEN prepared.base_username IS NULL THEN NULL
    WHEN prepared.username_count = 1
      AND NOT EXISTS (
        SELECT 1
        FROM public.profiles AS existing_profile
        WHERE lower(existing_profile.username) = prepared.base_username
      ) THEN prepared.base_username
    ELSE prepared.base_username || '-' || prepared.id::TEXT
  END,
  CASE
    WHEN lower(COALESCE(prepared.raw_user_meta_data->>'role', '')) = 'manager'
      THEN 'manager'
    ELSE 'member'
  END,
  'pending',
  true
FROM prepared_profiles AS prepared
ON CONFLICT (id) DO NOTHING;