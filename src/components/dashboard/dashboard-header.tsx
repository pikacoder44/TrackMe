import Link from "next/link";
import { logout } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";
import { NavLinks } from "@/components/dashboard/nav-links";
import { Avatar } from "@/components/ui/avatar";

interface DashboardHeaderLink {
  href: string;
  label: string;
}

interface DashboardHeaderProps {
  links: DashboardHeaderLink[];
  userName: string;
  action?: DashboardHeaderLink;
  teamName?: string;
}

export function DashboardHeader({
  links,
  userName,
  action,
  teamName,
}: DashboardHeaderProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/85">
      <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 py-3 sm:px-6 lg:h-16 lg:flex-nowrap lg:py-0">
        <div className="flex shrink-0 items-center gap-3">
          <Link
            href="/"
            className="group flex items-center gap-2 text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100"
          >
            <span
              aria-hidden="true"
              className="inline-flex size-7 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white transition-transform duration-200 group-hover:rotate-6"
            >
              T
            </span>
            TrackMe
          </Link>
          {teamName && (
            <span className="hidden max-w-40 truncate border-l border-slate-200 pl-3 text-sm text-slate-500 sm:inline dark:border-slate-800">
              {teamName}
            </span>
          )}
        </div>

        <NavLinks links={links} />

        {action && (
          <Link
            href={action.href}
            className="inline-flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition-all hover:bg-indigo-500 hover:shadow-md active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
          >
            {action.label}
          </Link>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-3 lg:ml-0">
          <ThemeToggle />
          <span className="flex items-center gap-2">
            <Avatar name={userName} size="sm" />
            <span className="hidden max-w-40 truncate text-sm font-medium text-slate-700 md:inline dark:text-slate-200">
              {userName}
            </span>
          </span>
          <form action={logout}>
            <Button
              variant="outline"
              size="sm"
              type="submit"
              className="h-9 rounded-lg border-slate-200 px-3 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-900"
            >
              Sign out
            </Button>
          </form>
        </div>
      </div>
    </header>
  );
}
