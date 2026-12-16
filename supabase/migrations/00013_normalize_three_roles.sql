-- Normalize persisted roles to the three system roles: super_admin, manager, member.

UPDATE public.organization_members
SET role = 'manager'
WHERE role IN ('owner', 'admin');

UPDATE public.organization_members
SET role = 'member'
WHERE role = 'employee';

UPDATE public.profiles
SET role = 'member'
WHERE role = 'employee';

DROP POLICY IF EXISTS "Members can view members in their organizations" ON public.organization_members;
CREATE POLICY "Members can view members in their organizations"
ON public.organization_members FOR SELECT
USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS "Managers can manage organization members" ON public.organization_members;
CREATE POLICY "Managers can manage organization members"
ON public.organization_members FOR ALL
USING (
  EXISTS (
    SELECT 1 FROM public.organization_members caller
    WHERE caller.organization_id = organization_members.organization_id
      AND caller.user_id = auth.uid()
      AND caller.role = 'manager'
      AND caller.approval_status = 'approved'
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.organization_members caller
    WHERE caller.organization_id = organization_members.organization_id
      AND caller.user_id = auth.uid()
      AND caller.role = 'manager'
      AND caller.approval_status = 'approved'
  )
);

DROP POLICY IF EXISTS "Approved managers can update organizations" ON public.organizations;
CREATE POLICY "Approved managers can update organizations"
ON public.organizations FOR UPDATE
USING (
  EXISTS (
    SELECT 1 FROM public.organization_members caller
    WHERE caller.organization_id = organizations.id
      AND caller.user_id = auth.uid()
      AND caller.role = 'manager'
      AND caller.approval_status = 'approved'
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.organization_members caller
    WHERE caller.organization_id = organizations.id
      AND caller.user_id = auth.uid()
      AND caller.role = 'manager'
      AND caller.approval_status = 'approved'
  )
);
