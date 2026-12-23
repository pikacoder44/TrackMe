-- Undo 00032. Run the 00033 rollback first and this one before 00031 to 00027, with
-- the previous app back first. Refuses while an open shift still depends on the cap.
-- Restores shift_boundary (00030) and shift_schedule_save (00027)
-- word for word: managers can again widen their own team's hours alone, and an
-- open shift held to its old end can move to a later one. Check open shifts
-- before running this. Requests, the column and the audit trail stay.
DO $$
BEGIN
  IF to_regprocedure('public.shift_local_instant(timestamp,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Run the 00033 rollback first.';
  END IF;
END $$;

-- A shift held to its old end would move to a later one without the cap.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.work_sessions
             WHERE status IN ('active', 'paused') AND schedule_end_cap IS NOT NULL) THEN
    RAISE EXCEPTION 'Open shifts still depend on 00032. End them, or wait until they end, then run this again.';
  END IF;
END $$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    UPDATE public.shift_schedule_requests SET status = 'lapsed', decided_at = clock_timestamp()
    WHERE status = 'pending' RETURNING *
  LOOP
    PERFORM public.attendance_log(r.organization_id, r.requested_by, public.attendance_system_actor(),
      'schedule_change_lapse', NULL, NULL, 'system', 'applied', jsonb_build_object('requestId', r.id));
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.shift_boundary(p_org uuid, p_user uuid, p_started timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(
    -- The scheduled shift it was started in, or an approved later end.
    GREATEST(w.scheduled, x.extra, x.extended), -- ignores NULLs; NULL when none applies
    -- Started outside all of them (the schedule was turned on or changed since):
    -- the end of the next scheduled one.
    w.next_end)
  FROM public.shift_schedules s
  CROSS JOIN LATERAL (
    -- A schedule saved after the shift should have ended takes effect when it
    -- was saved: changing the hours never removes time already worked.
    SELECT CASE WHEN min(o.ends_at) FILTER (WHERE o.starts_at - public.shift_early_clock_in() <= p_started) IS NOT NULL
             THEN GREATEST(min(o.ends_at) FILTER (WHERE o.starts_at - public.shift_early_clock_in() <= p_started), s.updated_at) END AS scheduled,
           CASE WHEN min(o.ends_at) IS NOT NULL
             THEN GREATEST(min(o.ends_at), s.updated_at) END AS next_end
    FROM public.shift_occurrences(p_org, p_started) o
    WHERE o.ends_at > p_started
  ) w
  CROSS JOIN LATERAL (
    SELECT max(e.until) FILTER (WHERE e.starts_at IS NULL) AS extended,
           -- An extra shift counts for a shift started in it, or up to two hours early
           -- unless that was a scheduled shift, which keeps its own end. The first one
           -- to end wins, so an early start of the next one does not join the two.
           min(e.until) FILTER (WHERE e.starts_at <= p_started
             OR (w.scheduled IS NULL AND e.starts_at - public.shift_early_clock_in() <= p_started)) AS extra
    FROM (SELECT starts_at, LEAST(ends_at, COALESCE(revoked_at, ends_at)) AS until
          FROM public.shift_extensions
          WHERE organization_id = p_org AND user_id = p_user) e
    WHERE e.until > p_started
  ) x
  WHERE s.organization_id = p_org AND s.enabled
$$;

CREATE OR REPLACE FUNCTION public.shift_schedule_save(
  p_org uuid, p_enabled boolean, p_timezone text, p_days jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_old jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.attendance_is_manager_of(v_uid, p_org) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  IF p_enabled IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = p_timezone) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_timezone');
  END IF;
  IF jsonb_typeof(p_days) IS DISTINCT FROM 'array' OR jsonb_array_length(p_days) > 7
     OR (p_enabled AND jsonb_array_length(p_days) = 0)
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_days) d
       WHERE jsonb_typeof(d) <> 'object'
          OR COALESCE(d ->> 'weekday', '') !~ '^[0-6]$'
          OR COALESCE(d ->> 'start', '') !~ '^([01]\d|2[0-3]):[0-5]\d$'
          OR COALESCE(d ->> 'end', '') !~ '^([01]\d|2[0-3]):[0-5]\d$'
          OR d ->> 'start' = d ->> 'end')
     OR (SELECT count(*) <> count(DISTINCT d ->> 'weekday') FROM jsonb_array_elements(p_days) d) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_days');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('shift_schedule:' || p_org::text, 0));
  -- Shifts already past the old end finish by the old hours.
  PERFORM public.attendance_close_due_shifts(p_org);

  SELECT jsonb_build_object('enabled', s.enabled, 'timezone', s.timezone, 'days', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('weekday', d.weekday,
      'start', to_char(d.start_time, 'HH24:MI'), 'end', to_char(d.end_time, 'HH24:MI'))
      ORDER BY d.weekday), '[]'::jsonb)
    FROM public.shift_schedule_days d WHERE d.organization_id = p_org))
  INTO v_old FROM public.shift_schedules s WHERE s.organization_id = p_org;

  INSERT INTO public.shift_schedules (organization_id, enabled, timezone, updated_at, updated_by)
  VALUES (p_org, p_enabled, p_timezone, clock_timestamp(), v_uid)
  ON CONFLICT (organization_id) DO UPDATE
  SET enabled = excluded.enabled, timezone = excluded.timezone,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  DELETE FROM public.shift_schedule_days WHERE organization_id = p_org;
  INSERT INTO public.shift_schedule_days (organization_id, weekday, start_time, end_time)
  SELECT p_org, (d ->> 'weekday')::smallint, (d ->> 'start')::time, (d ->> 'end')::time
  FROM jsonb_array_elements(p_days) d;

  PERFORM public.attendance_log(p_org, v_uid, v_uid, 'schedule_save', NULL, NULL,
    'manager', 'applied', jsonb_build_object('old', v_old, 'new',
      jsonb_build_object('enabled', p_enabled, 'timezone', p_timezone, 'days', p_days)));
  RETURN jsonb_build_object('ok', true);
END $$;

DROP FUNCTION IF EXISTS public.shift_schedule_decide(uuid, text);
DROP FUNCTION IF EXISTS public.shift_schedule_apply(uuid, boolean, text, jsonb, uuid, boolean);
DROP FUNCTION IF EXISTS public.shift_schedule_lock(uuid);
DROP FUNCTION IF EXISTS public.shift_covering_date(uuid, timestamptz);
DROP FUNCTION IF EXISTS public.shift_schedule_widens(uuid, boolean, text, jsonb);
DROP FUNCTION IF EXISTS public.shift_schedule_json(uuid);
