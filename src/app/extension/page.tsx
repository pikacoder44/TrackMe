import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { ExtensionConnect } from "@/components/dashboard/extension-connect";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";
import { DISCLOSURE } from "@/components/install/activity-disclosure";
import { BrowserInstall } from "@/components/install/browser-install";
import { BrandLogo } from "@/components/ui/brand-mark";
import { createClient } from "@/lib/supabase/server";
import manifest from "../../../extension/manifest.json";

const QUESTIONS: { question: string; answer: React.ReactNode }[] = [
  { question: "Is the extension free?", answer: <p><strong>Yes.</strong> Manual installation is free.</p> },
  { question: "Do I need to create another account?", answer: <p><strong>No.</strong> Use your existing TrackMe account.</p> },
  {
    question: "Will my extension update automatically?",
    answer: (
      <>
        <p><strong>No.</strong> When there is a new version, download it from this page.</p>
        <ul>
          <li><strong>Chrome and Brave:</strong> replace the files in your folder, then click the <strong>reload arrow</strong> on the TrackMe card of the extensions page.</li>
          <li><strong>Firefox:</strong> extract the new version, then repeat steps 3 to 6.</li>
        </ul>
      </>
    ),
  },
  {
    question: "Which browsers are supported?",
    answer: (
      <>
        <p><strong>Chrome, Firefox and Brave</strong> on a computer. Phones and tablets are not supported.</p>
        <p>In Firefox you need to add TrackMe again after each restart.</p>
      </>
    ),
  },
  {
    question: "Is my browsing content recorded?",
    // The same sentences people agree to before connecting.
    answer: (
      <>
        <p>{DISCLOSURE.intro}</p>
        <ul>{DISCLOSURE.items.map((item) => <li key={item}>{item}</li>)}</ul>
        <p>{DISCLOSURE.scope}</p>
        <p><strong>{DISCLOSURE.access}</strong></p>
        <p>{DISCLOSURE.limits}</p>
        <p>Read more in the <Link href="/privacy" className="underline underline-offset-2">privacy policy</Link>.</p>
      </>
    ),
  },
];

const NEXT_STEPS: { title: string; body: React.ReactNode }[] = [
  { title: "Open TrackMe", body: <>Click the <strong>TrackMe icon</strong> in your browser toolbar.</> },
  { title: "Connect your account", body: <>Read what is recorded and tick the box. Then click <strong>Connect to TrackMe</strong> and sign in.</> },
  { title: "Start your shift", body: <>Click <strong>Clock In</strong> on the TrackMe website. Tracking starts by itself.</> },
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
          <Link href="/" aria-label="TrackMe home" className="flex items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <BrandLogo />
          </Link>
          <nav className="flex items-center gap-2 sm:gap-3">
            <Link href="/extension" aria-current="page" className="hidden rounded-md bg-slate-100 px-3 py-2 text-sm font-medium text-slate-900 sm:block">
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

        <div className="animate-rise mx-auto max-w-6xl px-5 pt-10 pb-28 sm:px-8 sm:pt-14">
          <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight text-slate-950 sm:text-5xl">
            Add TrackMe to your browser
          </h1>
          <p className="mt-4 max-w-xl text-lg leading-8 text-slate-600">
            Choose your browser, download TrackMe, and follow the steps.
          </p>
          <p className="mt-3 text-sm text-slate-600 sm:hidden">On a phone? Open this page on your computer.</p>
        </div>
      </div>

      <section aria-label="Install TrackMe" className="relative mx-auto -mt-16 max-w-6xl px-5 sm:px-8">
        <BrowserInstall version={manifest.version} />
      </section>

      <section className="mx-auto max-w-6xl px-5 pt-16 sm:px-8 sm:pt-20">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-950">After you install it</h2>
        <div className={user ? "mt-6 grid gap-8 lg:grid-cols-2" : "mt-6"}>
          <ol className={user ? "grid content-start gap-6" : "grid gap-6 sm:grid-cols-3"}>
            {NEXT_STEPS.map((step, index) => (
              <li key={step.title} className="border-t-2 border-slate-200 pt-4">
                <h3 className="font-medium"><span aria-hidden="true" className="mr-2 tabular-nums text-slate-500">{index + 1}</span>{step.title}</h3>
                <p className="mt-1 text-sm leading-6 text-slate-600 [&_strong]:font-semibold [&_strong]:text-slate-900">{step.body}</p>
              </li>
            ))}
          </ol>
          {user && <div className="[&>div]:mt-0"><ExtensionConnect /></div>}
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-5 py-16 sm:px-8 sm:py-20">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-950">Questions</h2>
        <div className="mt-6 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-card">
          {QUESTIONS.map(({ question, answer }) => (
            <details key={question} className="group">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-xl px-5 py-4 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                {question}
                <ChevronDown aria-hidden="true" className="size-5 shrink-0 text-slate-500 transition-transform duration-150 group-open:rotate-180" />
              </summary>
              <div className="space-y-3 px-5 pb-5 text-sm leading-6 text-slate-600 [&_li]:mt-1 [&_strong]:font-semibold [&_strong]:text-slate-900 [&_ul]:list-disc [&_ul]:pl-5">
                {answer}
              </div>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
