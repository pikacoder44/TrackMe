-- 00035_daily_report_access.sql
-- Daily reports (the row holds the whole file) are for approved managers of the team
-- and super admins. The policies of 00006 let every member of the team read them,
-- also one still waiting for approval, and let an unapproved manager add them.
-- Restrictive policies are combined with AND, so they hold whatever permissive
-- policies the database has. No row is changed. Updates and deletes stay refused:
-- there is no policy for them. Safe to run again.
-- Needs is_approved_manager_of (00024). The app before and after this works with it.
DROP POLICY IF EXISTS "Only approved managers and super admins read daily reports" ON public.daily_reports;
CREATE POLICY "Only approved managers and super admins read daily reports"
ON public.daily_reports AS RESTRICTIVE FOR SELECT
USING (public.is_super_admin() OR public.is_approved_manager_of(organization_id));

DROP POLICY IF EXISTS "Only approved managers and super admins add daily reports" ON public.daily_reports;
CREATE POLICY "Only approved managers and super admins add daily reports"
ON public.daily_reports AS RESTRICTIVE FOR INSERT
WITH CHECK (
  public.is_super_admin()
  OR (public.is_approved_manager_of(organization_id) AND manager_id = auth.uid())
);
