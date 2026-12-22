"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CornerDownLeft, Moon, Search, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ShellNavItem } from "@/components/dashboard/app-shell";

interface Command {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

/** Quick jump menu: every real page of the current role, plus a theme switch. */
export function CommandMenu({
  open,
  onClose,
  items,
}: {
  open: boolean;
  onClose: () => void;
  items: ShellNavItem[];
}) {
  // Mounted only while open, so the query and highlight reset on every open.
  return open ? <CommandMenuBody onClose={onClose} items={items} /> : null;
}

function CommandMenuBody({ onClose, items }: { onClose: () => void; items: ShellNavItem[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    input.current?.focus();
    // Hand focus back to whatever opened the menu.
    return () => opener?.focus?.();
  }, []);

  const isDark = document.documentElement.classList.contains("dark");
  const commands: Command[] = [
    ...items.map((item) => ({
      id: item.href,
      label: item.label,
      hint: "Go to page",
      run: () => router.push(item.href),
    })),
    {
      id: "theme",
      label: isDark ? "Switch to light mode" : "Switch to dark mode",
      hint: "Appearance",
      run: () => document.querySelector<HTMLButtonElement>("button[aria-label^='Switch to']")?.click(),
    },
  ];
  const results = commands.filter((c) => c.label.toLowerCase().includes(query.trim().toLowerCase()));
  const index = Math.min(active, Math.max(results.length - 1, 0));

  function choose(command?: Command) {
    if (!command) return;
    onClose();
    command.run();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") onClose();
    else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index + 1) % Math.max(results.length, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index - 1 + results.length) % Math.max(results.length, 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(results[index]);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[14vh]" role="dialog" aria-modal="true" aria-label="Search and jump to">
      <button type="button" aria-label="Close search" onClick={onClose} className="animate-fade absolute inset-0 bg-black/45" />
      <div onKeyDown={onKeyDown} className="animate-rise relative w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-card shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4">
          <Search aria-hidden="true" className="size-4 text-slate-400" />
          <input
            ref={input}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            placeholder="Search pages and actions"
            aria-label="Search pages and actions"
            className="h-12 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
          />
          <kbd className="rounded border border-slate-200 px-1.5 font-mono text-xs text-slate-500">Esc</kbd>
        </div>
        <ul role="listbox" aria-label="Results" className="max-h-72 overflow-y-auto p-2">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-500">Nothing matches</li>}
          {results.map((command, i) => (
            <li key={command.id} role="option" aria-selected={i === index}>
              <button
                type="button"
                onClick={() => choose(command)}
                onMouseMove={() => setActive(i)}
                className={cn(
                  "flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm transition-colors",
                  i === index ? "bg-slate-100 text-slate-900" : "text-slate-700",
                )}
              >
                {command.id === "theme" ? (
                  isDark ? <Sun aria-hidden="true" className="size-4 text-slate-400" /> : <Moon aria-hidden="true" className="size-4 text-slate-400" />
                ) : (
                  <CornerDownLeft aria-hidden="true" className="size-4 text-slate-400" />
                )}
                <span className="flex-1">{command.label}</span>
                <span className="text-xs text-slate-500">{command.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
