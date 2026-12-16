import Link from "next/link";
import { Download } from "lucide-react";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";
import { createClient } from "@/lib/supabase/server";

const setupSteps = [
  {
    title: "Download & unzip",
    description: (
      <>
        Click <strong>Download Extension</strong>, open your Downloads folder,
        and extract (unzip) the folder.
      </>
    ),
    color: "bg-emerald-200 dark:bg-emerald-950/60",
  },
  {
    title: "Open the extensions page",
    description: (
      <>
        Open Chrome, Edge, or Brave. Type <code>chrome://extensions</code> in
        the address bar and press Enter.
      </>
    ),
    color: "bg-sky-200 dark:bg-sky-950/60",
  },
  {
    title: "Turn on Developer mode",
    description: (
      <>
        Switch on the <strong>Developer mode</strong> toggle in the top-right
        corner of the page.
      </>
    ),
    color: "bg-amber-200 dark:bg-amber-950/60",
  },
  {
    title: "Add the extension",
    description: (
      <>
        Click <strong>Load unpacked</strong> in the top-left, pick the folder
        you unzipped in Step 1, then click the puzzle icon in your browser
        toolbar to pin TrackMe.
      </>
    ),
    color: "bg-rose-200 dark:bg-rose-950/60",
  },
];

export default async function ExtensionPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <Link
          href="/"
          aria-label="TrackMe home"
          className="flex items-center gap-2 text-xl font-black"
        >
          <span
            style={{ color: "#090d16" }}
            className="flex size-9 items-center justify-center rounded-xl border-2 border-slate-950 bg-yellow-300 shadow-[2px_2px_0px_#0f172a] dark:border-slate-500 dark:shadow-[2px_2px_0px_#334155]"
          >
            T
          </span>
          TrackMe
        </Link>
        <nav className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/extension"
            aria-current="page"
            className="rounded-lg bg-muted px-3 py-2 text-sm font-bold"
          >
            Extension
          </Link>
          {user && (
            <Link
              href="/dashboard"
              className="rounded-lg px-3 py-2 text-sm font-bold hover:bg-muted"
            >
              Dashboard
            </Link>
          )}
          <ThemeToggle />
        </nav>
      </header>

      <section className="mx-auto max-w-4xl px-5 pb-12 pt-8 sm:px-8 sm:pt-12">
        <div className="rounded-3xl border-2 border-slate-950 bg-card p-6 shadow-[6px_6px_0px_#0f172a] dark:border-slate-500 dark:shadow-[6px_6px_0px_#334155] sm:p-10">
          <p
            style={{ color: "#090d16" }}
            className="mb-5 inline-flex -rotate-2 rounded-lg border-2 border-slate-950 bg-yellow-300 px-3 py-1.5 text-sm font-extrabold shadow-[3px_3px_0px_#0f172a] dark:border-slate-500 dark:shadow-[3px_3px_0px_#334155]"
          >
            Set it up once
          </p>
          <h1 className="max-w-2xl text-4xl font-black leading-tight sm:text-5xl">
            Add TrackMe to your browser.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
            Download the folder, add it to your browser, and pin TrackMe so
            it&apos;s easy to find.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-4">
            <a
              href="/trackme-extension.zip"
              download
              style={{ color: "#090d16" }}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-slate-950 bg-emerald-400 px-5 font-extrabold shadow-[4px_4px_0px_#0f172a] transition-transform duration-150 hover:-translate-y-0.5 hover:bg-emerald-300 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none dark:border-slate-600 dark:shadow-[4px_4px_0px_#334155]"
            >
              <Download aria-hidden="true" className="size-4" />
              Download Extension
            </a>
            <p className="text-sm font-semibold text-muted-foreground">
              Works with Chrome, Edge, Brave, and Arc.
            </p>
          </div>
        </div>
      </section>

      <section className="border-t-2 border-dashed border-slate-300 bg-muted/40 px-5 py-12 dark:border-slate-700 sm:px-8 sm:py-14">
        <div className="mx-auto max-w-4xl">
          <div className="mb-7">
            <p className="mb-2 text-sm font-extrabold text-indigo-600 dark:text-indigo-300">
              Four quick steps
            </p>
            <h2 className="text-3xl font-black">Follow along</h2>
          </div>

          <ol className="grid gap-4 sm:grid-cols-2">
            {setupSteps.map((step, index) => (
              <li
                key={step.title}
                className={`rounded-2xl border-2 border-slate-950 p-5 shadow-[4px_4px_0px_#0f172a] dark:border-slate-500 dark:shadow-[4px_4px_0px_#334155] ${step.color}`}
              >
                <div className="mb-4 flex items-center gap-3">
                  <span
                    style={{ color: "#090d16" }}
                    className="flex size-9 shrink-0 items-center justify-center rounded-lg border-2 border-slate-950 bg-white text-base font-black dark:border-slate-500 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {index + 1}
                  </span>
                  <h3 className="text-lg font-black">{step.title}</h3>
                </div>
                <p className="text-sm leading-6 text-slate-800 dark:text-slate-200">
                  {step.description}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </main>
  );
}
