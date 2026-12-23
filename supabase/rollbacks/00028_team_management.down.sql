-- Undo 00028. Only functions are dropped: closed shifts, removed memberships and
-- their audit rows stay as they are. The app shows these sections as unavailable.
DO $$
BEGIN
  IF to_regprocedure('public.shift_extra_approve(uuid,uuid,timestamptz,timestamptz,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Run the 00030 rollback first.';
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.member_work_records(uuid, uuid, date, date);
DROP FUNCTION IF EXISTS public.team_app_usage(uuid, date, date, uuid);
DROP FUNCTION IF EXISTS public.attendance_exceptions(uuid);
DROP FUNCTION IF EXISTS public.team_hours_today(uuid);
DROP FUNCTION IF EXISTS public.team_daily_hours(uuid, date, date);
DROP FUNCTION IF EXISTS public.attendance_daily_hours(uuid, date, date, timestamptz);
DROP FUNCTION IF EXISTS public.attendance_worked_seconds(uuid, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.team_timezone(uuid);
DROP FUNCTION IF EXISTS public.manager_remove_member(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.attendance_manager_close(uuid, timestamptz, text);
