-- 00038_rls_once_per_query.sql
-- The same people read the same rows; only the cost changes. The read rules of
-- time_entries, work_sessions and activity_events called two functions for every
-- row. They now look up the caller's teams once per query.
--   still required: a membership in the row's team (get_user_org_ids is the list
--   is_org_member checks), and either the row is the caller's own or get_user_role
--   (00036: approved membership, approved manager account) is owner, admin or manager.
-- Changes no row, no grant, no function and no write rule. Needs 00036, not 00037.
-- ALTER POLICY stops with an error, and changes nothing, if a rule is missing.
-- Undo with supabase/rollbacks/00038_rls_once_per_query.down.sql.

ALTER POLICY "Members can view own entries or managers/admins can view org en" ON public.time_entries
USING (
  organization_id IN (SELECT public.get_user_org_ids()) AND (
    user_id = (SELECT auth.uid()) OR
    organization_id IN (
      SELECT o FROM public.get_user_org_ids() AS o
      WHERE public.get_user_role(o) IN ('owner', 'admin', 'manager')
    )
  )
);

ALTER POLICY "Members can view their own sessions or managers/admins can view" ON public.work_sessions
USING (
  organization_id IN (SELECT public.get_user_org_ids()) AND (
    user_id = (SELECT auth.uid()) OR
    organization_id IN (
      SELECT o FROM public.get_user_org_ids() AS o
      WHERE public.get_user_role(o) IN ('owner', 'admin', 'manager')
    )
  )
);

ALTER POLICY "Members can view their own activity or managers/admins can view" ON public.activity_events
USING (
  organization_id IN (SELECT public.get_user_org_ids()) AND (
    user_id = (SELECT auth.uid()) OR
    organization_id IN (
      SELECT o FROM public.get_user_org_ids() AS o
      WHERE public.get_user_role(o) IN ('owner', 'admin', 'manager')
    )
  )
);
