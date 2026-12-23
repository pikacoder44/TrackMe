-- 00032_schedule_change_approval.sql
-- A manager may not give themselves working time through the team schedule.
--  * A change that only takes time away, or turns a schedule on, applies at once.
--  * Anything that could allow more work (longer or moved hours, a new day,
--    another time zone, turning the schedule off) waits as a request until another
--    approved manager of the team, or a super admin, approves it. Nothing changes
--    for anyone until then.
--  * A schedule change never moves an open shift to a later scheduled end, unless
--    an approved change lengthens the very shift it is in.
-- Additive: no existing row is changed. Needs 00027 and 00030; apply before the
-- app that uses it. If 00027 or 00030 is ever run again, run this file again.
-- Undo with supabase/rollbacks/00032_schedule_change_approval.down.sql.

DO $$
BEGIN
  IF to_regprocedure('public.shift_extra_approve(uuid,uuid,timestamptz,timestamptz,text)') IS NULL
     OR to_regprocedure('public.is_super_admin()') IS NULL THEN
    RAISE EXCEPTION 'Apply 00027 to 00030 first.';
  END IF;
END $$;

-- 1. The end an open shift had before the schedule changed under it.
ALTER TABLE public.work_sessions ADD COLUMN IF NOT EXISTS schedule_end_cap timestamptz;

CREATE TABLE IF NOT EXISTS public.shift_schedule_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL,
  enabled boolean NOT NULL,
  timezone text NOT NULL,
  days jsonb NOT NULL,
  previous jsonb NOT NULL,            -- the schedule it would replace
  base_updated_at timestamptz NOT NULL, -- stale once the schedule was saved again
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'lapsed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS shift_schedule_requests_one_pending
  ON public.shift_schedule_requests (organization_id) WHERE status = 'pending';

ALTER TABLE public.shift_schedule_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_schedule_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shift_schedule_requests TO authenticated;
DROP POLICY IF EXISTS "Team managers and super admins read schedule requests" ON public.shift_schedule_requests;
CREATE POLICY "Team managers and super admins read schedule requests"
ON public.shift_schedule_requests FOR SELECT TO authenticated
USING (public.is_approved_manager_of(organization_id) OR public.is_super_admin());

-- 2. When does a shift end? (00030, plus the cap) -----------------------------
CREATE OR REPLACE FUNCTION public.shift_boundary(p_org uuid, p_user uuid, p_started timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN c.cap IS NULL THEN b.ends
    -- A schedule change never moves an open shift past the end it had. Only
    -- approved extra time or an extra shift can.
    ELSE LEAST(b.ends, GREATEST(c.cap, x.extra, x.extended)) END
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
  CROSS JOIN LATERAL (
    SELECT COALESCE(
      -- The scheduled shift it was started in, or an approved later end.
      GREATEST(w.scheduled, x.extra, x.extended), -- ignores NULLs; NULL when none applies
      -- Started outside all of them (the schedule was turned on or changed since):
      -- the end of the next scheduled one.
      w.next_end) AS ends
  ) b
  CROSS JOIN LATERAL (
    SELECT (SELECT ws.schedule_end_cap FROM public.work_sessions ws
            WHERE ws.user_id = p_user AND ws.organization_id = p_org
              AND ws.status IN ('active', 'paused') AND ws.started_at = p_started) AS cap
  ) c
  WHERE s.organization_id = p_org AND s.enabled
$$;

-- 3. Helpers (not callable by clients) ----------------------------------------

-- The team's saved schedule, in the shape the audit trail and requests keep.
CREATE OR REPLACE FUNCTION public.shift_schedule_json(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('enabled', s.enabled, 'timezone', s.timezone, 'days', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('weekday', d.weekday,
      'start', to_char(d.start_time, 'HH24:MI'), 'end', to_char(d.end_time, 'HH24:MI'))
      ORDER BY d.weekday), '[]'::jsonb)
    FROM public.shift_schedule_days d WHERE d.organization_id = p_org))
  FROM public.shift_schedules s WHERE s.organization_id = p_org
$$;

-- Could the new schedule allow work that the current one does not? Compared on
-- the team's wall clock, weekday by weekday. When in doubt the answer is yes.
CREATE OR REPLACE FUNCTION public.shift_schedule_widens(
  p_org uuid, p_enabled boolean, p_timezone text, p_days jsonb
) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT s.enabled AND (
      NOT p_enabled
      OR s.timezone <> p_timezone
      OR EXISTS (
        SELECT 1
        FROM (SELECT (d ->> 'weekday')::int AS weekday, (d ->> 'start')::time AS start_time,
                     (d ->> 'end')::time AS end_time
              FROM jsonb_array_elements(p_days) d) n
        WHERE NOT EXISTS (
          SELECT 1 FROM public.shift_schedule_days o
          WHERE o.organization_id = p_org AND o.weekday = n.weekday
            AND n.start_time >= o.start_time
            -- (crosses midnight, end time) orders the ends.
            AND (n.end_time <= n.start_time, n.end_time) <= (o.end_time <= o.start_time, o.end_time))))
    FROM public.shift_schedules s WHERE s.organization_id = p_org
  ), false)
$$;

-- The calendar day of the scheduled shift a shift started in, if any.
CREATE OR REPLACE FUNCTION public.shift_covering_date(p_org uuid, p_started timestamptz)
RETURNS date LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (o.starts_at AT TIME ZONE s.timezone)::date
  FROM public.shift_schedules s
  CROSS JOIN LATERAL public.shift_occurrences(p_org, p_started) o
  WHERE s.organization_id = p_org AND o.ends_at > p_started
    AND o.starts_at - public.shift_early_clock_in() <= p_started
  ORDER BY o.ends_at LIMIT 1
$$;

-- Takes the lock of everyone in the team, in the order the clock-out job uses, so
-- nobody clocks in between reading the open shifts and changing the schedule.
CREATE OR REPLACE FUNCTION public.shift_schedule_lock(p_org uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  u record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('shift_schedule:' || p_org::text, 0));
  FOR u IN
    SELECT user_id FROM public.organization_members WHERE organization_id = p_org
    UNION
    SELECT user_id FROM public.work_sessions
    WHERE organization_id = p_org AND status IN ('active', 'paused')
    ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(u.user_id::text, 0));
  END LOOP;
END $$;

-- Writes a schedule. The caller holds shift_schedule_lock and has checked rights.
CREATE OR REPLACE FUNCTION public.shift_schedule_apply(
  p_org uuid, p_enabled boolean, p_timezone text, p_days jsonb, p_actor uuid, p_approved boolean
) RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  v_old jsonb := public.shift_schedule_json(p_org);
  v_open jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', ws.id,
           'ends', public.shift_boundary(p_org, ws.user_id, ws.started_at),
           'day', public.shift_covering_date(p_org, ws.started_at))), '[]'::jsonb)
  INTO v_open FROM public.work_sessions ws
  WHERE ws.organization_id = p_org AND ws.status IN ('active', 'paused');

  INSERT INTO public.shift_schedules (organization_id, enabled, timezone, updated_at, updated_by)
  VALUES (p_org, p_enabled, p_timezone, clock_timestamp(), p_actor)
  ON CONFLICT (organization_id) DO UPDATE
  SET enabled = excluded.enabled, timezone = excluded.timezone,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  DELETE FROM public.shift_schedule_days WHERE organization_id = p_org;
  INSERT INTO public.shift_schedule_days (organization_id, weekday, start_time, end_time)
  SELECT p_org, (d ->> 'weekday')::smallint, (d ->> 'start')::time, (d ->> 'end')::time
  FROM jsonb_array_elements(p_days) d;

  UPDATE public.work_sessions ws
  SET schedule_end_cap = CASE
        WHEN NOT p_enabled THEN NULL
        -- Approved, and still the same day's shift: its new end counts.
        WHEN p_approved AND o.day = public.shift_covering_date(p_org, ws.started_at) THEN NULL
        ELSE COALESCE(o.ends, ws.schedule_end_cap) END
  FROM jsonb_to_recordset(v_open) AS o(id uuid, ends timestamptz, day date)
  WHERE ws.id = o.id AND ws.status IN ('active', 'paused');

  PERFORM public.attendance_log(p_org, p_actor, p_actor, 'schedule_save', NULL, NULL,
    'manager', 'applied', jsonb_build_object('old', v_old, 'new',
      jsonb_build_object('enabled', p_enabled, 'timezone', p_timezone, 'days', p_days)));
END $$;

-- 4. Save: applies what takes time away, holds the rest for approval ----------
CREATE OR REPLACE FUNCTION public.shift_schedule_save(
  p_org uuid, p_enabled boolean, p_timezone text, p_days jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_uid uuid := auth.uid();
  r record;
  v_base timestamptz;
  v_id uuid;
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

  PERFORM public.shift_schedule_lock(p_org);
  -- Shifts already past the old end finish by the old hours.
  PERFORM public.attendance_close_due_shifts(p_org);

  SELECT updated_at INTO v_base FROM public.shift_schedules WHERE organization_id = p_org;
  SELECT * INTO r FROM public.shift_schedule_requests
  WHERE organization_id = p_org AND status = 'pending';

  IF NOT public.shift_schedule_widens(p_org, p_enabled, p_timezone, p_days) THEN
    IF r.id IS NOT NULL THEN
      -- The request was made against hours that are about to be replaced.
      UPDATE public.shift_schedule_requests
      SET status = 'lapsed', decided_at = clock_timestamp() WHERE id = r.id;
      PERFORM public.attendance_log(p_org, r.requested_by, v_uid, 'schedule_change_lapse',
        NULL, NULL, 'manager', 'applied', jsonb_build_object('requestId', r.id));
    END IF;
    PERFORM public.shift_schedule_apply(p_org, p_enabled, p_timezone, p_days, v_uid, false);
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF r.id IS NOT NULL THEN
    IF r.base_updated_at = v_base AND public.attendance_is_manager_of(r.requested_by, p_org) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'request_pending');
    END IF;
    UPDATE public.shift_schedule_requests
    SET status = 'lapsed', decided_at = clock_timestamp() WHERE id = r.id;
    PERFORM public.attendance_log(p_org, r.requested_by, v_uid, 'schedule_change_lapse',
      NULL, NULL, 'manager', 'applied', jsonb_build_object('requestId', r.id));
  END IF;

  INSERT INTO public.shift_schedule_requests
    (organization_id, requested_by, enabled, timezone, days, previous, base_updated_at)
  VALUES (p_org, v_uid, p_enabled, p_timezone, p_days, public.shift_schedule_json(p_org), v_base)
  RETURNING id INTO v_id;
  PERFORM public.attendance_log(p_org, v_uid, v_uid, 'schedule_change_request', NULL, NULL,
    'manager', 'applied', jsonb_build_object('requestId', v_id,
      'old', public.shift_schedule_json(p_org), 'new',
      jsonb_build_object('enabled', p_enabled, 'timezone', p_timezone, 'days', p_days)));
  RETURN jsonb_build_object('ok', true, 'pending', true, 'requestId', v_id);
END $$;

-- 5. Decide a request. p_decision: approved, rejected or cancelled ------------
CREATE OR REPLACE FUNCTION public.shift_schedule_decide(p_request uuid, p_decision text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_uid uuid := auth.uid();
  r record;
  v_admin boolean;
  v_code text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'invalid argument' USING ERRCODE = '22023';
  END IF;
  v_admin := COALESCE(public.is_super_admin(), false);
  SELECT * INTO r FROM public.shift_schedule_requests WHERE id = p_request;
  -- Same answer for "missing" and "not yours".
  IF NOT FOUND OR NOT (v_admin OR public.attendance_is_manager_of(v_uid, r.organization_id)) THEN
    PERFORM public.attendance_log(NULL, v_uid, v_uid, 'schedule_change_decide', NULL, NULL,
      'manager', 'rejected', jsonb_build_object('code', 'forbidden', 'claimed_request_id', p_request));
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  PERFORM public.shift_schedule_lock(r.organization_id);
  SELECT * INTO r FROM public.shift_schedule_requests WHERE id = p_request;
  v_code := CASE
    WHEN r.status <> 'pending' THEN 'request_closed'
    -- Nobody decides their own request; only they can withdraw it.
    WHEN p_decision <> 'cancelled' AND r.requested_by = v_uid THEN 'own_request'
    WHEN p_decision = 'cancelled' AND r.requested_by <> v_uid THEN 'forbidden'
  END;
  IF v_code IS NOT NULL THEN
    PERFORM public.attendance_log(r.organization_id, r.requested_by, v_uid, 'schedule_change_decide',
      NULL, NULL, 'manager', 'rejected', jsonb_build_object('code', v_code, 'requestId', r.id));
    RETURN jsonb_build_object('ok', false, 'code', v_code);
  END IF;

  IF p_decision = 'approved' THEN
    PERFORM public.attendance_close_due_shifts(r.organization_id);
    IF r.base_updated_at IS DISTINCT FROM
         (SELECT updated_at FROM public.shift_schedules WHERE organization_id = r.organization_id)
       OR NOT public.attendance_is_manager_of(r.requested_by, r.organization_id) THEN
      UPDATE public.shift_schedule_requests
      SET status = 'lapsed', decided_at = clock_timestamp() WHERE id = r.id;
      PERFORM public.attendance_log(r.organization_id, r.requested_by, v_uid, 'schedule_change_lapse',
        NULL, NULL, 'manager', 'applied', jsonb_build_object('requestId', r.id));
      RETURN jsonb_build_object('ok', false, 'code', 'request_stale');
    END IF;
    PERFORM public.shift_schedule_apply(r.organization_id, r.enabled, r.timezone, r.days, v_uid, true);
  END IF;

  UPDATE public.shift_schedule_requests
  SET status = p_decision, decided_by = v_uid, decided_at = clock_timestamp() WHERE id = r.id;
  PERFORM public.attendance_log(r.organization_id, r.requested_by, v_uid,
    CASE p_decision WHEN 'approved' THEN 'schedule_change_approve'
      WHEN 'rejected' THEN 'schedule_change_reject' ELSE 'schedule_change_cancel' END,
    NULL, NULL, 'manager', 'applied',
    jsonb_build_object('requestId', r.id, 'bySuperAdmin', v_admin));
  RETURN jsonb_build_object('ok', true, 'outcome', 'applied');
END $$;

REVOKE ALL ON FUNCTION
  public.shift_schedule_json(uuid),
  public.shift_schedule_widens(uuid, boolean, text, jsonb),
  public.shift_covering_date(uuid, timestamptz),
  public.shift_schedule_lock(uuid),
  public.shift_schedule_apply(uuid, boolean, text, jsonb, uuid, boolean),
  public.shift_schedule_decide(uuid, text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.shift_schedule_decide(uuid, text) TO authenticated;
-- shift_boundary and shift_schedule_save keep the grants they had.
