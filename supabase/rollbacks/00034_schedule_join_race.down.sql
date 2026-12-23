-- Undo 00034. Run this before the 00033 to 00027 rollbacks. Restores
-- attendance_command (00030) word for word: a clock-in can again overtake a
-- schedule save or an approval. No row is changed.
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

DROP FUNCTION IF EXISTS public.shift_schedule_share(uuid);
