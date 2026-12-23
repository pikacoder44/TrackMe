-- Undo 00027. Run the 00029 and 00028 rollbacks first.
-- Restores the attendance functions of 00020 word for word. The schedule and
-- extension tables, the end_reason column and all audit rows are kept: dropping
-- them would delete history. Without the functions they have no effect.
DO $$
BEGIN
  IF to_regprocedure('public.manager_remove_member(uuid,uuid,text)') IS NOT NULL
     OR to_regprocedure('public.shift_extra_approve(uuid,uuid,timestamptz,timestamptz,text)') IS NOT NULL
     OR to_regprocedure('public.shift_schedule_decide(uuid,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Run the rollbacks of 00033 to 00028 first.';
  END IF;
  -- The job of 00029 would fail every minute without these functions.
  IF to_regclass('cron.job') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'trackme-close-due-shifts') THEN
      RAISE EXCEPTION 'Run the 00029 rollback first.';
    END IF;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.shift_extension_cancel(uuid);
DROP FUNCTION IF EXISTS public.shift_extension_grant(uuid, uuid, timestamptz, text);
DROP FUNCTION IF EXISTS public.shift_schedule_save(uuid, boolean, text, jsonb);

DO $$
BEGIN
  IF to_regprocedure('public.attendance_command_core(text,uuid,uuid,uuid,text,uuid,text)') IS NOT NULL THEN
    DROP FUNCTION public.attendance_command(text, uuid, uuid, uuid, text, uuid, text);
    ALTER FUNCTION public.attendance_command_core(text, uuid, uuid, uuid, text, uuid, text)
      RENAME TO attendance_command;
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.attendance_command(text, uuid, uuid, uuid, text, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.attendance_state(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  s record;
BEGIN
  SELECT * INTO s FROM public.work_sessions
  WHERE user_id = p_user AND status IN ('active', 'paused');
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'state', 'clocked_out', 'session', NULL,
      'revision', public.attendance_revision(p_user), 'asOf', clock_timestamp());
  END IF;
  RETURN jsonb_build_object(
    'state', CASE WHEN s.status = 'paused' THEN 'on_break' ELSE 'clocked_in' END,
    'session', jsonb_build_object(
      'sessionId', s.id,
      'organizationId', s.organization_id,
      'status', s.status,
      'startedAt', s.started_at,
      'breakSeconds', public.attendance_break_seconds(s.id, clock_timestamp()),
      'stale', clock_timestamp() - s.started_at
               > make_interval(hours => public.attendance_stale_hours())
    ),
    'revision', public.attendance_revision(p_user),
    'asOf', clock_timestamp()
  );
END $$;

CREATE OR REPLACE FUNCTION public.attendance_current(p_organization_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.attendance_can_track(v_uid, p_organization_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  RETURN jsonb_build_object('ok', true, 'attendance', public.attendance_state(v_uid));
END $$;

DROP FUNCTION IF EXISTS public.attendance_close_due_shifts(uuid);
DROP FUNCTION IF EXISTS public.attendance_close_user_if_due(uuid);
DROP FUNCTION IF EXISTS public.attendance_close_session(uuid, timestamptz, uuid, text, text, text, jsonb);
DROP FUNCTION IF EXISTS public.attendance_system_actor();
DROP FUNCTION IF EXISTS public.shift_allows_clock_in(uuid, uuid, timestamptz);
DROP FUNCTION IF EXISTS public.shift_boundary(uuid, uuid, timestamptz);
DROP FUNCTION IF EXISTS public.shift_occurrences(uuid, timestamptz);
DROP FUNCTION IF EXISTS public.shift_early_clock_in();
