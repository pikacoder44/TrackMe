/**
 * What the extension records, shown before anyone connects it. extension/popup.html
 * carries the same sentences (it cannot import this); a test keeps the two equal.
 */
export const DISCLOSURE = {
  intro: "While you are clocked in and not on a break, TrackMe records:",
  items: [
    "The app or website name of your current tab, such as Gmail or github.com",
    "The title of the page or window you have open",
    "Whether you are active or idle, and the time",
  ],
  scope:
    "This covers every site you open in this browser, including personal ones. Titles can show private details, such as an email subject.",
  access: "Managers of your team can see this activity and a productivity percentage worked out from it.",
  limits: "TrackMe does not record what you type, screenshots, page contents or full page addresses.",
} as const;

export function ActivityDisclosure() {
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">
      <p className="font-medium text-slate-900">{DISCLOSURE.intro}</p>
      <ul className="list-disc space-y-1 pl-5">
        {DISCLOSURE.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p>{DISCLOSURE.scope}</p>
      <p className="font-medium text-slate-900">{DISCLOSURE.access}</p>
      <p>{DISCLOSURE.limits}</p>
      <p>
        <a href="/privacy" target="_blank" className="underline underline-offset-2">
          Privacy policy
        </a>
      </p>
    </div>
  );
}
