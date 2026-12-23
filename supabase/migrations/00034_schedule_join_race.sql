-- 00034_schedule_join_race.sql
-- Clocking in could overtake a schedule change in two ways:
--  * A save locks the members it finds. Someone added to the team after that
--    clocked in without waiting, under the hours being replaced, and the save
--    did not hold the new shift to its old end.
--  * The schedule rules were skipped for someone not yet allowed to track, then
--    the command checked again. An approval between the two let them clock in
--    at any time.
-- Every command now holds the team's schedule in shared mode (a save holds it
-- exclusively), and the schedule rules no longer depend on the first check.
-- Additive: no row is changed. Needs 00027, 00030 and 00032. If 00027 or 00030
-- is run again, run 00030, 00032, 00033 and this file after it.
-- Undo with supabase/rollbacks/00034_schedule_join_race.down.sql.

DO $$
BEGIN
  IF to_regprocedure('public.shift_local_instant(timestamp,text)') IS NULL THEN
    RAISE EXCEPTION 'Apply 00027 to 00033 first.';
  END IF;
END $$;

-- The same lock name shift_schedule_lock (00032) takes exclusively.
CREATE OR REPLACE FUNCTION public.shift_schedule_share(p_org uuid)
RETURNS void LANGUAGE sql VOLATILE SET search_path = '' AS $$
  SELECT pg_advisory_xact_lock_shared(hashtextextended('shift_schedule:' || p_org::text, 0))
$$;
REVOKE ALL ON FUNCTION public.shift_schedule_share(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- attendance_command of 00030 with those two changes; grants are kept.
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
  v_track boolean;
BEGIN
  IF v_uid IS NOT NULL THEN
    -- Before the member's lock, the order a schedule save uses. It waits for a
    -- save or approval of this team's schedule, whoever the caller is: a member
    -- added a moment ago is not among those the save locked one by one.
    PERFORM public.shift_schedule_share(p_organization_id);
    -- Read once. The command below reads it again, and an approval may land between.
    v_track := public.attendance_can_track(v_uid, p_organization_id);
    IF v_track THEN
      -- Takes the member's lock. A shift past its end is ended first, so nothing
      -- below can continue, pause or extend it.
      PERFORM public.attendance_close_user_if_due(v_uid);
    END IF;
    IF p_operation = 'clock_in' AND p_source IN ('dashboard', 'extension', 'api')
       AND NOT EXISTS (SELECT 1 FROM public.work_sessions
                       WHERE user_id = v_uid AND status IN ('active', 'paused'))
       -- A retry of a clock-in that already worked still gets its stored answer.
       AND NOT EXISTS (SELECT 1 FROM public.attendance_commands
                       WHERE user_id = v_uid AND idempotency_key = p_idempotency_key)
       AND NOT public.shift_allows_clock_in(p_organization_id, v_uid, clock_timestamp()) THEN
      IF NOT v_track THEN
        -- Not (yet) allowed to track here: say only that. Never passed on, so an
        -- approval arriving now cannot start a shift the schedule refuses.
        IF NOT EXISTS (
          SELECT 1 FROM public.attendance_audit
          WHERE user_id = v_uid AND operation = p_operation AND outcome = 'rejected'
            AND detail ->> 'code' = 'forbidden'
            AND created_at > clock_timestamp() - interval '1 minute'
        ) THEN
          PERFORM public.attendance_log(NULL, v_uid, v_uid, p_operation, p_session_id,
            NULL, p_source, 'rejected', jsonb_build_object('code', 'forbidden',
              'claimed_organization_id', p_organization_id), p_idempotency_key);
        END IF;
        RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
      END IF;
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
