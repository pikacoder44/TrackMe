-- Undo 00030. Run the 00031 rollback first, and this one before 00029 to 00027.
-- Restores the functions of 00027 and 00028 word for word. Nothing is deleted: the
-- starts_at column and every extra shift stay as history.
--
-- Extra shifts that are not over are cancelled (and audited), because the older
-- functions ignore their start and would let members work from now until their end.
-- Someone working one is clocked out with the hours worked so far.
DO $$
BEGIN
  IF to_regprocedure('public.shift_schedule_decide(uuid,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Run the 00033 and 00032 rollbacks first.';
  END IF;
END $$;

DO $$
DECLARE
  x record;
BEGIN
  FOR x IN
    UPDATE public.shift_extensions SET revoked_at = clock_timestamp()
    WHERE starts_at IS NOT NULL AND revoked_at IS NULL AND ends_at > clock_timestamp()
    RETURNING *
  LOOP
    PERFORM public.attendance_log(x.organization_id, x.user_id, public.attendance_system_actor(),
      'extra_shift_cancel', NULL, NULL, 'system', 'applied',
      jsonb_build_object('extensionId', x.id, 'endsAt', x.ends_at, 'reason', 'Extra shifts were turned off'));
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.shift_extra_approve(uuid, uuid, timestamptz, timestamptz, text);

CREATE OR REPLACE FUNCTION public.shift_boundary(p_org uuid, p_user uuid, p_started timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(
    -- The scheduled shift it was started in, or an approved later end.
    GREATEST(w.scheduled, x.extended), -- ignores NULLs; NULL when neither applies
    -- Started outside every scheduled shift: the end of the next one.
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
    SELECT max(LEAST(e.ends_at, COALESCE(e.revoked_at, e.ends_at))) AS extended
    FROM public.shift_extensions e
    WHERE e.organization_id = p_org AND e.user_id = p_user
      AND LEAST(e.ends_at, COALESCE(e.revoked_at, e.ends_at)) > p_started
  ) x
  WHERE s.organization_id = p_org AND s.enabled
$$;

CREATE OR REPLACE FUNCTION public.shift_allows_clock_in(p_org uuid, p_user uuid, p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT EXISTS (
        SELECT 1 FROM public.shift_extensions x
        WHERE x.organization_id = p_org AND x.user_id = p_user
          AND x.revoked_at IS NULL AND x.ends_at > p_at)
      OR EXISTS (
        SELECT 1 FROM public.shift_occurrences(p_org, p_at) o
        WHERE p_at >= o.starts_at - public.shift_early_clock_in() AND p_at < o.ends_at)
      OR NOT EXISTS (
        SELECT 1 FROM public.shift_occurrences(p_org, p_at) o
        WHERE o.day_offset = 0
           OR (o.day_offset = -1
               AND (o.ends_at AT TIME ZONE s.timezone) > (p_at AT TIME ZONE s.timezone)::date))
    FROM public.shift_schedules s
    WHERE s.organization_id = p_org AND s.enabled
  ), true)
$$;

CREATE OR REPLACE FUNCTION public.attendance_command(
  p_operation text,
  p_organization_id uuid,
  p_session_id uuid DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL,
  p_source text DEFAULT 'api',
  p_project_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NOT NULL AND public.attendance_can_track(v_uid, p_organization_id) THEN
    -- Takes the member's lock. A shift past its end is ended first, so nothing
    -- below can continue, pause or extend it.
    PERFORM public.attendance_close_user_if_due(v_uid);
    IF p_operation = 'clock_in' AND p_source IN ('dashboard', 'extension', 'api')
       AND NOT EXISTS (SELECT 1 FROM public.work_sessions
                       WHERE user_id = v_uid AND status IN ('active', 'paused'))
       -- A retry of a clock-in that already worked still gets its stored answer.
       AND NOT EXISTS (SELECT 1 FROM public.attendance_commands
                       WHERE user_id = v_uid AND idempotency_key = p_idempotency_key)
       AND NOT public.shift_allows_clock_in(p_organization_id, v_uid, clock_timestamp()) THEN
      PERFORM public.attendance_log(p_organization_id, v_uid, v_uid, p_operation,
        NULL, NULL, p_source, 'rejected', jsonb_build_object('code', 'outside_shift'),
        p_idempotency_key);
      RETURN jsonb_build_object('ok', false, 'code', 'outside_shift',
        'attendance', public.attendance_state(v_uid));
    END IF;
  END IF;
  RETURN public.attendance_command_core(p_operation, p_organization_id, p_session_id,
    p_idempotency_key, p_source, p_project_id, p_notes);
END $$;

CREATE OR REPLACE FUNCTION public.shift_extension_grant(
  p_org uuid, p_user uuid, p_ends_at timestamptz, p_reason text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_code text;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF length(COALESCE(v_reason, '')) > 1000 THEN
    RAISE EXCEPTION 'invalid argument' USING ERRCODE = '22023';
  END IF;
  -- Same answer for "not your team" and "not in your team".
  IF NOT public.attendance_is_manager_of(v_uid, p_org)
     OR NOT public.attendance_can_track(p_user, p_org) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  v_now := clock_timestamp();
  v_code := CASE
    WHEN p_user = v_uid THEN 'own_entry' -- nobody extends their own shift
    WHEN v_reason IS NULL OR length(v_reason) < 5 THEN 'reason_required'
    WHEN NOT EXISTS (SELECT 1 FROM public.shift_schedules
                     WHERE organization_id = p_org AND enabled) THEN 'no_schedule'
    WHEN p_ends_at IS NULL OR p_ends_at <= v_now OR p_ends_at > v_now + interval '24 hours'
      THEN 'invalid_time'
    WHEN EXISTS (SELECT 1 FROM public.shift_extensions
                 WHERE organization_id = p_org AND user_id = p_user
                   AND revoked_at IS NULL AND ends_at > v_now) THEN 'extension_exists'
    WHEN EXISTS (SELECT 1 FROM public.work_sessions ws
                 WHERE ws.user_id = p_user AND ws.organization_id = p_org
                   AND ws.status IN ('active', 'paused')
                   AND public.shift_boundary(p_org, p_user, ws.started_at) >= p_ends_at)
      THEN 'not_later'
  END;
  IF v_code IS NOT NULL THEN
    PERFORM public.attendance_log(p_org, p_user, v_uid, 'extension_grant', NULL, NULL,
      'manager', 'rejected', jsonb_build_object('code', v_code));
    RETURN jsonb_build_object('ok', false, 'code', v_code);
  END IF;

  INSERT INTO public.shift_extensions (organization_id, user_id, ends_at, reason, created_by, created_at)
  VALUES (p_org, p_user, p_ends_at, v_reason, v_uid, v_now) RETURNING id INTO v_id;
  PERFORM public.attendance_log(p_org, p_user, v_uid, 'extension_grant', NULL, NULL,
    'manager', 'applied', jsonb_build_object('extensionId', v_id, 'endsAt', p_ends_at, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true, 'extensionId', v_id);
END $$;

CREATE OR REPLACE FUNCTION public.shift_extension_cancel(p_extension uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  x record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO x FROM public.shift_extensions WHERE id = p_extension;
  IF NOT FOUND OR NOT public.attendance_is_manager_of(v_uid, x.organization_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  IF x.user_id = v_uid THEN
    RETURN jsonb_build_object('ok', false, 'code', 'own_entry');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(x.user_id::text, 0));
  UPDATE public.shift_extensions SET revoked_at = clock_timestamp(), revoked_by = v_uid
  WHERE id = p_extension AND revoked_at IS NULL AND ends_at > clock_timestamp();
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'outcome', 'noop');
  END IF;
  PERFORM public.attendance_log(x.organization_id, x.user_id, v_uid, 'extension_cancel', NULL, NULL,
    'manager', 'applied', jsonb_build_object('extensionId', p_extension, 'endsAt', x.ends_at));
  RETURN jsonb_build_object('ok', true, 'outcome', 'applied');
END $$;

CREATE OR REPLACE FUNCTION public.attendance_exceptions(p_org uuid)
RETURNS TABLE (kind text, user_id uuid, session_id uuid, time_entry_id uuid,
               started_at timestamptz, scheduled_end timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_scheduled boolean;
BEGIN
  IF NOT public.attendance_is_manager_of(auth.uid(), p_org) THEN RETURN; END IF;
  SELECT EXISTS (SELECT 1 FROM public.shift_schedules s
                 WHERE s.organization_id = p_org AND s.enabled) INTO v_scheduled;
  RETURN QUERY
  WITH open AS (
    SELECT ws.*, public.shift_boundary(p_org, ws.user_id, ws.started_at) AS boundary,
           -- Started outside every scheduled shift, without approved extra time.
           v_scheduled
             AND NOT EXISTS (
               SELECT 1 FROM public.shift_occurrences(p_org, ws.started_at) o
               WHERE o.starts_at - public.shift_early_clock_in() <= ws.started_at
                 AND o.ends_at > ws.started_at)
             AND NOT EXISTS (
               SELECT 1 FROM public.shift_extensions x
               WHERE x.organization_id = p_org AND x.user_id = ws.user_id
                 AND x.revoked_at IS NULL AND x.ends_at > ws.started_at) AS unplanned
    FROM public.work_sessions ws
    WHERE ws.organization_id = p_org AND ws.status IN ('active', 'paused')
  ), flagged AS (
    SELECT CASE
        WHEN o.boundary <= v_now AND EXISTS (
          SELECT 1 FROM public.attendance_audit a
          WHERE a.user_id = o.user_id AND a.session_id = o.id
            AND a.operation = 'scheduled_clock_out' AND a.outcome = 'rejected') THEN 'close_failed'
        WHEN o.boundary <= v_now - interval '2 minutes' THEN 'overdue'
        WHEN o.boundary <= v_now THEN NULL -- the job runs every minute
        WHEN o.boundary <= v_now + interval '15 minutes' THEN 'ending_soon'
        WHEN o.unplanned THEN 'no_shift_today'
        WHEN o.boundary IS NOT NULL THEN NULL
        WHEN v_now - o.started_at > make_interval(hours => public.attendance_stale_hours()) THEN 'long_shift'
      END AS kind,
      o.user_id, o.id AS session_id, NULL::uuid AS time_entry_id, o.started_at, o.boundary
    FROM open o
    UNION ALL
    SELECT CASE WHEN te.flag_reason = 'long_shift' THEN 'long_shift' ELSE 'invalid_time' END,
      te.user_id, te.session_id, te.id, te.started_at, NULL
    FROM public.time_entries te
    WHERE te.organization_id = p_org
      AND te.started_at > v_now - interval '14 days'
      AND te.approval_status::text <> 'rejected'
      AND te.flag_reason IS DISTINCT FROM 'adjusted' -- a manager already dealt with it
      AND (te.flag_reason = 'long_shift'
           OR te.ended_at IS NULL OR te.ended_at < te.started_at
           OR te.ended_at > v_now + interval '5 minutes'
           OR te.duration_seconds IS NULL OR te.duration_seconds < 0
           OR te.duration_seconds > extract(epoch FROM (te.ended_at - te.started_at)) + 60)
  )
  SELECT f.kind, f.user_id, f.session_id, f.time_entry_id, f.started_at, f.boundary
  FROM flagged f WHERE f.kind IS NOT NULL
  ORDER BY f.started_at DESC LIMIT 100;
END $$;

-- Anyone on a cancelled extra shift is clocked out now, with the hours worked.
SELECT public.attendance_close_due_shifts();
