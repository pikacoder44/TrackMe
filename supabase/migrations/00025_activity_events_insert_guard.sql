-- 00025_activity_events_insert_guard.sql
-- Clients (anon, authenticated) can insert into activity_events straight through
-- the Supabase API, skipping /api/v1/events/sync. The existing insert policies
-- only check workspace membership and user_id (00001, 00017) and refuse
-- break_start/break_end (00022). Nothing limited the event type, the session,
-- the size or the timestamp.
--
-- This adds ONE more RESTRICTIVE insert policy. Restrictive policies are ANDed
-- with the permissive and the other restrictive ones, so none is weakened. After
-- it a client row must have:
--   * event_type active_tick or idle_tick (00022 stays and is now redundant)
--   * session_id NULL or a session of the same user in the same workspace
--   * payload at most 8192 bytes as jsonb text, window_title at most 2000
--     characters, app_name at most 500. The API allows 4096 compact JSON bytes;
--     jsonb text adds spaces after ":" and ",", at most 1.5x, so anything the
--     API accepts also passes here.
--   * recorded_at within 25 hours of now (the API allows 24; one hour of slack)
-- The attendance functions are SECURITY DEFINER and run as the table owner, so
-- they are not subject to row security and keep writing break events.
-- Existing rows are not read or changed. Undo with
-- supabase/rollbacks/00025_activity_events_insert_guard.down.sql.

CREATE OR REPLACE FUNCTION public.owns_work_session(p_session uuid, p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.work_sessions ws
    WHERE ws.id = p_session
      AND ws.user_id = auth.uid()
      AND ws.organization_id = p_org
  )
$$;
REVOKE ALL ON FUNCTION public.owns_work_session(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owns_work_session(uuid, uuid) TO anon, authenticated;

DROP POLICY IF EXISTS "Clients write only valid activity ticks" ON public.activity_events;
CREATE POLICY "Clients write only valid activity ticks"
ON public.activity_events AS RESTRICTIVE FOR INSERT
TO anon, authenticated
WITH CHECK (
  event_type IN ('active_tick', 'idle_tick')
  AND (session_id IS NULL OR public.owns_work_session(session_id, organization_id))
  AND (payload IS NULL OR octet_length(payload::text) <= 8192)
  AND (window_title IS NULL OR char_length(window_title) <= 2000)
  AND (app_name IS NULL OR char_length(app_name) <= 500)
  AND recorded_at BETWEEN now() - interval '25 hours' AND now() + interval '25 hours'
);
