-- 00033_dst_local_times.sql
-- A scheduled time on the team's clock means the first moment that clock reaches
-- it. PostgreSQL's own reading runs later on both clock changes: a time that is
-- skipped in spring (02:30) became 03:30, and a time that happens twice in autumn
-- became the second one, so a shift could end after its scheduled time.
-- Now a skipped time is the moment the clocks jump, and a repeated time is the
-- first of the two. Every other time is unchanged.
-- Additive: no row is changed. Needs 00027 and 00032. If 00027 is run again, run
-- 00030, 00032 and this file after it.
-- Undo with supabase/rollbacks/00033_dst_local_times.down.sql.

DO $$
BEGIN
  IF to_regprocedure('public.shift_schedule_decide(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'Apply 00027 to 00032 first.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.shift_local_instant(p_local timestamp, p_zone text)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  -- Read the local time with the offset from before and after any nearby change.
  WITH guess AS (
    SELECT (p_local - ((probe AT TIME ZONE p_zone) - (probe AT TIME ZONE 'UTC'))) AT TIME ZONE 'UTC' AS t
    FROM (SELECT p_local AT TIME ZONE p_zone AS around) a
    CROSS JOIN LATERAL (VALUES (a.around - interval '24 hours'), (a.around + interval '24 hours')) p(probe)
  )
  SELECT COALESCE(
    -- A normal time has one reading, a repeated time two: the earlier one.
    (SELECT min(t) FROM guess WHERE t AT TIME ZONE p_zone = p_local),
    -- A skipped time: the first minute at which the clock is past it.
    (SELECT min(m) FROM (SELECT min(t) AS lo, max(t) AS hi FROM guess) g
     CROSS JOIN LATERAL generate_series(g.lo, g.hi, interval '1 minute') m
     WHERE m AT TIME ZONE p_zone >= p_local))
$$;
REVOKE ALL ON FUNCTION public.shift_local_instant(timestamp, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.shift_occurrences(p_org uuid, p_at timestamptz)
RETURNS TABLE (day_offset integer, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT k,
         public.shift_local_instant(l.d + sd.start_time, s.timezone),
         public.shift_local_instant(
           l.d + CASE WHEN sd.end_time <= sd.start_time THEN 1 ELSE 0 END + sd.end_time, s.timezone)
  FROM public.shift_schedules s
  CROSS JOIN generate_series(-1, 7) AS k
  CROSS JOIN LATERAL (SELECT (p_at AT TIME ZONE s.timezone)::date + k AS d) l
  JOIN public.shift_schedule_days sd
    ON sd.organization_id = s.organization_id
   AND sd.weekday = extract(dow FROM l.d)::integer
  WHERE s.organization_id = p_org AND s.enabled
$$;
