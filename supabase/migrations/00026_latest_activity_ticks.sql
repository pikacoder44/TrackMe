-- 00026: newest activity tick per member, in one query.
-- The manager dashboard needs "latest tick per person" for the whole team. Reading raw rows
-- and picking the newest in the app lets one very chatty member crowd out everyone else's
-- rows. This function returns exactly one row per member.
-- SECURITY INVOKER: the caller's row security still applies, so a manager only gets rows
-- from workspaces they may already read. It adds no new access.
-- Apply order: any time; the app falls back to a bounded plain query until it exists.
-- Rollback: supabase/rollbacks/00026_latest_activity_ticks.down.sql

CREATE OR REPLACE FUNCTION public.latest_activity_ticks(p_organization_id uuid, p_since timestamptz)
RETURNS TABLE (
  user_id uuid,
  event_type text,
  window_title text,
  app_name text,
  recorded_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT DISTINCT ON (e.user_id)
    e.user_id, e.event_type, e.window_title, e.app_name, e.recorded_at
  FROM public.activity_events e
  WHERE e.organization_id = p_organization_id
    AND e.recorded_at >= p_since
    AND e.recorded_at <= now() + interval '1 minute'
    AND e.event_type IN ('active_tick', 'idle_tick')
  ORDER BY e.user_id, e.recorded_at DESC;
$$;

REVOKE ALL ON FUNCTION public.latest_activity_ticks(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.latest_activity_ticks(uuid, timestamptz) TO authenticated;
