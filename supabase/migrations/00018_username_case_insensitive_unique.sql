-- 00018: usernames are used to log in, so they must identify one account
-- regardless of case. Existing accounts and data are not modified. If old
-- rows already collide, the index is skipped (with a notice) rather than
-- failing the migration or touching any account.
DO $$
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_key
    ON public.profiles (lower(username))
    WHERE username IS NOT NULL;
EXCEPTION WHEN unique_violation THEN
  RAISE NOTICE 'Skipped profiles_username_lower_key: existing usernames collide ignoring case.';
END;
$$;
