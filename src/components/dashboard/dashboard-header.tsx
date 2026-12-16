import Link from "next/link";
import { logout } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";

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
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 supports-backdrop-filter:bg-white/90 dark:border-slate-800 dark:bg-slate-950/95">
      <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 py-3 sm:px-6 lg:h-16 lg:flex-nowrap lg:py-0">
        <div className="flex shrink-0 items-center gap-3">
          <Link
            href="/"
            className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100"
          >
            TrackMe
          </Link>
          {teamName && (
            <span className="hidden max-w-40 truncate border-l border-slate-200 pl-3 text-sm text-slate-500 sm:inline dark:border-slate-800">
              {teamName}
            </span>
          )}
        </div>

        <nav
          aria-label="Main navigation"
          className="order-3 flex w-full items-center gap-1 overflow-x-auto lg:order-0 lg:w-auto"
        >
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-slate-100"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        {action && (
          <Link
            href={action.href}
            className="inline-flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            {action.label}
          </Link>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-3 lg:ml-0">
          <ThemeToggle />
          <span className="hidden max-w-40 truncate text-sm font-medium text-slate-700 sm:inline">
            {userName}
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
