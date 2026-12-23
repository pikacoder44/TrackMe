-- 00028_team_management.sql
-- Manager tools on top of the attendance system: close a forgotten shift,
-- remove a member, worked hours per day, attendance exceptions, app usage totals.
-- Additive: no existing row is changed. Needs 00027.
-- Every function takes the manager from auth.uid(), checks they are an approved
-- manager of that team, and answers "forbidden" (or nothing) otherwise.
-- Undo with supabase/rollbacks/00028_team_management.down.sql.

DO $$
BEGIN
  IF to_regprocedure('public.attendance_close_session(uuid,timestamptz,uuid,text,text,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Apply 00027 first.';
  END IF;
END $$;

-- 1. Close a member's open shift ----------------------------------------------
-- p_ended_at: when the member really stopped (NULL = now). It is never later than
-- now or than the scheduled end; working longer needs an approved extension.
CREATE OR REPLACE FUNCTION public.attendance_manager_close(
  p_session uuid, p_ended_at timestamptz, p_reason text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  s record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_end timestamptz;
  v_code text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF length(COALESCE(v_reason, '')) > 1000 THEN
    RAISE EXCEPTION 'invalid argument' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.work_sessions WHERE id = p_session;
  IF NOT FOUND OR NOT public.attendance_is_manager_of(v_uid, s.organization_id) THEN
    PERFORM public.attendance_log(NULL, v_uid, v_uid, 'manager_clock_out', NULL, NULL, 'manager',
      'rejected', jsonb_build_object('code', 'forbidden', 'claimed_session_id', p_session));
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(s.user_id::text, 0));
  SELECT * INTO s FROM public.work_sessions WHERE id = p_session;
  v_end := COALESCE(p_ended_at, clock_timestamp());
  v_code := CASE
    WHEN s.user_id = v_uid THEN 'own_entry'
    WHEN v_reason IS NULL OR length(v_reason) < 5 THEN 'reason_required'
    WHEN s.status::text = 'completed' THEN 'no_open_session'
    WHEN v_end < s.started_at OR v_end > clock_timestamp() THEN 'invalid_time'
  END;
  IF v_code IS NOT NULL THEN
    PERFORM public.attendance_log(s.organization_id, s.user_id, v_uid, 'manager_clock_out',
      s.id, NULL, 'manager', 'rejected', jsonb_build_object('code', v_code));
    RETURN jsonb_build_object('ok', false, 'code', v_code);
  END IF;
  PERFORM public.attendance_close_session(s.id,
    LEAST(v_end, public.shift_boundary(s.organization_id, s.user_id, s.started_at)),
    v_uid, 'manager', 'manager_clock_out', 'manager', jsonb_build_object('reason', v_reason));
  RETURN jsonb_build_object('ok', true, 'outcome', 'applied');
END $$;

-- 2. Remove a member from one team --------------------------------------------
-- Only the membership row goes. The account, other teams, shifts, time entries,
-- activity and audit rows all stay. An open shift in this team is ended first.
CREATE OR REPLACE FUNCTION public.manager_remove_member(
  p_org uuid, p_user uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_session uuid;
  v_started timestamptz;
  v_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF length(COALESCE(v_reason, '')) > 1000 THEN
    RAISE EXCEPTION 'invalid argument' USING ERRCODE = '22023';
  END IF;
  IF NOT public.attendance_is_manager_of(v_uid, p_org) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  -- Employees only: managers are assigned and removed by a super admin.
  IF NOT EXISTS (SELECT 1 FROM public.organization_members
                 WHERE organization_id = p_org AND user_id = p_user AND role::text = 'member') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 5 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'reason_required');
  END IF;

  SELECT id, started_at INTO v_session, v_started FROM public.work_sessions
  WHERE user_id = p_user AND organization_id = p_org AND status IN ('active', 'paused');
  IF v_session IS NOT NULL THEN
    PERFORM public.attendance_close_session(v_session,
      LEAST(clock_timestamp(), public.shift_boundary(p_org, p_user, v_started)),
      v_uid, 'manager', 'manager_clock_out', 'manager',
      jsonb_build_object('reason', v_reason, 'memberRemoved', true));
  END IF;
  UPDATE public.shift_extensions SET revoked_at = clock_timestamp(), revoked_by = v_uid
  WHERE organization_id = p_org AND user_id = p_user
    AND revoked_at IS NULL AND ends_at > clock_timestamp();

  SELECT COALESCE(NULLIF(btrim(full_name), ''), split_part(email, '@', 1)) INTO v_name
  FROM public.profiles WHERE id = p_user;
  DELETE FROM public.organization_members
  WHERE organization_id = p_org AND user_id = p_user AND role::text = 'member';
  -- The name is kept so that old hours in reports still say whose they are.
  PERFORM public.attendance_log(p_org, p_user, v_uid, 'member_removed', v_session, NULL,
    'manager', 'applied', jsonb_build_object('reason', v_reason, 'name', v_name));
  RETURN jsonb_build_object('ok', true, 'closedShift', v_session IS NOT NULL);
END $$;

-- 3. Worked hours --------------------------------------------------------------
-- One definition for Overview and Reports: worked time without breaks, on the
-- team's local calendar day (a shift over midnight is split). Which hours count:
--   automatic: yes, unless declined        manual: only once approved
-- (src/lib/work-hours.ts has the same rule for single entries.) A manager's
-- correction replaces the measured time. Shifts still open count up to now.
CREATE OR REPLACE FUNCTION public.team_timezone(p_org uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE((SELECT timezone FROM public.shift_schedules WHERE organization_id = p_org), 'UTC')
$$;

-- Worked seconds of one shift between two moments.
CREATE OR REPLACE FUNCTION public.attendance_worked_seconds(
  p_session uuid, p_from timestamptz, p_to timestamptz
) RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_to <= p_from THEN 0 ELSE GREATEST(0,
    floor(extract(epoch FROM (p_to - p_from)))::integer
    - (public.attendance_break_seconds(p_session, p_to)
       - public.attendance_break_seconds(p_session, p_from))) END
$$;

CREATE OR REPLACE FUNCTION public.attendance_daily_hours(
  p_org uuid, p_from date, p_to date, p_now timestamptz
) RETURNS TABLE (day date, user_id uuid, seconds bigint)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH tz AS (SELECT public.team_timezone(p_org) AS name),
  days AS (
    SELECT d::date AS day,
           d::date::timestamp AT TIME ZONE tz.name AS starts,
           (d::date + 1)::timestamp AT TIME ZONE tz.name AS ends
    FROM tz, generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
  ),
  shifts AS (
    SELECT s.id, s.user_id, s.started_at, COALESCE(s.ended_at, p_now) AS ended,
           te.duration_seconds AS counted, te.approval_status::text AS decision
    FROM public.work_sessions s
    LEFT JOIN public.time_entries te ON te.session_id = s.id
    WHERE s.organization_id = p_org
      AND (s.ended_at IS NOT NULL OR s.status IN ('active', 'paused'))
      AND s.started_at < (SELECT max(ends) FROM days)
      AND COALESCE(s.ended_at, p_now) >= (SELECT min(starts) FROM days)
  ),
  parts AS (
    SELECT d.day, s.user_id,
      CASE
        WHEN s.started_at >= d.starts AND s.ended <= d.ends THEN
          COALESCE(s.counted, public.attendance_worked_seconds(s.id, s.started_at, s.ended))
        WHEN s.counted IS NULL THEN
          public.attendance_worked_seconds(s.id, GREATEST(s.started_at, d.starts), LEAST(s.ended, d.ends))
        -- Over midnight: share the recorded time by what was worked on each day.
        ELSE round(s.counted::numeric
          * public.attendance_worked_seconds(s.id, GREATEST(s.started_at, d.starts), LEAST(s.ended, d.ends))
          / GREATEST(1, public.attendance_worked_seconds(s.id, s.started_at, s.ended)))
      END AS seconds
    FROM shifts s
    JOIN days d ON s.started_at < d.ends AND (s.ended > d.starts OR s.started_at >= d.starts)
    WHERE s.decision IS DISTINCT FROM 'rejected'
    UNION ALL
    -- Time that has no shift behind it: manual entries (and old imports).
    SELECT d.day, te.user_id, te.duration_seconds
    FROM public.time_entries te
    JOIN days d ON te.started_at >= d.starts AND te.started_at < d.ends
    WHERE te.organization_id = p_org AND te.session_id IS NULL
      AND CASE te.entry_type::text
            WHEN 'manual' THEN te.approval_status::text = 'approved'
            WHEN 'automatic' THEN te.approval_status::text <> 'rejected'
            ELSE false END
  )
  SELECT parts.day, parts.user_id, sum(GREATEST(0, parts.seconds))::bigint
  FROM parts GROUP BY 1, 2
$$;

CREATE OR REPLACE FUNCTION public.team_daily_hours(p_org uuid, p_from date, p_to date)
RETURNS TABLE (day date, user_id uuid, seconds bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT h.day, h.user_id, h.seconds
  FROM public.attendance_daily_hours(p_org, p_from, p_to, clock_timestamp()) h
  WHERE public.attendance_is_manager_of(auth.uid(), p_org)
    AND p_to - p_from BETWEEN 0 AND 366
$$;

-- Today, on the team's own calendar.
CREATE OR REPLACE FUNCTION public.team_hours_today(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('timezone', t.name, 'day', t.day, 'seconds',
    (SELECT COALESCE(sum(h.seconds), 0)
     FROM public.attendance_daily_hours(p_org, t.day, t.day, clock_timestamp()) h))
  FROM (SELECT z AS name, (clock_timestamp() AT TIME ZONE z)::date AS day
        FROM public.team_timezone(p_org) z) t
  WHERE public.attendance_is_manager_of(auth.uid(), p_org)
$$;

-- 4. Exceptions a manager should look at ----------------------------------------
-- Read only: nothing is corrected here.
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

-- 5. App usage totals ------------------------------------------------------------
-- Counts per app, so a report never loads single activity rows. App names only.
CREATE OR REPLACE FUNCTION public.team_app_usage(
  p_org uuid, p_from date, p_to date, p_user uuid DEFAULT NULL
) RETURNS TABLE (app_name text, event_type text, ticks bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(NULLIF(btrim(e.app_name), ''), 'Web Browser'), e.event_type, count(*)
  FROM public.activity_events e
  WHERE public.attendance_is_manager_of(auth.uid(), p_org)
    AND p_to - p_from BETWEEN 0 AND 366
    AND e.organization_id = p_org
    AND e.recorded_at >= p_from::timestamp AT TIME ZONE public.team_timezone(p_org)
    AND e.recorded_at < (p_to + 1)::timestamp AT TIME ZONE public.team_timezone(p_org)
    AND e.event_type IN ('active_tick', 'idle_tick')
    AND (p_user IS NULL OR e.user_id = p_user)
  GROUP BY 1, 2
$$;

-- 6. Finished and open shifts of one member, for their page ------------------------
CREATE OR REPLACE FUNCTION public.member_work_records(
  p_org uuid, p_user uuid, p_from date, p_to date
) RETURNS TABLE (session_id uuid, time_entry_id uuid, entry_type text, session_status text,
                 started_at timestamptz, ended_at timestamptz, worked_seconds integer,
                 break_seconds integer, approval_status text, flag_reason text,
                 end_reason text, description text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id, te.id, COALESCE(te.entry_type::text, 'automatic'), s.status::text,
         COALESCE(s.started_at, te.started_at),
         CASE WHEN s.id IS NULL THEN te.ended_at ELSE s.ended_at END,
         COALESCE(te.duration_seconds,
                  public.attendance_worked_seconds(s.id, s.started_at, COALESCE(s.ended_at, clock_timestamp()))),
         CASE WHEN s.id IS NULL THEN 0
              ELSE public.attendance_break_seconds(s.id, COALESCE(s.ended_at, clock_timestamp())) END,
         te.approval_status::text, te.flag_reason, s.end_reason,
         COALESCE(te.description, s.notes)
  FROM (SELECT * FROM public.work_sessions ws
        WHERE ws.organization_id = p_org AND ws.user_id = p_user) s
  FULL JOIN (SELECT * FROM public.time_entries t
             WHERE t.organization_id = p_org AND t.user_id = p_user
               AND t.entry_type::text <> 'break') te ON te.session_id = s.id
  WHERE public.attendance_is_manager_of(auth.uid(), p_org)
    AND COALESCE(s.started_at, te.started_at) >= p_from::timestamp AT TIME ZONE public.team_timezone(p_org)
    AND COALESCE(s.started_at, te.started_at) < (p_to + 1)::timestamp AT TIME ZONE public.team_timezone(p_org)
  ORDER BY 5 DESC
  LIMIT 500
$$;

REVOKE ALL ON FUNCTION
  public.attendance_manager_close(uuid, timestamptz, text),
  public.manager_remove_member(uuid, uuid, text),
  public.team_timezone(uuid),
  public.attendance_worked_seconds(uuid, timestamptz, timestamptz),
  public.attendance_daily_hours(uuid, date, date, timestamptz),
  public.team_daily_hours(uuid, date, date),
  public.team_hours_today(uuid),
  public.attendance_exceptions(uuid),
  public.team_app_usage(uuid, date, date, uuid),
  public.member_work_records(uuid, uuid, date, date)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.attendance_manager_close(uuid, timestamptz, text),
  public.manager_remove_member(uuid, uuid, text),
  public.team_daily_hours(uuid, date, date),
  public.team_hours_today(uuid),
  public.attendance_exceptions(uuid),
  public.team_app_usage(uuid, date, date, uuid),
  public.member_work_records(uuid, uuid, date, date)
TO authenticated;
