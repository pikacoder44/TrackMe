-- Undo 00033. Run this before the 00032 to 00027 rollbacks. Restores
-- shift_occurrences (00027) word for word: skipped and repeated local times are
-- read the later way again. No row is changed.
DO $$
BEGIN
  IF to_regprocedure('public.shift_schedule_share(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'Run the 00034 rollback first.';
  END IF;
END $$;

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

DROP FUNCTION IF EXISTS public.shift_local_instant(timestamp, text);
