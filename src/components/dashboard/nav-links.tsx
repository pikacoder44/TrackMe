"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

interface NavLink {
  href: string;
  label: string;
}

/** A link is active on its own page, and on child pages unless it is a role home. */
function isActive(pathname: string, href: string, homes: string[]) {
  if (pathname === href) return true;
  if (homes.includes(href)) return false;
  return pathname.startsWith(`${href}/`);
}

export function NavLinks({ links }: { links: NavLink[] }) {
  const pathname = usePathname();
  const homes = links.map((link) => link.href).filter((href, _, all) =>
    all.some((other) => other !== href && other.startsWith(`${href}/`)),
  );

  return (
    <nav
      aria-label="Main navigation"
      className="order-3 flex w-full items-center gap-1 overflow-x-auto lg:order-0 lg:w-auto"
    >
      {links.map((link) => {
        const active = isActive(pathname, link.href, homes);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500",
              active
                ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-slate-100",
            )}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
