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
        Click <strong>Download extension</strong>, open your Downloads folder,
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
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <div className="rail">
        <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link href="/" aria-label="TrackMe home" className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-slate-900">
            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-indigo-500 text-white">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="8" />
                <path d="M12 7.5V12l3 2" />
              </svg>
            </span>
            TrackMe
          </Link>
          <nav className="flex items-center gap-2 sm:gap-3">
            <Link href="/extension" aria-current="page" className="rounded-md bg-slate-100 px-3 py-2 text-sm font-medium text-slate-900">
              Extension
            </Link>
            {user && (
              <Link href="/dashboard" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900">
                Dashboard
              </Link>
            )}
            <ThemeToggle />
          </nav>
        </header>

        <section className="mx-auto grid max-w-6xl gap-10 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-end">
          <div className="animate-rise">
            <h1 className="max-w-xl text-4xl font-semibold leading-tight tracking-tight text-slate-950 sm:text-5xl">
              Add TrackMe to your browser
            </h1>
            <p className="mt-4 max-w-lg text-lg leading-8 text-slate-600">
              Download the folder, add it to your browser, and pin TrackMe so it&apos;s easy to find.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <a
                href="/trackme-extension.zip"
                download
                className="inline-flex h-12 items-center gap-2 rounded-lg bg-primary px-6 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--rail-bg)]"
              >
                <Download aria-hidden="true" className="size-4" />
                Download extension
              </a>
              <p className="text-sm text-slate-500">Works with Chrome, Edge, Brave, and Arc.</p>
            </div>
          </div>
          {user && (
            <div className="animate-rise [&>div]:mt-0" style={{ "--i": 2 } as React.CSSProperties}>
              <ExtensionConnect />
            </div>
          )}
        </section>
      </div>

      <section className="px-5 py-16 sm:px-8">
        <div className="mx-auto max-w-3xl">
          <h2 className="text-2xl font-semibold tracking-tight">Four quick steps</h2>
          <ol className="mt-8">
            {setupSteps.map((step, index) => (
              <li key={step.title} className="relative flex gap-5 pb-8 last:pb-0">
                {index < setupSteps.length - 1 && (
                  <span aria-hidden="true" className="absolute top-10 bottom-0 left-5 w-px -translate-x-1/2 bg-slate-200" />
                )}
                <span className="relative z-10 flex size-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-card font-mono text-sm tabular-nums text-slate-700">
                  {index + 1}
                </span>
                <div className="pt-1.5">
                  <h3 className="font-medium">{step.title}</h3>
                  <p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">{step.description}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </main>
  );
}
