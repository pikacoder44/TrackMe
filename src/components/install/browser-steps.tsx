const code = "rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.8125rem] text-slate-900";

const STEPS: React.ReactNode[] = [
  <>Download the <a href="/trackme-extension.zip" download className="underline underline-offset-2">Chrome extension</a> and unzip it.</>,
  <>Open <code className={code}>chrome://extensions</code> in your address bar.</>,
  <>Turn on <strong>Developer mode</strong> in the top-right corner.</>,
  <>Click <strong>Load unpacked</strong> and select the <code className={code}>extension</code> folder you unzipped.</>,
  <>Pin TrackMe to your toolbar and click the icon to begin.</>,
];

/** Chrome is the only supported browser for now. Keep in step with /extension. */
export function BrowserSteps() {
  return (
    <div className="animate-rise rounded-lg border border-slate-200 bg-card p-6 sm:p-8">
      <h2 className="font-medium">Google Chrome</h2>
      <p className="mt-1 text-sm text-slate-500">Chrome 120 or newer</p>
      <ol className="mt-6">
        {STEPS.map((step, index) => (
          <li key={index} className="relative flex gap-4 pb-6 last:pb-0">
            {index < STEPS.length - 1 && (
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
  );
}
