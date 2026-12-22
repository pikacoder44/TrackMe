"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CommandMenu } from "@/components/dashboard/command-menu";
import {
  BarChart3,
  ChevronsLeft,
  ClipboardCheck,
  Clock,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Puzzle,
  Search,
  Settings,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";

const ICONS = {
  overview: LayoutDashboard,
  approvals: ClipboardCheck,
  activity: BarChart3,
  settings: Settings,
  shift: Clock,
  history: History,
  extension: Puzzle,
} satisfies Record<string, LucideIcon>;

export type NavIcon = keyof typeof ICONS;

export interface ShellNavItem {
  href: string;
  label: string;
  icon: NavIcon;
  exact?: boolean;
  also?: string[];
}

export interface ShellNavGroup {
  title?: string;
  items: ShellNavItem[];
}

interface AppShellProps {
  groups: ShellNavGroup[];
  userName: string;
  roleLabel: string;
  workspaceName?: string;
  /** Server Action form that signs the user out. */
  signOut: React.ReactNode;
  /** Primary page action shown in the top bar (for example Invite member). */
  topAction?: React.ReactNode;
  children: React.ReactNode;
}

function isActive(pathname: string, item: ShellNavItem, all: ShellNavItem[]) {
  if (pathname === item.href) return true;
  if (item.also?.some((prefix) => pathname.startsWith(prefix))) return true;
  if (item.exact) return false;
  // A role home (shorter prefix of a sibling) is only active on its own page.
  const isHome = all.some(
    (other) => other.href !== item.href && other.href.startsWith(`${item.href}/`),
  );
  return !isHome && pathname.startsWith(`${item.href}/`);
}

const COLLAPSE_KEY = "trackme-sidebar-collapsed";
const collapseListeners = new Set<() => void>();
function subscribeCollapsed(cb: () => void) {
  collapseListeners.add(cb);
  return () => void collapseListeners.delete(cb);
}
function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}
function setCollapsedStored(value: boolean) {
  try {
    localStorage.setItem(COLLAPSE_KEY, value ? "1" : "0");
  } catch {
    // Preference only; the layout still works without storage.
  }
  collapseListeners.forEach((cb) => cb());
}

function Brand({ collapsed }: { collapsed?: boolean }) {
  return (
    <Link
      href="/dashboard"
      aria-label="TrackMe home"
      className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        aria-hidden="true"
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-indigo-500 text-white"
      >
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 7.5V12l3 2" />
        </svg>
      </span>
      {!collapsed && (
        <span className="text-base font-semibold tracking-tight text-slate-900">TrackMe</span>
      )}
    </Link>
  );
}

function NavList({
  groups,
  collapsed,
  onNavigate,
}: {
  groups: ShellNavGroup[];
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const all = groups.flatMap((group) => group.items);
  return (
    <nav aria-label="Main navigation" className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
      {groups.map((group, index) => (
        <div key={group.title ?? index} className="space-y-0.5">
          {group.title && !collapsed && (
            <p className="px-2.5 pb-1.5 text-xs text-slate-400">{group.title}</p>
          )}
          {group.items.map((item) => {
            const Icon = ICONS[item.icon];
            const active = isActive(pathname, item, all);
            return (
              <Link
                key={item.href}
                href={item.href}
                title={collapsed ? item.label : undefined}
                aria-label={collapsed ? item.label : undefined}
                aria-current={active ? "page" : undefined}
                onClick={onNavigate}
                className={cn(
                  "group relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  collapsed && "justify-center px-0",
                  active
                    ? "bg-slate-100 text-slate-900 shadow-[inset_0_0_0_1px_var(--color-slate-200)]"
                    : "text-slate-600 hover:bg-slate-100/60 hover:text-slate-900",
                )}
              >
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0",
                    active ? "text-indigo-300" : "text-slate-400 group-hover:text-slate-600",
                  )}
                />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function UserBlock({
  userName,
  roleLabel,
  collapsed,
  signOut,
}: Pick<AppShellProps, "userName" | "roleLabel" | "signOut"> & {
  collapsed?: boolean;
}) {
  return (
    <div className="border-t border-slate-200 p-3">
      <div className={cn("flex items-center gap-2.5", collapsed && "justify-center")}>
        <Avatar name={userName} size="sm" />
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-900">{userName}</p>
            <p className="text-xs text-slate-500">{roleLabel}</p>
          </div>
        )}
      </div>
      <div className={cn("mt-2", collapsed && "[&_span]:hidden [&_button]:px-0")}>{signOut}</div>
    </div>
  );
}

export function SignOutIcon() {
  return <LogOut aria-hidden="true" className="size-4" />;
}

export function AppShell({
  groups,
  userName,
  roleLabel,
  workspaceName,
  signOut,
  topAction,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerOpen = drawerPath === pathname;
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const all = groups.flatMap((group) => group.items);
  const current = all.find((item) => isActive(pathname, item, all));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerPath(null);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMenuOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Desktop rail */}
      <aside
        className={cn(
          "rail fixed inset-y-0 left-0 z-40 hidden flex-col lg:flex",
          collapsed ? "w-16" : "w-60",
        )}
      >
        <div
          className={cn(
            "flex h-14 items-center border-b border-slate-200 px-4",
            collapsed ? "justify-center px-0" : "justify-between",
          )}
        >
          <Brand collapsed={collapsed} />
          {!collapsed && (
            <button
              type="button"
              onClick={() => setCollapsedStored(true)}
              aria-label="Collapse sidebar"
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronsLeft aria-hidden="true" className="size-4" />
            </button>
          )}
        </div>
        {collapsed ? (
          <button
            type="button"
            onClick={() => setCollapsedStored(false)}
            aria-label="Expand sidebar"
            className="mx-auto mt-2 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronsLeft aria-hidden="true" className="size-4 rotate-180" />
          </button>
        ) : (
          workspaceName && (
            <div className="mx-3 mt-3 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
              <p className="text-xs text-slate-400">Workspace</p>
              <p className="truncate text-sm font-medium text-slate-900">{workspaceName}</p>
            </div>
          )
        )}
        <NavList groups={groups} collapsed={collapsed} />
        <UserBlock userName={userName} roleLabel={roleLabel} collapsed={collapsed} signOut={signOut} />
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setDrawerPath(null)}
            className="absolute inset-0 bg-black/50"
          />
          <aside className="rail animate-fade absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
              <Brand />
              <button
                type="button"
                onClick={() => setDrawerPath(null)}
                aria-label="Close menu"
                className="rounded-md p-2 text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X aria-hidden="true" className="size-5" />
              </button>
            </div>
            <NavList groups={groups} onNavigate={() => setDrawerPath(null)} />
            <UserBlock userName={userName} roleLabel={roleLabel} signOut={signOut} />
          </aside>
        </div>
      )}

      <div className={cn(collapsed ? "lg:pl-16" : "lg:pl-60")}>
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200 bg-slate-50/85 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            onClick={() => setDrawerPath(pathname)}
            aria-label="Open menu"
            className="-ml-1.5 rounded-md p-2 text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
          >
            <Menu aria-hidden="true" className="size-5" />
          </button>
          <p className="min-w-0 truncate text-sm text-slate-500">
            <span className="hidden sm:inline">{roleLabel}</span>
            {current && (
              <>
                <span aria-hidden="true" className="mx-2 hidden text-slate-300 sm:inline">/</span>
                <span className="font-medium text-slate-900">{current.label}</span>
              </>
            )}
          </p>
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Search and jump to"
            className="mx-auto hidden h-9 w-full max-w-xs items-center gap-2 rounded-lg border border-slate-200 bg-card px-3 text-sm text-slate-500 transition-colors hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:flex"
          >
            <Search aria-hidden="true" className="size-4" />
            <span className="flex-1 text-left">Search</span>
            <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 font-mono text-xs text-slate-500">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap lg:ml-0">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Search and jump to"
              className="inline-flex size-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
            >
              <Search aria-hidden="true" className="size-4" />
            </button>
            {topAction}
            <ThemeToggle />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[88rem] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
      <CommandMenu open={menuOpen} onClose={() => setMenuOpen(false)} items={all} />
    </div>
  );
}
