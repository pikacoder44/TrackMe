"use client";

import { Tabs } from "@base-ui/react/tabs";
import { Check, Copy, Download, TriangleAlert } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { BROWSERS, type BrowserGuide, type BrowserId } from "@/components/install/browsers";
import { AppIcon } from "@/components/ui/app-icon";
import { Button, buttonVariants } from "@/components/ui/button";

/** The visitor's own browser when we have a download for it. Chrome otherwise. */
function detectBrowser(): BrowserId {
  if ("brave" in navigator) return "brave";
  return /firefox/i.test(navigator.userAgent) ? "firefox" : "chrome";
}
const never = () => () => {};

/** Picks a browser and shows its download and steps. Used on /extension and /install. */
export function BrowserInstall({ version }: { version: string }) {
  const detected = useSyncExternalStore(never, detectBrowser, () => "chrome" as const);
  const [chosen, setChosen] = useState<BrowserId | null>(null);

  return (
    <Tabs.Root value={chosen ?? detected} onValueChange={(value) => setChosen(value as BrowserId)}>
      <Tabs.List aria-label="Your browser" className="grid grid-cols-3 gap-2 sm:gap-4">
        {BROWSERS.map((browser) => (
          <Tabs.Tab
            key={browser.id}
            value={browser.id}
            className="flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-xl border border-slate-200 bg-card px-2 py-4 text-center text-slate-900 transition-[border-color,box-shadow,transform] duration-150 not-data-active:hover:-translate-y-0.5 not-data-active:hover:border-slate-400 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring data-active:border-ring data-active:ring-2 data-active:ring-ring sm:flex-row sm:gap-4 sm:p-5 sm:text-left"
          >
            <AppIcon app={browser.name} size={44} />
            <span className="min-w-0">
              <span className="block text-sm font-semibold sm:text-base">{browser.name}</span>
              <span className="mt-0.5 hidden text-sm text-slate-500 sm:block">{browser.note}</span>
            </span>
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {BROWSERS.map((browser) => (
        <Tabs.Panel
          key={browser.id}
          value={browser.id}
          keepMounted
          className="animate-rise mt-4 rounded-xl border border-slate-200 bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Guide browser={browser} version={version} />
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}

function Guide({ browser, version }: { browser: BrowserGuide; version: string }) {
  return (
    <div className="grid lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
      <div className="border-b border-slate-200 p-5 sm:p-8 lg:border-r lg:border-b-0">
        <div className="lg:sticky lg:top-8">
          <h2 className="text-xl font-semibold tracking-tight text-slate-950">TrackMe for {browser.name}</h2>
          <p className="mt-2 text-sm text-slate-600">
            Version <strong className="font-semibold tabular-nums text-slate-900">{version}</strong>
          </p>
          <p className="mt-1 text-sm text-slate-600">{browser.requirement}</p>
          <a href={browser.file} download className={buttonVariants({ className: "mt-6 h-12 w-full gap-2 text-base" })}>
            <Download aria-hidden="true" />
            Download for {browser.name}
          </a>
          <div className="mt-6 flex gap-3 rounded-lg bg-amber-50 p-4 text-sm leading-6 text-amber-800">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">{browser.warning.title}</p>
              <p className="mt-1">{browser.warning.body}</p>
            </div>
          </div>
        </div>
      </div>

      <ol className="p-5 sm:p-8">
        {browser.steps.map((step, index) => (
          <li key={step.title} className="relative flex gap-4 pb-6 last:pb-0">
            {index < browser.steps.length - 1 && (
              <span aria-hidden="true" className="absolute top-9 bottom-0 left-4.5 w-px -translate-x-1/2 bg-slate-200" />
            )}
            <span aria-hidden="true" className="relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold tabular-nums text-slate-900">
              {index + 1}
            </span>
            <div className="min-w-0 pt-1.5">
              <h3 className="font-medium text-slate-900">{step.title}</h3>
              <p className="mt-1 text-sm leading-6 text-slate-600 [&_strong]:font-semibold [&_strong]:text-slate-900">{step.body}</p>
              {step.showAddress && <Address value={browser.address} />}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Address({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard blocked: the address stays selectable.
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <code className="min-w-0 rounded-lg bg-slate-100 px-3 py-2 font-mono text-[0.8125rem] break-all text-slate-900 select-all">{value}</code>
      <Button type="button" variant="outline" onClick={copy} aria-label={`Copy ${value}`}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
      </Button>
    </div>
  );
}
