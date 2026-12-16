CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  selected_role public.user_role;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    UPDATE public.profiles
    SET email = NEW.email,
        full_name = COALESCE(NEW.raw_user_meta_data->>'full_name', full_name),
        avatar_url = COALESCE(NEW.raw_user_meta_data->>'avatar_url', avatar_url),
        username = COALESCE(NEW.raw_user_meta_data->>'username', username),
        updated_at = timezone('utc'::text, now())
    WHERE id = NEW.id;
    RETURN NEW;
  END IF;

  selected_role := CASE
    WHEN NEW.raw_user_meta_data->>'role' = 'manager' THEN 'manager'::public.user_role
    ELSE 'member'::public.user_role
  END;

  INSERT INTO public.profiles (
    id,
    email,
    full_name,
    avatar_url,
    username,
    role,
    approval_status
  )
  VALUES (
    NEW.id,
    NEW.email,
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'avatar_url',
    NEW.raw_user_meta_data->>'username',
    selected_role,
    'pending'
  )
  ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
      avatar_url = COALESCE(EXCLUDED.avatar_url, public.profiles.avatar_url),
      username = COALESCE(EXCLUDED.username, public.profiles.username),
      updated_at = timezone('utc'::text, now());

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;