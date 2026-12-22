"use client";

import { useState } from "react";
import { Compass, Globe, ShieldAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const code = "rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.8125rem] text-slate-900";

const BROWSERS: {
  id: string;
  name: string;
  note: string;
  icon: LucideIcon;
  steps: React.ReactNode[];
}[] = [
  {
    id: "chrome",
    name: "Google Chrome",
    note: "Chrome 120 or newer",
    icon: Globe,
    steps: [
      <>Open <code className={code}>chrome://extensions</code> in your address bar.</>,
      <>Enable <strong>Developer mode</strong> in the top-right corner.</>,
      <>Click the <strong>Load unpacked</strong> button.</>,
      <>Select the local <code className={code}>/extension</code> directory.</>,
      <>Pin TrackMe to your toolbar and click the icon to begin.</>,
    ],
  },
  {
    id: "firefox",
    name: "Mozilla Firefox",
    note: "Firefox 120 or newer",
    icon: Compass,
    steps: [
      <>Open <code className={code}>about:debugging#/runtime/this-firefox</code>.</>,
      <>Click the <strong>Load Temporary Add-on...</strong> button.</>,
      <>Download the <a href="/trackme-extension-firefox.zip" className="underline underline-offset-2">Firefox package</a>, unzip it, and select <code className={code}>manifest.json</code>.</>,
      <>TrackMe will appear in your toolbar right away.</>,
    ],
  },
  {
    id: "brave",
    name: "Brave Browser",
    note: "Chromium engine with strict shields compatibility",
    icon: ShieldAlert,
    steps: [
      <>Open <code className={code}>brave://extensions</code> in your address bar.</>,
      <>Toggle <strong>Developer mode</strong> in the upper right.</>,
      <>Click <strong>Load unpacked</strong>.</>,
      <>Select the <code className={code}>/extension</code> folder from your project.</>,
      <>Brave Shields won&apos;t block TrackMe from saving your activity.</>,
    ],
  },
];

/** One browser at a time: tabs on top, the steps as a connected list below. */
export function BrowserSteps() {
  const [active, setActive] = useState(0);
  const browser = BROWSERS[active];

  return (
    <div className="animate-rise rounded-2xl border border-slate-200 bg-card">
      <div role="tablist" aria-label="Browser" className="flex gap-1 border-b border-slate-200 p-2">
        {BROWSERS.map((item, index) => (
          <button
            key={item.id}
            id={`tab-${item.id}`}
            role="tab"
            type="button"
            aria-selected={index === active}
            aria-controls="browser-panel"
            tabIndex={index === active ? 0 : -1}
            onClick={() => setActive(index)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") setActive((active + 1) % BROWSERS.length);
              if (event.key === "ArrowLeft") setActive((active - 1 + BROWSERS.length) % BROWSERS.length);
            }}
            className={cn(
              "inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              index === active ? "bg-primary text-primary-foreground" : "text-slate-600 hover:bg-slate-100",
            )}
          >
            <item.icon aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">{item.name}</span>
            <span className="sm:hidden">{item.name.replace(/^(Google|Mozilla) | Browser$/g, "")}</span>
          </button>
        ))}
      </div>

      <div id="browser-panel" role="tabpanel" aria-labelledby={`tab-${browser.id}`} className="p-6 sm:p-8">
        <p className="text-sm text-slate-500">{browser.note}</p>
        <ol className="mt-6">
          {browser.steps.map((step, index) => (
            <li key={index} className="relative flex gap-4 pb-6 last:pb-0">
              {index < browser.steps.length - 1 && (
                <span aria-hidden="true" className="absolute top-8 bottom-0 left-4 w-px -translate-x-1/2 bg-slate-200" />
              )}
              <span className="relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-card text-sm font-medium tabular-nums text-slate-700">
                {index + 1}
              </span>
              <p className="pt-1 text-sm leading-6 text-slate-700">{step}</p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
