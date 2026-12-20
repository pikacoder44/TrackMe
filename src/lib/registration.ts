export type RegistrationRole = "member" | "manager";

/** The role must be chosen explicitly. There is no default role. */
export function parseRegistrationRole(value: unknown): RegistrationRole | null {
  return value === "member" || value === "manager" ? value : null;
}

export function normalizeUsername(
  username: string | null | undefined,
  email: string,
): string {
  const explicit = (username || "").trim().toLowerCase();
  if (explicit) return explicit;
  return email
    .split("@")[0]
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "");
}

/** Supabase hides "email already registered" by returning a user with no identities. */
export function isExistingUserSignup(
  user: { identities?: unknown[] | null } | null | undefined,
): boolean {
  return (
    !!user && Array.isArray(user.identities) && user.identities.length === 0
  );
}

export function validateRegistrationInput(input: {
  role: RegistrationRole;
  teamCode: string;
}): string | null {
  if (input.role === "manager" && input.teamCode) {
    return "Managers do not use a team code. Choose Employee to join a team.";
  }
  if (input.role === "member" && !input.teamCode) {
    return "Enter a Team Code to join as an employee.";
  }
  return null;
}
