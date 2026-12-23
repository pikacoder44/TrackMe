-- Undo 00035. Every member of a team can read its daily reports again. No row is changed.
DROP POLICY IF EXISTS "Only approved managers and super admins read daily reports" ON public.daily_reports;
DROP POLICY IF EXISTS "Only approved managers and super admins add daily reports" ON public.daily_reports;
