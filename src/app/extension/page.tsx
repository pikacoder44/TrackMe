import Link from "next/link";
import { Download } from "lucide-react";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";
import { createClient } from "@/lib/supabase/server";
import { ExtensionConnect } from "@/components/dashboard/extension-connect";

const setupSteps = [
  {
    title: "Download & unzip",
    description: (
      <>
        Click <strong>Download Extension</strong>, open your Downloads folder,
        and extract (unzip) the folder.
      </>
    ),
    color: "",
  },
  {
    title: "Open the extensions page",
    description: (
      <>
        Open Chrome, Edge, or Brave. Type <code>chrome://extensions</code> in
        the address bar and press Enter.
      </>
    ),
    color: "",
  },
  {
    title: "Turn on Developer mode",
    description: (
      <>
        Switch on the <strong>Developer mode</strong> toggle in the top-right
        corner of the page.
      </>
    ),
    color: "",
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
    color: "",
  },
];

export default async function ExtensionPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <Link
          href="/"
          aria-label="TrackMe home"
          className="flex items-center gap-2 text-xl font-semibold tracking-tight"
        >
          <span className="inline-flex size-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">T</span>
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
              className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              Dashboard
            </Link>
          )}
          <ThemeToggle />
        </nav>
      </header>

      <section className="mx-auto max-w-4xl px-5 pb-12 pt-8 sm:px-8 sm:pt-12">
        <div className="animate-rise rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-10">
          <p className="mb-5 inline-flex rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-sm font-medium text-indigo-700 dark:border-indigo-500/20 dark:bg-indigo-500/10 dark:text-indigo-300">
            Set it up once
          </p>
          <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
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
              className="inline-flex h-12 items-center gap-2 rounded-xl bg-indigo-600 px-5 font-semibold text-white shadow-sm transition-all hover:bg-indigo-500 hover:shadow-lg hover:shadow-indigo-600/20 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
            >
              <Download aria-hidden="true" className="size-4" />
              Download Extension
            </a>
            <p className="text-sm text-slate-500">
              Works with Chrome, Edge, Brave, and Arc.
            </p>
          </div>
          {user && <ExtensionConnect />}
        </div>
      </section>

      <section className="border-t border-slate-200/80 bg-white px-5 py-12 dark:border-slate-800 dark:bg-slate-900/40 sm:px-8 sm:py-14">
        <div className="mx-auto max-w-4xl">
          <div className="mb-7">
            <p className="mb-2 text-sm font-medium text-indigo-600 dark:text-indigo-300">
              Four quick steps
            </p>
            <h2 className="text-3xl font-semibold tracking-tight">Follow along</h2>
          </div>

          <ol className="grid gap-4 sm:grid-cols-2">
            {setupSteps.map((step, index) => (
              <li
                key={step.title}
                className="animate-rise lift rounded-2xl border border-slate-200/80 bg-slate-50/60 p-5 dark:border-slate-800 dark:bg-slate-900"
                style={{ "--i": index } as React.CSSProperties}
              >
                <div className="mb-4 flex items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-semibold text-white">
                    {index + 1}
                  </span>
                  <h3 className="text-lg font-semibold">{step.title}</h3>
                </div>
                <p className="text-sm leading-6 text-slate-600">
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
