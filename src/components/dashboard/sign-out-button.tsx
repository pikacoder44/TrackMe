import { logout } from "@/app/auth/actions";
import { SignOutIcon } from "@/components/dashboard/app-shell";

export function SignOutButton() {
  return (
    <form action={logout}>
      <button
        type="submit"
        className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-slate-300 dark:hover:bg-slate-800"
        aria-label="Sign out"
      >
        <SignOutIcon />
        <span>Sign out</span>
      </button>
    </form>
  );
}
