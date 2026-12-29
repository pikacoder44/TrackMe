import type { Metadata } from "next";
import Link from "next/link";
import { BrandLogo } from "@/components/ui/brand-mark";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";

export const metadata: Metadata = {
  title: "Privacy policy | TrackMe",
  description: "What TrackMe records about people at work, who can see it, and how long it is kept.",
};

const OPERATOR = "Syed Muhammad Hashir Ali";
const ADDRESS = "Ward #13, Muzaffargarh, Pakistan";
const CONTACT = "pikaop125@gmail.com";
// Pending: fill in before publishing (docs/PRIVACY_INFO_NEEDED.md).
const EFFECTIVE = "2026-12-29"; // the day this page first goes live, not the build date

const SECTIONS: { title: string; body: React.ReactNode }[] = [
  {
    title: "Who this covers",
    body: (
      <p>
        TrackMe is a work tracking service run by {OPERATOR}, an individual based in Pakistan. This policy covers the TrackMe website and the TrackMe
        extension for Chrome, Firefox and Brave. Employers use TrackMe to record the working time and browser activity of their teams.
      </p>
    ),
  },
  {
    title: "What the browser extension records",
    body: (
      <>
        <p>
          The extension records activity only after you agree and it is connected, your account is approved, and you are
          clocked in and not on a break. It records an entry about every 30 seconds, and also when you switch tabs, when a page loads or
          changes its title, and when you become active or idle. Each entry holds:
        </p>
        <ul>
          <li>The app or website name, worked out from the site you are on, such as Gmail.</li>
          <li>The site&apos;s host name, such as github.com.</li>
          <li>The title of the page or window. Titles can show private details, such as an email subject or a document name.</li>
          <li>Whether you were active or idle. The browser reports idle after 5 minutes without input, and some browsers also when the screen is locked.</li>
          <li>The time, what caused the entry (such as a tab switch), and the shift it belongs to.</li>
        </ul>
        <p>
          Connecting a browser needs your agreement in that browser, on the website or in the extension. We keep the time
          you first agreed on the website, and a scrambled (hashed) key for each browser you connected there. A connected
          browser connects by itself when you sign in to TrackMe in it, and disconnects when you sign out. Pressing
          Disconnect in the extension, or removing the extension, destroys its key, so connecting again needs your click.
          If TrackMe cannot be reached when you disconnect, the key is still destroyed in your browser, but the server
          keeps its unused record.
        </p>
        <p>
          This covers every site in the browser you connected, including personal sites you open during a shift. Entries are
          also recorded while you are idle.
        </p>
        <p>
          The extension checks your shift about every 30 seconds. It can record for a short time after you start a break or
          clock out on the website, and for longer if the browser is offline and cannot check. Our server discards entries
          recorded during a break or after the end of the shift.
        </p>
        <p>
          The extension does not record what you type, screenshots, page contents, files, your location, or full page
          addresses. Only the host name of an address is sent.
        </p>
      </>
    ),
  },
  {
    title: "What the website records",
    body: (
      <ul>
        <li>Account details: name, email address, username, password (stored only as a hash by our sign-in provider), role, team and approval status.</li>
        <li>Working time: when you clock in and out, breaks, notes, projects, time you add by hand, extra time and extra shifts.</li>
        <li>Decisions and corrections: who approved, declined or changed your time, when, the old and new values, and the reason given.</li>
        <li>Team records: invitations sent to an email address, team schedules, and daily report files that managers upload. A report can mention team members.</li>
        <li>Network address: used to limit repeated sign-in, registration and connection attempts. We store a scrambled (hashed) form in our counters. Our hosting providers may also log addresses.</li>
      </ul>
    ),
  },
  {
    title: "Why it is used",
    body: (
      <ul>
        <li>To record working hours, breaks and attendance.</li>
        <li>To show managers who is working, idle, on a break or offline, and which apps and sites are used during shifts.</li>
        <li>To review, correct and report hours.</li>
        <li>To send you notices about the end of your shift.</li>
        <li>To run the service and protect accounts from misuse.</li>
      </ul>
    ),
  },
  {
    title: "How it is processed",
    body: (
      <>
        <p>
          The extension sends entries to the TrackMe server, which checks your account and team before storing them. If you
          are offline, up to 1,000 entries wait in your browser and are sent later, only under the account they were recorded for.
          Entries that could not be sent within a day are deleted from the browser and never sent. TrackMe compares recent entries with your
          shift to show a live status, and counts entries per app for reports.
        </p>
        <p>
          TrackMe labels each app Productive, Neutral or Non-productive with fixed rules based on its name, and works out a
          productivity percentage for each person and for the team. The labels are general and can be wrong for your job. TrackMe
          takes no action based on them.
        </p>
        <p>TrackMe can end a shift automatically at the end time your team has set.</p>
      </>
    ),
  },
  {
    title: "Who can see it",
    body: (
      <ul>
        <li>
          <strong>You</strong> can see your own shifts and work history, and the recent activity of your current shift.
        </li>
        <li>
          <strong>Approved managers of your team</strong> can see your name and email, live status, current app and page
          title, recent activity, app usage and productivity percentage, shifts, hours and corrections. They can download hours as a file. A team can have more than
          one manager. Their access covers all stored activity of the team, not only what a page shows at one time.
        </li>
        <li>
          <strong>Workspace admins</strong> manage teams and managers, decide some schedule changes and read daily reports, which managers of the team can also read.
          Their TrackMe pages do not show individual browser activity.
        </li>
        <li>
          <strong>People in your team</strong> may have access to basic profile details of teammates. They cannot open daily
          reports.
        </li>
        <li>
          <strong>{OPERATOR}</strong>, who operates TrackMe, can reach the database when needed to run, repair or
          secure the service, or to answer a request.
        </li>
      </ul>
    ),
  },
  {
    title: "Sharing",
    body: (
      <>
        <p>We use these companies to run TrackMe. They process data for us:</p>
        <ul>
          <li>Supabase: database, sign-in and account emails.</li>
          <li>Vercel: website and server hosting.</li>
        </ul>
        <p>
          TrackMe uses hosting infrastructure in Singapore: the database is in the Supabase region ap-southeast-1.
          The website and server application run on Vercel, and the server application is set to run in Singapore too (Vercel region sin1).
          Vercel&apos;s network receives requests and delivers pages from locations in other countries, usually the one closest to you.
          This means your data may be handled outside the country you are in.
        </p>
        <p>
          We do not sell personal data, use it for advertising, or use it to decide
          creditworthiness. TrackMe adds no advertising or analytics trackers of its own. The video on the homepage is YouTube&apos;s player,
          described below. We may disclose data when the law requires it.
        </p>
        <p>
          The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the
          Limited Use requirements.
        </p>
      </>
    ),
  },
  {
    title: "YouTube video on the homepage",
    body: (
      <>
        <p>
          The homepage offers our product video in the YouTube player, provided by Google, in its privacy-enhanced mode
          (youtube-nocookie.com). The player loads only if you choose to play the video.
        </p>
        <ul>
          <li>
            <strong>Before you press play:</strong> TrackMe does not contact YouTube or Google for the video, from your
            browser or from our server. The preview picture is a copy stored on the TrackMe website.
          </li>
          <li><strong>When you press play:</strong> your browser loads the player from YouTube and connects to Google to stream the video.</li>
          <li>
            <strong>What Google can receive:</strong> your network (IP) address, details of your browser and device, the address
            of the TrackMe website, and information about how the player is used. The player can also store data in your browser.
          </li>
        </ul>
        <p>
          Privacy-enhanced mode limits how YouTube uses the view. It does not stop these connections. Google handles this data
          under the{" "}
          <a href="https://policies.google.com/privacy" className="underline">Google Privacy Policy</a>, possibly outside your
          country. Following a link from the player to YouTube takes you to YouTube&apos;s own site.
        </p>
      </>
    ),
  },
  {
    title: "How long it is kept",
    body: (
      <>
        <p>
          <strong>Activity, shifts, hours and daily reports are not deleted automatically.</strong> There is no time limit
          today. They stay until the account they belong to is deleted, or the people who run the service delete them.
        </p>
        <p>
          The database is on the Supabase Free plan, which has no scheduled backups. We do not promise a backup or a
          backup retention period, so lost or deleted data may not be recoverable.
        </p>
        <ul>
          <li>Leaving a team does not delete your records. The team&apos;s managers can still see your work history.</li>
          <li>
            The attendance log, a record of each clock-in, clock-out, break, correction and refusal, has no time limit. The
            database refuses to change or delete it, so it stays when an account is deleted.
          </li>
          <li>Invitations, with the email address they were sent to, have no time limit either.</li>
          <li>Records used to prevent duplicate clock-ins are cleared after 7 days, the next time you clock in or out.</li>
          <li>Counters for repeated attempts are cleared regularly once they are more than a day old.</li>
          <li>Codes that connect the extension work once, for at most 5 minutes. We keep only a hash of them.</li>
        </ul>
      </>
    ),
  },
  {
    title: "What is stored in your browser",
    body: (
      <ul>
        <li>The website uses cookies to keep you signed in, which can last up to 400 days unless you sign out, and to remember a manager&apos;s selected team for up to a year. It also remembers display settings and which shift notices you have seen.</li>
        <li>
          The extension stores its sign-in, your name, email, team and shift status, the last page title, and entries not yet
          sent. Disconnecting the extension stops tracking and removes all of this except unsent entries, and keys for other
          accounts that connected in the same browser. Unsent entries wait for
          the same account to connect again and are never sent under another account. They are deleted after a day, the next
          time the extension runs, or when you remove the extension. Firefox turns the extension off when it restarts and
          keeps this data until you add the extension again.
        </li>
      </ul>
    ),
  },
  {
    title: "Security",
    body: (
      <p>
        TrackMe uses an encrypted connection (HTTPS). Database rules limit each person to their own records and each manager to
        their own teams, and the server checks access on each request. The extension never sees your password. No
        system is completely secure.
      </p>
    ),
  },
  {
    title: "Your choices and deletion requests",
    body: (
      <>
        <p>
          You can disconnect or remove the extension at any time. Activity tracking then stops, and you can still clock in
          and out on the website. Your employer may have its own rules about using it.
        </p>
        <p>
          To ask for a copy, a correction or deletion of your data, write to {CONTACT} from the email address on your account.
          TrackMe has no button for this yet, so a person handles each request. We may need to confirm who you are. We answer
          within 30 days. You may have further rights under your local law.
        </p>
        <p>
          <strong>Deleted with an account:</strong> profile, team memberships, activity, shifts, breaks, hours, extra time,
          extension connection codes and, for a manager, the daily reports they uploaded.
        </p>
        <p>
          <strong>Not deleted with an account:</strong>
        </p>
        <ul>
          <li>
            Attendance log entries: account number, times, reasons, old and new values, and your name if you were removed from
            a team. We cannot delete these.
          </li>
          <li>Invitations sent to your email address, unless we remove them separately.</li>
          <li>Your account number on schedules, extra time and decisions you made for others as a manager.</li>
          <li>Anything about you inside a daily report that someone else uploaded.</li>
          <li>Any copy of the database made by hand before a system change, until that copy is deleted.</li>
        </ul>
      </>
    ),
  },
  {
    title: "Changes to this policy",
    body: <p>We will update this page when our practices change. If we start to record more, we will tell you before it applies.</p>,
  },
  {
    title: "Contact",
    body: (
      <p>
        {OPERATOR}, {ADDRESS}. Email: {CONTACT}
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-card">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-5 sm:px-8">
          <Link href="/" aria-label="TrackMe home" className="flex items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <BrandLogo />
          </Link>
          <ThemeToggle />
        </div>
      </header>
      <article className="mx-auto max-w-3xl px-5 py-12 sm:px-8">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Privacy policy</h1>
        <p className="mt-3 text-sm text-slate-500">In effect from {EFFECTIVE}</p>
        {SECTIONS.map((section) => (
          <section
            key={section.title}
            className="mt-10 space-y-3 text-sm leading-6 text-slate-700 [&_li]:pl-1 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5"
          >
            <h2 className="text-xl font-semibold tracking-tight text-slate-900">{section.title}</h2>
            {section.body}
          </section>
        ))}
      </article>
    </main>
  );
}
