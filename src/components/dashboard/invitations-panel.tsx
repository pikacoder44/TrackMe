import { createClient } from "@/lib/supabase/server";
import { InvitationList } from "./invitation-list";

/** Pending team invitations for the signed-in employee. Renders nothing when there are none. */
export async function InvitationsPanel() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_my_invitations");
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return (
    <InvitationList
      invitations={data.map((i: { id: string; organization_name: string }) => ({
        id: i.id,
        teamName: i.organization_name,
      }))}
    />
  );
}
