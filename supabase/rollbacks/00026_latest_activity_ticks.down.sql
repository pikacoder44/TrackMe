-- Undo 00026. The app falls back to its plain bounded query.
DROP FUNCTION IF EXISTS public.latest_activity_ticks(uuid, timestamptz);
