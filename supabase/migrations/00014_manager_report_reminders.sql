ALTER TABLE public.manager_notifications
  ADD COLUMN IF NOT EXISTS reminder_level SMALLINT NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'manager_notifications_reminder_level_check'
      AND conrelid = 'public.manager_notifications'::regclass
  ) THEN
    ALTER TABLE public.manager_notifications
      ADD CONSTRAINT manager_notifications_reminder_level_check
      CHECK (reminder_level BETWEEN 1 AND 3);
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.create_manager_report_reminder(
  target_manager_id UUID,
  target_organization_id UUID
)
RETURNS TABLE (reminder_level SMALLINT, error_message TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  utc_today DATE := (now() AT TIME ZONE 'UTC')::date;
  utc_day_start TIMESTAMPTZ := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  reminder_count INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended(target_manager_id::text || ':' || utc_today::text, 0)
  );

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    JOIN public.organization_members AS membership
      ON membership.user_id = profile.id
    WHERE profile.id = target_manager_id
      AND profile.role = 'manager'
      AND profile.approval_status = 'approved'
      AND membership.organization_id = target_organization_id
      AND membership.role = 'manager'
      AND membership.approval_status = 'approved'
  ) THEN
    RETURN QUERY SELECT NULL::SMALLINT, 'This manager is not assigned to the selected team.'::TEXT;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.daily_reports AS report
    WHERE report.manager_id = target_manager_id
      AND report.organization_id = target_organization_id
      AND report.report_date = utc_today
  ) THEN
    RETURN QUERY SELECT NULL::SMALLINT, 'This manager has already submitted today''s report.'::TEXT;
    RETURN;
  END IF;

  SELECT count(*)::INTEGER
    INTO reminder_count
  FROM public.manager_notifications AS notification
  WHERE notification.manager_id = target_manager_id
    AND notification.notified_at >= utc_day_start;

  IF reminder_count >= 3 THEN
    RETURN QUERY SELECT NULL::SMALLINT, 'All three reminders have already been sent today.'::TEXT;
    RETURN;
  END IF;

  INSERT INTO public.manager_notifications (
    manager_id,
    organization_id,
    reminder_level
  ) VALUES (
    target_manager_id,
    target_organization_id,
    (reminder_count + 1)::SMALLINT
  );

  RETURN QUERY SELECT (reminder_count + 1)::SMALLINT, NULL::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.create_manager_report_reminder(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_manager_report_reminder(UUID, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_manager_report_reminder(UUID, UUID) TO service_role;