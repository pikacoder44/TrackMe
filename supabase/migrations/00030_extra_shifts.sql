-- 00030_extra_shifts.sql
-- With a schedule turned on, nobody works on an unscheduled day without a manager's
-- approval. A manager approves an extra shift: one member, a start, an end and a
-- reason. Teams without an enabled schedule are not affected.
-- Additive: no existing row is changed. Needs 00027 and 00028; apply before the app
-- that uses it. If 00027 or 00028 is ever run again, run this file again after it:
-- they replace some of the same functions.
-- Undo with supabase/rollbacks/00030_extra_shifts.down.sql.
--
-- An extra shift is a shift_extensions row with a start. A row without one is extra
-- time, as before. So the same row security, cancelling and member removal apply,
-- and shift_boundary() ends the shift at the approved end like any other: by the
-- job of 00029 and on the member's next request.

-- Running this again after 00032 would silently drop its approval rule.
DO $$
BEGIN
  IF to_regprocedure('public.shift_schedule_decide(uuid,text)') IS NOT NULL THEN
    RAISE EXCEPTION '00032 is applied. Run its rollback before this file.';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.shift_boundary(uuid,uuid,timestamptz)') IS NULL
     OR to_regprocedure('public.attendance_exceptions(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Apply 00027 and 00028 first.';
  END IF;
END $$;

ALTER TABLE public.shift_extensions ADD COLUMN IF NOT EXISTS starts_at timestamptz;
ALTER TABLE public.shift_extensions DROP CONSTRAINT IF EXISTS shift_extensions_starts_before_end;
ALTER TABLE public.shift_extensions ADD CONSTRAINT shift_extensions_starts_before_end
  CHECK (starts_at IS NULL OR starts_at < ends_at);

-- 1. When does a shift end? (00027, plus extra shifts) -------------------------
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

-- 2. May this member start a shift now? ------------------------------------------
-- Yes without a schedule, during a scheduled or approved extra shift (or shortly
-- before it), and with extra time. A day without a shift is no longer enough.
CREATE OR REPLACE FUNCTION public.shift_allows_clock_in(p_org uuid, p_user uuid, p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT EXISTS (
        SELECT 1 FROM public.shift_extensions x
        WHERE x.organization_id = p_org AND x.user_id = p_user
          AND x.revoked_at IS NULL AND x.ends_at > p_at
          AND (x.starts_at IS NULL OR x.starts_at - public.shift_early_clock_in() <= p_at))
      OR EXISTS (
        SELECT 1 FROM public.shift_occurrences(p_org, p_at) o
        WHERE p_at >= o.starts_at - public.shift_early_clock_in() AND p_at < o.ends_at)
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
  v_code text;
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
      -- Same refusal, but the member is told which of the two it is.
      v_code := CASE WHEN EXISTS (
          SELECT 1 FROM public.shift_occurrences(p_organization_id, clock_timestamp()) o
          WHERE o.day_offset = 0) THEN 'outside_shift' ELSE 'day_off' END;
      PERFORM public.attendance_log(p_organization_id, v_uid, v_uid, p_operation,
        NULL, NULL, p_source, 'rejected', jsonb_build_object('code', v_code),
        p_idempotency_key);
      RETURN jsonb_build_object('ok', false, 'code', v_code,
        'attendance', public.attendance_state(v_uid));
    END IF;
  END IF;
  RETURN public.attendance_command_core(p_operation, p_organization_id, p_session_id,
    p_idempotency_key, p_source, p_project_id, p_notes);
END $$;

-- 3. Manager actions ---------------------------------------------------------------
-- Approves one extra shift. Who, when and why go to the audit trail.
CREATE OR REPLACE FUNCTION public.shift_extra_approve(
  p_org uuid, p_user uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_reason text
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
    WHEN p_user = v_uid THEN 'own_entry' -- nobody approves their own shift
    WHEN v_reason IS NULL OR length(v_reason) < 5 THEN 'reason_required'
    WHEN NOT EXISTS (SELECT 1 FROM public.shift_schedules
                     WHERE organization_id = p_org AND enabled) THEN 'no_schedule'
    WHEN p_starts_at IS NULL OR p_ends_at IS NULL OR p_ends_at <= v_now
         OR p_ends_at <= p_starts_at OR p_ends_at > p_starts_at + interval '24 hours'
         OR p_starts_at > v_now + interval '31 days' THEN 'invalid_time'
    WHEN EXISTS (SELECT 1 FROM public.shift_occurrences(p_org, p_starts_at) o
                 WHERE o.starts_at < p_ends_at AND o.ends_at > p_starts_at) THEN 'shift_planned'
    WHEN EXISTS (SELECT 1 FROM public.shift_extensions x
                 WHERE x.organization_id = p_org AND x.user_id = p_user
                   AND x.revoked_at IS NULL AND x.starts_at IS NOT NULL
                   AND x.starts_at < p_ends_at AND x.ends_at > p_starts_at) THEN 'extra_shift_exists'
  END;
  IF v_code IS NOT NULL THEN
    PERFORM public.attendance_log(p_org, p_user, v_uid, 'extra_shift_approve', NULL, NULL,
      'manager', 'rejected', jsonb_build_object('code', v_code));
    RETURN jsonb_build_object('ok', false, 'code', v_code);
  END IF;

  INSERT INTO public.shift_extensions
    (organization_id, user_id, starts_at, ends_at, reason, created_by, created_at)
  VALUES (p_org, p_user, p_starts_at, p_ends_at, v_reason, v_uid, v_now) RETURNING id INTO v_id;
  PERFORM public.attendance_log(p_org, p_user, v_uid, 'extra_shift_approve', NULL, NULL,
    'manager', 'applied', jsonb_build_object('extensionId', v_id,
      'startsAt', p_starts_at, 'endsAt', p_ends_at, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true, 'extensionId', v_id);
END $$;

-- Extra time does not have to wait for a coming extra shift to be over.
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
                   AND revoked_at IS NULL AND ends_at > v_now
                   AND starts_at IS NULL) THEN 'extension_exists'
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

-- Cancels either kind. An extra shift that is being worked ends now, with its hours.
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
  PERFORM public.attendance_log(x.organization_id, x.user_id, v_uid,
    CASE WHEN x.starts_at IS NULL THEN 'extension_cancel' ELSE 'extra_shift_cancel' END, NULL, NULL,
    'manager', 'applied', jsonb_build_object('extensionId', p_extension, 'endsAt', x.ends_at));
  RETURN jsonb_build_object('ok', true, 'outcome', 'applied');
END $$;

-- 4. Exceptions (00028): open shifts that nothing planned or approved covers --------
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
           -- Started outside every scheduled shift, without a manager's approval.
           v_scheduled AND NOT public.shift_allows_clock_in(p_org, ws.user_id, ws.started_at) AS unplanned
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

-- CREATE OR REPLACE keeps the grants of the functions above.
REVOKE ALL ON FUNCTION public.shift_extra_approve(uuid, uuid, timestamptz, timestamptz, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.shift_extra_approve(uuid, uuid, timestamptz, timestamptz, text)
  TO authenticated;
