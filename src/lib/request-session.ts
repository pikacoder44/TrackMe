import { cache } from "react";
import { resolveUserSystemRole } from "@/lib/auth-rbac";
import { getSelectedWorkspace } from "@/lib/manager-work";
import { createClient } from "@/lib/supabase/server";

/**
 * The signed-in person, their role and their team, looked up once per page render
 * and shared by the layout and the page. React keeps these for a single server
 * request only, so nothing is ever shared between people or between requests.
 * For Server Components: Server Actions and API routes ask the server themselves.
 */
export const getRequestSession = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
});

export const getRequestRole = cache(async () => {
  const { supabase, user } = await getRequestSession();
  return user ? resolveUserSystemRole(supabase, user) : null;
});

export const getRequestWorkspace = cache(async () => {
  const { supabase, user } = await getRequestSession();
  return user
    ? getSelectedWorkspace(supabase, user.id)
    : { workspaces: [], selected: null };
});
