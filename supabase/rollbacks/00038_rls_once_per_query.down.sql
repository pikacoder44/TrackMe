-- Undo 00038: the read rules of 00001 again. Only speed changes.

ALTER POLICY "Members can view own entries or managers/admins can view org en" ON public.time_entries
USING (
  public.is_org_member(organization_id) AND (
    user_id = auth.uid() OR
    public.get_user_role(organization_id) IN ('owner', 'admin', 'manager')
  )
);

ALTER POLICY "Members can view their own sessions or managers/admins can view" ON public.work_sessions
USING (
  public.is_org_member(organization_id) AND (
    user_id = auth.uid() OR
    public.get_user_role(organization_id) IN ('owner', 'admin', 'manager')
  )
);

ALTER POLICY "Members can view their own activity or managers/admins can view" ON public.activity_events
USING (
  public.is_org_member(organization_id) AND (
    user_id = auth.uid() OR
    public.get_user_role(organization_id) IN ('owner', 'admin', 'manager')
  )
);
