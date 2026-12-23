-- 00027_shift_schedules.sql
-- Team shift schedules, automatic clock-out at the scheduled end, and
-- manager-approved extensions. Additive: existing rows are never changed, and
-- a team without an enabled schedule behaves exactly as before.
-- Needs 00020-00024. Apply before the app that uses it is deployed.
-- Undo with supabase/rollbacks/00027_shift_schedules.down.sql.
--
-- How a shift ends
--  * shift_boundary() is the one place that decides when a member's open shift
--    must end: the scheduled end of the shift they are in, or a later end a
--    manager approved. A shift started outside every scheduled one (a day off)
--    ends with the next scheduled shift, so none stays open for ever. It is NULL
--    only when the team has no enabled schedule.
--  * attendance_close_due_shifts() closes every open shift past its boundary.
--    00029 runs it every minute with pg_cron.
--  * The same check runs first on every attendance command and state read of the
--    member, so a missed scheduled run cannot be used to work on.
--  * However late the check runs, the shift is recorded as ending at the
--    boundary, never at the time of the check.

-- Running this again after 00032 would silently drop its approval rule.
DO $$
BEGIN
  IF to_regprocedure('public.shift_schedule_decide(uuid,text)') IS NOT NULL THEN
    RAISE EXCEPTION '00032 is applied. Run its rollback before this file.';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.attendance_command(text,uuid,uuid,uuid,text,uuid,text)') IS NULL
     OR to_regprocedure('public.is_approved_manager_of(uuid)') IS NULL
     OR to_regprocedure('public.is_approved_org_member(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Apply 00017, 00020 and 00024 first.';
  END IF;
END $$;

-- 1. Tables ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shift_schedules (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  timezone text NOT NULL,                     -- IANA name, checked on save
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

-- One shift per weekday (0 = Sunday). An end at or before the start is on the
-- next day (overnight shift).
CREATE TABLE IF NOT EXISTS public.shift_schedule_days (
  organization_id uuid NOT NULL REFERENCES public.shift_schedules(organization_id) ON DELETE CASCADE,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time NOT NULL,
  end_time time NOT NULL,
  PRIMARY KEY (organization_id, weekday),
  CONSTRAINT shift_schedule_days_not_empty CHECK (start_time <> end_time)
);

CREATE TABLE IF NOT EXISTS public.shift_extensions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  ends_at timestamptz NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 1000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid,
  CHECK (ends_at > created_at)
);
CREATE INDEX IF NOT EXISTS shift_extensions_user_idx
  ON public.shift_extensions (user_id, organization_id, ends_at DESC);

-- Heartbeat of the scheduled job, so the app can say if it is not running.
CREATE TABLE IF NOT EXISTS public.shift_scheduler_status (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  last_run_at timestamptz NOT NULL
);

-- Who ended a shift when it was not the member: 'schedule' or 'manager'.
ALTER TABLE public.work_sessions ADD COLUMN IF NOT EXISTS end_reason text;

-- Break lookups are by session; without this they scan every activity tick.
CREATE INDEX IF NOT EXISTS activity_events_session_breaks_idx
  ON public.activity_events (session_id, recorded_at)
  WHERE event_type IN ('break_start', 'break_end');

ALTER TABLE public.shift_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_schedule_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_extensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_scheduler_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_schedules, public.shift_schedule_days,
  public.shift_extensions, public.shift_scheduler_status FROM PUBLIC, anon, authenticated;
-- Read only. Every write goes through the functions below.
GRANT SELECT ON public.shift_schedules, public.shift_schedule_days,
  public.shift_extensions, public.shift_scheduler_status TO authenticated;

DROP POLICY IF EXISTS "Approved team members read their schedule" ON public.shift_schedules;
CREATE POLICY "Approved team members read their schedule"
ON public.shift_schedules FOR SELECT TO authenticated
USING (public.is_approved_org_member(organization_id));

DROP POLICY IF EXISTS "Approved team members read their schedule days" ON public.shift_schedule_days;
CREATE POLICY "Approved team members read their schedule days"
ON public.shift_schedule_days FOR SELECT TO authenticated
USING (public.is_approved_org_member(organization_id));

DROP POLICY IF EXISTS "Members read own extensions, managers their team's" ON public.shift_extensions;
CREATE POLICY "Members read own extensions, managers their team's"
ON public.shift_extensions FOR SELECT TO authenticated
USING (
  public.is_approved_manager_of(organization_id)
  OR (user_id = auth.uid() AND public.is_approved_org_member(organization_id))
);

DROP POLICY IF EXISTS "Signed-in users read the scheduler heartbeat" ON public.shift_scheduler_status;
CREATE POLICY "Signed-in users read the scheduler heartbeat"
ON public.shift_scheduler_status FOR SELECT TO authenticated USING (true);

-- 2. When does a shift end? --------------------------------------------------

-- How early a member may clock in before the scheduled start.
CREATE OR REPLACE FUNCTION public.shift_early_clock_in()
RETURNS interval LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT interval '2 hours' $$;

-- Real start and end of the scheduled shifts around a moment: yesterday's (it
-- may run past midnight), today's and those of the next seven days (so there is
-- always a next one, also with one working day a week), in the team's timezone.
-- AT TIME ZONE applies that date's offset, so clock changes are handled here.
CREATE OR REPLACE FUNCTION public.shift_occurrences(p_org uuid, p_at timestamptz)
RETURNS TABLE (day_offset integer, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT k,
         (l.d + sd.start_time) AT TIME ZONE s.timezone,
         (l.d + CASE WHEN sd.end_time <= sd.start_time THEN 1 ELSE 0 END + sd.end_time)
           AT TIME ZONE s.timezone
  FROM public.shift_schedules s
  CROSS JOIN generate_series(-1, 7) AS k
  CROSS JOIN LATERAL (SELECT (p_at AT TIME ZONE s.timezone)::date + k AS d) l
  JOIN public.shift_schedule_days sd
    ON sd.organization_id = s.organization_id
   AND sd.weekday = extract(dow FROM l.d)::integer
  WHERE s.organization_id = p_org AND s.enabled
$$;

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

-- May this member start a shift now? Yes without a schedule, during a scheduled
-- shift (or shortly before it), with an approved extension, and on a day that has
-- no scheduled shift at all (managers see that one as an exception). Otherwise a
-- member could clock in again right after their shift ended.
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

-- 3. Ending a shift for someone ----------------------------------------------

-- The audit trail's actor for things the system did on its own.
CREATE OR REPLACE FUNCTION public.attendance_system_actor()
RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT '00000000-0000-0000-0000-000000000000'::uuid
$$;

-- Ends an open shift at p_end and writes its one time entry. The caller must hold
-- the member's advisory lock. Returns NULL when the shift is not open any more,
-- so repeating it can never close or pay a shift twice.
CREATE OR REPLACE FUNCTION public.attendance_close_session(
  p_session uuid, p_end timestamptz, p_actor uuid, p_source text,
  p_operation text, p_end_reason text, p_detail jsonb
) RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  s record;
  v_end timestamptz;
  v_break integer;
  v_duration integer;
  v_flag text;
  v_entry uuid;
BEGIN
  SELECT * INTO s FROM public.work_sessions
  WHERE id = p_session AND status IN ('active', 'paused') FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_end := GREATEST(s.started_at, LEAST(p_end, clock_timestamp()));

  IF s.status = 'paused' THEN
    -- Close the open break with the shift. It never ends before it started.
    INSERT INTO public.activity_events
      (organization_id, session_id, user_id, event_type, payload, recorded_at)
    SELECT s.organization_id, s.id, s.user_id, 'break_end',
           jsonb_build_object('source', p_source, 'reason', p_operation),
           GREATEST(v_end, (SELECT max(recorded_at) FROM public.activity_events
                            WHERE session_id = s.id AND event_type = 'break_start'));
  END IF;
  v_break := public.attendance_break_seconds(s.id, v_end);
  v_duration := GREATEST(0, floor(extract(epoch FROM (v_end - s.started_at)))::integer - v_break);
  -- As in a normal clock-out. A manager who chose the end has already looked at it.
  v_flag := CASE WHEN p_source = 'system' AND v_end - s.started_at
                      > make_interval(hours => public.attendance_stale_hours())
                 THEN 'long_shift' END;

  INSERT INTO public.time_entries
    (organization_id, session_id, user_id, project_id, entry_type,
     approval_status, started_at, ended_at, duration_seconds, description, flag_reason)
  VALUES (s.organization_id, s.id, s.user_id, s.project_id, 'automatic',
          'pending', s.started_at, v_end, v_duration, s.notes, v_flag)
  ON CONFLICT (session_id) WHERE session_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_entry;

  UPDATE public.work_sessions
  SET status = 'completed', ended_at = v_end, end_reason = p_end_reason,
      updated_at = clock_timestamp()
  WHERE id = s.id;

  PERFORM public.attendance_log(s.organization_id, s.user_id, p_actor, p_operation,
    s.id, v_entry, p_source, 'applied',
    COALESCE(p_detail, '{}'::jsonb) || jsonb_build_object(
      'sessionId', s.id, 'timeEntryId', v_entry, 'durationSeconds', v_duration,
      'breakSeconds', v_break, 'endedAt', v_end));
  RETURN s.id;
END $$;

-- Ends this member's shift if it is past its boundary. Safe to repeat.
CREATE OR REPLACE FUNCTION public.attendance_close_user_if_due(p_user uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  s record;
  v_boundary timestamptz;
BEGIN
  -- The same lock every attendance command takes.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  SELECT * INTO s FROM public.work_sessions
  WHERE user_id = p_user AND status IN ('active', 'paused');
  IF NOT FOUND THEN RETURN false; END IF;
  v_boundary := public.shift_boundary(s.organization_id, s.user_id, s.started_at);
  IF v_boundary IS NULL OR v_boundary > clock_timestamp() THEN RETURN false; END IF;
  RETURN public.attendance_close_session(s.id, v_boundary, public.attendance_system_actor(),
    'system', 'scheduled_clock_out', 'schedule',
    jsonb_build_object('scheduledEnd', v_boundary)) IS NOT NULL;
END $$;

-- Ends every shift past its boundary, for one team or for all. Called by the
-- scheduled job, never by clients. One member's failure is recorded and does not
-- stop the others; the next run tries again. That includes a team whose schedule
-- cannot be read and a member whose lock is held for longer than lock_timeout.
CREATE OR REPLACE FUNCTION public.attendance_close_due_shifts(p_org uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  s record;
  v_closed integer := 0;
  v_failed integer := 0;
BEGIN
  IF p_org IS NULL THEN
    -- A slow run must not overlap the next one.
    IF NOT pg_try_advisory_xact_lock(hashtextextended('attendance_close_due_shifts', 0)) THEN
      RETURN jsonb_build_object('closed', 0, 'failed', 0, 'skipped', true);
    END IF;
    INSERT INTO public.shift_scheduler_status (id, last_run_at) VALUES (true, clock_timestamp())
    ON CONFLICT (id) DO UPDATE SET last_run_at = excluded.last_run_at;
  END IF;

  FOR s IN
    SELECT ws.id, ws.user_id, ws.organization_id, ws.started_at
    FROM public.work_sessions ws
    JOIN public.shift_schedules sc ON sc.organization_id = ws.organization_id AND sc.enabled
    WHERE ws.status IN ('active', 'paused')
      AND (p_org IS NULL OR ws.organization_id = p_org)
    ORDER BY ws.user_id -- one lock order everywhere, so two runs cannot deadlock
  LOOP
    BEGIN
      -- Checked in here, not in the query above, so an error stays with one member.
      IF public.shift_boundary(s.organization_id, s.user_id, s.started_at) <= clock_timestamp()
         AND public.attendance_close_user_if_due(s.user_id) THEN
        v_closed := v_closed + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      -- At most one record per shift and hour; the job runs every minute.
      IF NOT EXISTS (
        SELECT 1 FROM public.attendance_audit a
        WHERE a.user_id = s.user_id AND a.session_id = s.id
          AND a.operation = 'scheduled_clock_out' AND a.outcome = 'rejected'
          AND a.created_at > clock_timestamp() - interval '1 hour') THEN
        PERFORM public.attendance_log(s.organization_id, s.user_id,
          public.attendance_system_actor(), 'scheduled_clock_out', s.id, NULL,
          'system', 'rejected', jsonb_build_object('code', 'close_failed', 'sqlstate', SQLSTATE));
      END IF;
    END;
  END LOOP;
  RETURN jsonb_build_object('closed', v_closed, 'failed', v_failed);
END $$;

-- 4. Canonical state: add when the shift ends, and a shift the schedule ended -
CREATE OR REPLACE FUNCTION public.attendance_state(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  s record;
  v_ends timestamptz;
BEGIN
  SELECT * INTO s FROM public.work_sessions
  WHERE user_id = p_user AND status IN ('active', 'paused');
  IF NOT FOUND THEN
    SELECT * INTO s FROM public.work_sessions
    WHERE user_id = p_user ORDER BY started_at DESC LIMIT 1;
    RETURN jsonb_build_object(
      'state', 'clocked_out', 'session', NULL,
      -- Lets every client tell the member once, using the session id.
      'autoClosed', CASE WHEN s.end_reason = 'schedule'
                          AND s.ended_at > clock_timestamp() - interval '12 hours'
        THEN jsonb_build_object('sessionId', s.id, 'endedAt', s.ended_at) END,
      'revision', public.attendance_revision(p_user), 'asOf', clock_timestamp());
  END IF;
  v_ends := public.shift_boundary(s.organization_id, s.user_id, s.started_at);
  RETURN jsonb_build_object(
    'state', CASE WHEN s.status = 'paused' THEN 'on_break' ELSE 'clocked_in' END,
    'session', jsonb_build_object(
      'sessionId', s.id,
      'organizationId', s.organization_id,
      'status', s.status,
      'startedAt', s.started_at,
      'endsAt', v_ends,
      'breakSeconds', public.attendance_break_seconds(s.id, clock_timestamp()),
      -- Only a guess about forgotten shifts, so not when it ends within a normal shift.
      'stale', clock_timestamp() - s.started_at
                 > make_interval(hours => public.attendance_stale_hours())
               AND (v_ends IS NULL OR v_ends - s.started_at
                 > make_interval(hours => public.attendance_stale_hours()))
    ),
    'revision', public.attendance_revision(p_user),
    'asOf', clock_timestamp()
  );
END $$;

CREATE OR REPLACE FUNCTION public.attendance_current(p_organization_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.attendance_can_track(v_uid, p_organization_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  -- Checked without the lock first: this is polled, and almost never due.
  IF EXISTS (
    SELECT 1 FROM public.work_sessions ws
    WHERE ws.user_id = v_uid AND ws.status IN ('active', 'paused')
      AND public.shift_boundary(ws.organization_id, ws.user_id, ws.started_at) <= clock_timestamp()
  ) THEN
    PERFORM public.attendance_close_user_if_due(v_uid);
  END IF;
  RETURN jsonb_build_object('ok', true, 'attendance', public.attendance_state(v_uid));
END $$;

-- 5. Attendance commands follow the schedule ----------------------------------
-- The command from 00020 keeps every transition rule and becomes internal. The
-- public function has the same signature and adds the two schedule rules.
DO $$
BEGIN
  IF to_regprocedure('public.attendance_command_core(text,uuid,uuid,uuid,text,uuid,text)') IS NULL THEN
    ALTER FUNCTION public.attendance_command(text, uuid, uuid, uuid, text, uuid, text)
      RENAME TO attendance_command_core;
  END IF;
END $$;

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

-- 6. Manager actions -----------------------------------------------------------

-- Saves a team's whole schedule. p_days: [{"weekday":1,"start":"09:00","end":"17:00"}]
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

-- Lets one member work past the scheduled end, until a set time.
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

-- 7. Execute permissions -------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.shift_early_clock_in(),
  public.shift_occurrences(uuid, timestamptz),
  public.shift_boundary(uuid, uuid, timestamptz),
  public.shift_allows_clock_in(uuid, uuid, timestamptz),
  public.attendance_system_actor(),
  public.attendance_close_session(uuid, timestamptz, uuid, text, text, text, jsonb),
  public.attendance_close_user_if_due(uuid),
  public.attendance_close_due_shifts(uuid),
  public.attendance_command_core(text, uuid, uuid, uuid, text, uuid, text),
  public.attendance_command(text, uuid, uuid, uuid, text, uuid, text),
  public.shift_schedule_save(uuid, boolean, text, jsonb),
  public.shift_extension_grant(uuid, uuid, timestamptz, text),
  public.shift_extension_cancel(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.attendance_command(text, uuid, uuid, uuid, text, uuid, text),
  public.shift_schedule_save(uuid, boolean, text, jsonb),
  public.shift_extension_grant(uuid, uuid, timestamptz, text),
  public.shift_extension_cancel(uuid)
TO authenticated;
-- For an operator or an external scheduler. Never for signed-in users.
GRANT EXECUTE ON FUNCTION public.attendance_close_due_shifts(uuid) TO service_role;
